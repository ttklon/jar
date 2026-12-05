import { test, expect, type Page } from "@playwright/test";

type SimState = {
  commands: string[]; asrRequests: string[]; cancelledRequests: string[]; queries: string[]; micRequests: number; spoken: string[]; unknown: string[];
  wavs: { bytes: number; rate: number; samples: number; peak: number }[];
  streams: MediaStream[]; asrError: boolean; delayAsr: boolean; micError: boolean; trayStates: string[]; queueSimulation: boolean; incompleteReport: boolean; checkpointError: boolean; checkpointPoint: number | null;
};
declare global {
  interface Window { voiceSimulation: { state: SimState; resolveAsr(text: string): void; hold(payload: "down" | "up"): Promise<void>; stopVoice(): Promise<void>; loseTrack(): void } }
}
async function hold(page: Page) {
  const button = page.getByRole("button", { name: "Держать и говорить", exact: true });
  await button.dispatchEvent("pointerdown");
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.streams.filter(s => s.active).length)).toBe(1);
  await page.waitForTimeout(900); // real audio frames, not a mocked recording promise
  await button.dispatchEvent("pointerup");
}
/**
 * Отметка «про микрофон уже объясняли» (шаг 24).
 *
 * Эти тесты проверяют звук, а не первый разговор: человек, вернувшийся на
 * экран, объяснение уже видел, и первое нажатие сразу включает микрофон. Сам
 * первый разговор проверяется отдельным тестом ниже — он эту отметку не ставит.
 */
async function micExplained(page: Page) {
  await page.evaluate(() => localStorage.setItem("zshelper.mic.explained", "1"));
}

async function released(page: Page) {
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.streams.every(s => s.getTracks().every(t => t.readyState === "ended")))).toBe(true);
}

/**
 * Ждём, что экран вообще поднялся.
 *
 * Ожидание с запасом: на холодной машине CI первый разбор модулей и
 * «есть ли локальное распознавание» занимают больше пяти секунд, и тест
 * падал на скорости машины, а не на поведении. Это не ослабление проверки:
 * элемент тот же и обязан быть — просто ждём дольше.
 */
const SCREEN_UP = { timeout: 20_000 };

test.beforeEach(async ({ page }) => {
  // Block unintended external transfers even if production code changes.
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    return url.hostname === "127.0.0.1" ? route.continue() : route.abort("blockedbyclient");
  });
  await page.goto("/e2e/voice.html");
  await expect(page.getByText(/локальное распознавание работает здесь/)).toBeVisible(SCREEN_UP);
  await micExplained(page);
});

// D-087: ошибка памяти и план здесь имитированы через IPC, реальных действий нет.
test("simulated checkpoint failure stops queued action before run_plan", async ({ page }) => {
  await page.evaluate(() => { window.voiceSimulation.state.queueSimulation = true; window.voiceSimulation.state.checkpointError = true; });
  await page.getByLabel("Услышал", { exact: true }).fill("убавить громкость");
  await page.getByText("Дополнительные действия с запросом", { exact: true }).click();
  await page.getByRole("button", { name: "В очередь", exact: true }).click();
  await page.getByRole("button", { name: "Работать без меня", exact: true }).click();
  await expect(page.getByText(/не удалось прочитать точку продолжения/)).toBeVisible();
  const state = await page.evaluate(() => window.voiceSimulation.state);
  expect(state.commands).toContain("plan_checkpoint");
  expect(state.commands).not.toContain("run_plan");
  expect(state.queries).toEqual([]);
});

// D-089: старый числовой ответ IPC не доказывает совпадение планов.
test("simulated stale checkpoint number never skips a plan step", async ({ page }) => {
  await page.evaluate(() => { window.voiceSimulation.state.queueSimulation = true; window.voiceSimulation.state.checkpointPoint = 2; });
  await page.getByLabel("Услышал", { exact: true }).fill("убавить громкость");
  await page.getByText("Дополнительные действия с запросом", { exact: true }).click();
  await page.getByRole("button", { name: "В очередь", exact: true }).click();
  await page.getByRole("button", { name: "Работать без меня", exact: true }).click();
  await expect(page.getByText(/совпадение планов и результат действия не подтверждены/)).toBeVisible();
  const state = await page.evaluate(() => window.voiceSimulation.state);
  expect(state.commands).toContain("plan_checkpoint");
  expect(state.commands).not.toContain("run_plan");
});

// D-094: IPC simulates a stopped plan; no native plan or external action is executed.
test("simulated stopped plan is not retried and pauses the queue", async ({ page }) => {
  await page.evaluate(() => { window.voiceSimulation.state.queueSimulation = true; });
  await page.getByLabel("Услышал", { exact: true }).fill("убавить громкость");
  await page.getByText("Дополнительные действия с запросом", { exact: true }).click();
  await page.getByRole("button", { name: "В очередь", exact: true }).click();
  await page.getByRole("button", { name: "Работать без меня", exact: true }).click();
  await expect(page.getByText(/Изменения могли произойти/)).toBeVisible();
  await expect(page.getByText(/очередь остановлена: результат дела требует проверки/)).toBeVisible();
  const state = await page.evaluate(() => window.voiceSimulation.state);
  expect(state.commands.filter(command => command === "run_plan")).toHaveLength(1);
  expect(state.queries).toEqual([]);
});

// D-099: simulated incomplete success crosses the real UI IPC wrapper, not the native executor.
test("simulated incomplete success stops the queue without retry", async ({ page }) => {
  await page.evaluate(() => { window.voiceSimulation.state.queueSimulation = true; window.voiceSimulation.state.incompleteReport = true; });
  await page.getByLabel("Услышал", { exact: true }).fill("убавить громкость");
  await page.getByText("Дополнительные действия с запросом", { exact: true }).click();
  await page.getByRole("button", { name: "В очередь", exact: true }).click();
  await page.getByRole("button", { name: "Работать без меня", exact: true }).click();
  await expect(page.getByText(/отчёт не подтверждает выполнение всех шагов/)).toBeVisible();
  await expect(page.getByText(/очередь остановлена: результат дела требует проверки/)).toBeVisible();
  const state = await page.evaluate(() => window.voiceSimulation.state);
  expect(state.commands.filter(command => command === "run_plan")).toHaveLength(1);
  expect(state.queries).toEqual([]);
});

test("первый разговор сначала объясняет, что услышит, и только потом слушает (шаг 24)", async ({ page }) => {
  // Настоящий первый раз: объяснения не было. Отметку, поставленную в
  // `beforeEach`, снимаем — это и есть состояние нового человека.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByText(/локальное распознавание работает здесь/)).toBeVisible(SCREEN_UP);

  const button = page.getByRole("button", { name: "Держать и говорить", exact: true });
  await button.dispatchEvent("pointerdown");

  // Микрофон ещё не открыт: сначала объяснение, а не системный запрос вслепую.
  await expect(page.getByText("первый раз с микрофоном")).toBeVisible();
  expect(await page.evaluate(() => window.voiceSimulation.state.streams.length)).toBe(0);

  await page.getByRole("button", { name: "Понятно, включить микрофон" }).click();
  // Объяснение убрано и запомнено — второй раз его не будет.
  await expect(page.getByText("первый раз с микрофоном")).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("zshelper.mic.explained"))).toBe("1");

  // После согласия обычный путь работает как раньше: держим и говорим.
  await hold(page);
  await expect(page.getByLabel("Услышал", { exact: true })).toHaveValue("привет помощник");
});

test("native virtual mic → WAV → simulated ASR/LLM → spoken reply, two turns", async ({ page }) => {
  expect(await page.evaluate(() => window.voiceSimulation.state.micRequests)).toBe(0);
  await hold(page);
  await expect(page.getByLabel("Услышал", { exact: true })).toHaveValue("привет помощник");
  // Читается то, что произносится. С шага 47 приветствие не считается ответом:
  // в `spoken` попадает содержательная часть, а не «Здравствуйте!». Проверяем
  // склейку — так тест не зависит от того, прочли ответ одним куском или нет.
  await expect
    .poll(() => page.evaluate(() => window.voiceSimulation.state.spoken.join(" ")))
    .toContain("Чем помочь?");
  await released(page);
  await hold(page);
  await expect(page.getByLabel("Услышал", { exact: true })).toHaveValue("расскажи что умеешь");
  await expect
    .poll(() => page.evaluate(() => window.voiceSimulation.state.spoken.join(" ")))
    .toContain("Могу предложить план.");
  await released(page);
  const state = await page.evaluate(() => window.voiceSimulation.state);
  expect(state.queries).toEqual(["привет помощник", "расскажи что умеешь"]);
  expect(state.wavs).toHaveLength(2);
  for (const wav of state.wavs) {
    expect(wav.rate).toBe(16000);
    expect(wav.samples).toBeGreaterThan(3200);
    expect(wav.peak).toBeGreaterThan(100);
  }
  expect(state.commands).not.toContain("run_plan");
  expect(state.unknown).toEqual([]);
});

test("local diagnostic gets real Chromium frames and releases device", async ({ page }) => {
  await page.getByRole("button", { name: "Проверить микрофон локально", exact: true }).click();
  await expect(page.getByText(/Звуковой сигнал получен/)).toBeVisible();
  await released(page);
  expect(await page.evaluate(() => window.voiceSimulation.state.wavs)).toEqual([]);
});

// D-108: both event orders in one browser task; track is virtual and IPC is mocked.
for (const order of ["diagnostic-first", "voice-first"] as const) {
  test(`competing microphone requests in one task: ${order}`, async ({ page }) => {
    await page.evaluate((which) => {
      const testButton = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Проверить микрофон локально");
      const mic = document.querySelector<HTMLButtonElement>('button[aria-label="Держать и говорить"]');
      if (!testButton || !mic) throw new Error("microphone controls missing");
      const voice = () => mic.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      if (which === "diagnostic-first") { testButton.click(); voice(); }
      else { voice(); testButton.click(); }
    }, order);
    await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.streams.filter(s => s.active).length)).toBe(1);
    expect(await page.evaluate(() => window.voiceSimulation.state.micRequests)).toBe(1);
    await page.evaluate(() => window.voiceSimulation.stopVoice());
    await released(page);
    const state = await page.evaluate(() => window.voiceSimulation.state);
    expect(state.asrRequests).toEqual([]);
    expect(state.queries).toEqual([]);
  });
}

// D-107, шаг 196: mock tray event, real Chromium virtual audio track, no native tray.
test("tray stop cancels the active diagnostic and its status is visible", async ({ page }) => {
  await page.getByRole("button", { name: "Проверить микрофон локально", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.streams.filter(s => s.active).length)).toBe(1);
  await expect(page.getByLabel("проверка микрофона: доступ к устройству запрошен")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.trayStates.at(-1))).toBe("microphone-test");
  await page.evaluate(() => window.voiceSimulation.stopVoice());
  await released(page);
  await expect(page.getByText(/Проверка отменена/)).toBeVisible();
  const state = await page.evaluate(() => window.voiceSimulation.state);
  expect(state.asrRequests).toEqual([]);
  expect(state.queries).toEqual([]);
});

// D-085: диагностика не объявляет неполный сигнал успешным.
test("simulated track ending aborts local diagnostic", async ({ page }) => {
  await page.getByRole("button", { name: "Проверить микрофон локально", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.streams.filter(s => s.active).length)).toBe(1);
  await page.evaluate(() => window.voiceSimulation.loseTrack());
  await expect(page.getByText(/микрофон отключился во время записи — проверьте устройство/)).toBeVisible();
  await released(page);
  const state = await page.evaluate(() => window.voiceSimulation.state);
  expect(state.wavs).toEqual([]); expect(state.asrRequests).toEqual([]); expect(state.queries).toEqual([]);
  expect(state.commands).not.toContain("run_plan");
});

test("cancel discards captured audio without ASR or model calls", async ({ page }) => {
  await page.getByRole("button", { name: "Держать и говорить", exact: true }).dispatchEvent("pointerdown");
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.streams.length)).toBe(1);
  await page.getByRole("button", { name: "Отмена", exact: true }).click();
  await released(page);
  const state = await page.evaluate(() => window.voiceSimulation.state);
  expect(state.wavs).toEqual([]);
  expect(state.queries).toEqual([]);
  await expect(page.getByLabel("Услышал", { exact: true })).toHaveValue("");
});

// D-106, шаг 195: real Chromium virtual track; native IPC and ASR are simulated.
test("recording is not hidden behind a decorative microphone pause", async ({ page }) => {
  await expect(page.getByRole("button", { name: "Пауза микрофона", exact: true })).toHaveCount(0);
  await expect(page.getByText(/Пауза микрофона временно недоступна/)).toBeVisible();
  await page.getByRole("button", { name: "Держать и говорить", exact: true }).dispatchEvent("pointerdown");
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.streams.filter(s => s.active).length)).toBe(1);
  await expect(page.getByLabel("слушаю: говорите, я услышу")).toBeVisible();
  await page.getByRole("button", { name: "Отмена", exact: true }).click();
  await released(page);
  const state = await page.evaluate(() => window.voiceSimulation.state);
  expect(state.asrRequests).toEqual([]);
  expect(state.queries).toEqual([]);
});

test("ASR failure is visible, device released, retry works", async ({ page }) => {
  await page.evaluate(() => { window.voiceSimulation.state.asrError = true; });
  await hold(page);
  await expect(page.getByText("SIMULATED ASR failure", { exact: true })).toBeVisible();
  await released(page);
  expect(await page.evaluate(() => window.voiceSimulation.state.queries)).toEqual([]);
  await page.evaluate(() => { window.voiceSimulation.state.asrError = false; });
  await hold(page);
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.queries.length)).toBe(1);
  await released(page);
});

// D-085, шаг 183: симуляция отказа не доказывает работу разрешений Windows.
test("simulated permission denial does not submit audio and can be retried", async ({ page }) => {
  await page.evaluate(() => { window.voiceSimulation.state.micError = true; });
  const button = page.getByRole("button", { name: "Держать и говорить", exact: true });
  await button.dispatchEvent("pointerdown");
  await expect(page.getByText(/микрофон закрыт: разрешите доступ/)).toBeVisible();
  await expect(button).toHaveText("Держать и говорить");
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.trayStates.at(-1))).toBe("error");
  await button.dispatchEvent("pointerup");
  const denied = await page.evaluate(() => window.voiceSimulation.state);
  expect(denied.wavs).toEqual([]); expect(denied.asrRequests).toEqual([]); expect(denied.queries).toEqual([]);
  await page.evaluate(() => { window.voiceSimulation.state.micError = false; });
  await hold(page);
  await expect(page.getByLabel("Услышал", { exact: true })).toHaveValue("привет помощник");
  await released(page);
});

// D-085: принудительное событие виртуального трека — не физическое отключение гарнитуры.
test("simulated track ending stops listening, discards audio and allows retry", async ({ page }) => {
  const button = page.getByRole("button", { name: "Держать и говорить", exact: true });
  await button.dispatchEvent("pointerdown");
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.streams.filter(s => s.active).length)).toBe(1);
  await page.waitForTimeout(900);
  await page.evaluate(() => window.voiceSimulation.loseTrack());
  await expect(page.getByText(/микрофон отключился во время записи — текущая фраза не отправлена/)).toBeVisible();
  await expect(button).toHaveText("Держать и говорить");
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.trayStates.at(-1))).toBe("error");
  await released(page);
  await button.dispatchEvent("pointerup");
  const interrupted = await page.evaluate(() => window.voiceSimulation.state);
  expect(interrupted.wavs).toEqual([]); expect(interrupted.asrRequests).toEqual([]); expect(interrupted.queries).toEqual([]);
  expect(interrupted.commands).not.toContain("run_plan");
  await hold(page);
  await expect(page.getByLabel("Услышал", { exact: true })).toHaveValue("привет помощник");
  await released(page);
});

test("simulated native hold event uses the same real audio path", async ({ page }) => {
  await page.evaluate(() => window.voiceSimulation.hold("down"));
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.streams.length)).toBe(1);
  await page.waitForTimeout(900);
  await page.evaluate(() => window.voiceSimulation.hold("up"));
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.queries.length)).toBe(1);
  await released(page);
});


test("Escape after release rejects delayed ASR before it becomes a task", async ({ page }) => {
  await page.evaluate(() => { window.voiceSimulation.state.delayAsr = true; });
  await hold(page);
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.wavs.length)).toBe(1);
  await released(page);
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.voiceSimulation.resolveAsr("удали файлы"));
  // Drain promise continuations and render work after the deliberately late result.
  await page.waitForTimeout(300);
  await expect(page.getByLabel("Услышал", { exact: true })).toHaveValue("");
  const state = await page.evaluate(() => window.voiceSimulation.state);
  expect(state.queries).toEqual([]);
  expect(state.cancelledRequests).toContain(state.asrRequests[0]);
  expect(state.commands).not.toContain("run_plan");
});


test("processing remains visible after release and can be cancelled by button", async ({ page }) => {
  await page.evaluate(() => { window.voiceSimulation.state.delayAsr = true; });
  await hold(page);
  await expect(page.getByText("Распознаю локально… Можно отменить, не дожидаясь результата.", { exact: true })).toBeVisible();
  await released(page);
  await expect(page.getByRole("button", { name: "Проверить микрофон локально", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Отменить распознавание", exact: true }).click();
  await expect(page.getByText("распознавание отменено — результат не станет задачей", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Отменить распознавание", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Проверить микрофон локально", exact: true })).toBeEnabled();
  await expect(page.getByLabel("Услышал", { exact: true })).toHaveValue("");
  const state = await page.evaluate(() => window.voiceSimulation.state);
  expect(state.queries).toEqual([]);
  expect(state.cancelledRequests).toContain(state.asrRequests[0]);
});

test("successful delayed ASR clears processing and delivers its actual text", async ({ page }) => {
  await page.evaluate(() => { window.voiceSimulation.state.delayAsr = true; });
  await hold(page);
  await expect(page.getByRole("button", { name: "Отменить распознавание", exact: true })).toBeVisible();
  await page.evaluate(() => window.voiceSimulation.resolveAsr("расскажи что умеешь"));
  await expect(page.getByLabel("Услышал", { exact: true })).toHaveValue("расскажи что умеешь");
  await expect(page.getByRole("button", { name: "Отменить распознавание", exact: true })).toHaveCount(0);
  await released(page);
});

// Real virtual audio; recognition and model calls are deterministic fixtures, not native ASR or LLM.
test("simple voice flow keeps dictation editable until the user sends it", async ({ page }) => {
  await page.goto("/e2e/voice.html?simple");
  await expect(page.getByText(/локальное распознавание работает здесь/)).toHaveCount(1, SCREEN_UP);
  await micExplained(page);
  await hold(page);
  const field = page.getByLabel("Услышал", { exact: true });
  await expect(field).toHaveValue("привет помощник");
  expect(await page.evaluate(() => window.voiceSimulation.state.queries)).toEqual([]);
  await field.fill("привет помощник исправлено");
  await page.getByRole("button", { name: "Отправить", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.voiceSimulation.state.queries)).toEqual(["привет помощник исправлено"]);
  await released(page);
});
