// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startRecording, type FrameSink, type Recorder } from "./recorder";
import { listen, type VoiceListeners } from "./voice";
import { useVoice } from "./useVoice";

vi.mock("./recorder", () => ({
  microphoneAvailable: () => true,
  startRecording: vi.fn(),
  // Шаг 54: список устройств читается перед каждой фразой. Здесь устройств нет —
  // переключаться не на что; сам разбор списка проверяется в micSwitch.test.ts.
  inputDevices: vi.fn(async () => ({ inputs: [], defaultId: null })),
}));
vi.mock("./voice", () => ({ listen: vi.fn(() => ({ stop: vi.fn() })), stopSpeaking: vi.fn(), speechSupported: () => true }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const recording = { wav: new Uint8Array([1, 2]), seconds: 1, sampleRate: 16000 };
function ready() {
  const stop = vi.fn().mockResolvedValue(recording);
  vi.mocked(startRecording).mockResolvedValue({ stop });
  return stop;
}
async function opened() {
  await act(async () => { await Promise.resolve(); });
}

describe("ASR session isolation", () => {
  it("D-108, шаг 197: синхронно запрещает конфликт и учитывает запись и ASR", async () => {
    ready(); const answer = deferred<string>(); const transcribe = vi.fn().mockReturnValue(answer.promise);
    let diagnosticActive = true;
    const onError = vi.fn();
    const { result } = renderHook(() => useVoice({
      local: { transcribe }, onText: vi.fn(), onError, canStart: () => !diagnosticActive,
    }));
    act(() => result.current.start());
    expect(startRecording).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("проверку микрофона"));
    diagnosticActive = false;
    act(() => {
      result.current.start();
      expect(result.current.isBusy()).toBe(true);
    });
    await opened(); act(() => result.current.stop());
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    expect(result.current.isBusy()).toBe(true);
    act(() => result.current.cancel());
    expect(result.current.isBusy()).toBe(false);
    await act(async () => answer.resolve("late"));
  });

  it("exposes processing between release and ASR completion, clears it on cancel", async () => {
    ready(); const answer = deferred<string>();
    const transcribe = vi.fn().mockReturnValue(answer.promise);
    const { result } = renderHook(() => useVoice({ local: { transcribe }, onText: vi.fn(), onError: vi.fn() }));
    expect(result.current.processing).toBe(false);
    act(() => result.current.start()); await opened();
    act(() => result.current.stop());
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    expect(result.current.listening).toBe(false);
    expect(result.current.processing).toBe(true);
    act(() => result.current.cancel());
    expect(result.current.processing).toBe(false);
    await act(async () => answer.resolve("stale"));
    expect(result.current.processing).toBe(false);
  });

  it("old finalizer cannot clear processing of the new ASR", async () => {
    ready(); const first = deferred<string>(); const second = deferred<string>();
    const transcribe = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useVoice({ local: { transcribe }, onText: vi.fn(), onError: vi.fn() }));
    act(() => result.current.start()); await opened(); act(() => result.current.stop());
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(1));
    act(() => result.current.start()); await opened(); act(() => result.current.stop());
    await waitFor(() => expect(transcribe).toHaveBeenCalledTimes(2));
    await act(async () => first.resolve("old"));
    expect(result.current.processing).toBe(true);
    await act(async () => second.resolve("new"));
    await waitFor(() => expect(result.current.processing).toBe(false));
  });

  it.each([false, true])("cancel after release rejects a late transcript (pauseSend=%s)", async (pauseSend) => {
    ready();
    const answer = deferred<string>();
    const onText = vi.fn(); const onError = vi.fn();
    const transcribe = vi.fn().mockReturnValue(answer.promise);
    const { result } = renderHook(() => useVoice({ local: { transcribe }, onText, onError, pauseSend }));
    act(() => result.current.start()); await opened();
    act(() => result.current.stop());
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    const signal = transcribe.mock.calls[0]![1] as AbortSignal;
    act(() => result.current.cancel());
    expect(signal.aborted).toBe(true);
    await act(async () => answer.resolve("удали файлы"));
    expect(onText).not.toHaveBeenCalled(); expect(onError).not.toHaveBeenCalled();
  });

  it.each([false, true])("old ASR error cannot stop or report into new capture (pauseSend=%s)", async (pauseSend) => {
    ready(); const answer = deferred<string>();
    const onText = vi.fn(); const onError = vi.fn();
    const transcribe = vi.fn().mockReturnValueOnce(answer.promise).mockResolvedValue("новая фраза");
    const { result } = renderHook(() => useVoice({ local: { transcribe }, onText, onError, pauseSend }));
    act(() => result.current.start()); await opened();
    act(() => result.current.stop());
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    act(() => result.current.start()); await opened();
    await act(async () => answer.reject(new Error("stale failure")));
    expect(result.current.listening).toBe(true); expect(onError).not.toHaveBeenCalled();
    act(() => result.current.stop());
    await waitFor(() => expect(onText).toHaveBeenCalledWith("новая фраза"));
    expect(startRecording).toHaveBeenCalledTimes(2);
  });

  it("late success cannot submit an old task or finish a newer recording", async () => {
    ready(); const answer = deferred<string>(); const onText = vi.fn();
    const transcribe = vi.fn().mockReturnValueOnce(answer.promise).mockResolvedValue("new");
    const { result } = renderHook(() => useVoice({ local: { transcribe }, onText, onError: vi.fn() }));
    act(() => result.current.start()); await opened(); act(() => result.current.stop());
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    act(() => result.current.start()); await opened();
    await act(async () => answer.resolve("old destructive request"));
    expect(onText).not.toHaveBeenCalled(); expect(result.current.listening).toBe(true);
    expect(startRecording).toHaveBeenCalledTimes(2);
    act(() => result.current.stop());
    await waitFor(() => expect(onText).toHaveBeenCalledWith("new"));
  });

  it("stopping always mode during ASR never submits or reopens capture", async () => {
    let sink: FrameSink | undefined;
    vi.mocked(startRecording).mockImplementation(async (_rate, callback) => { sink = callback; return { stop: vi.fn().mockResolvedValue(recording) }; });
    const answer = deferred<string>(); const onText = vi.fn(); const onError = vi.fn();
    const transcribe = vi.fn().mockReturnValue(answer.promise);
    const { result } = renderHook(() => useVoice({ local: { transcribe }, always: true, onText, onError }));
    act(() => result.current.start()); await opened();
    act(() => {
      for (let i = 0; i < 5; i++) sink?.(new Float32Array(1024).fill(0.3), 16000);
      for (let i = 0; i < 20; i++) sink?.(new Float32Array(1024), 16000);
    });
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    act(() => result.current.stop());
    await act(async () => answer.resolve("not a task anymore"));
    expect(onText).not.toHaveBeenCalled(); expect(onError).not.toHaveBeenCalled();
    expect(result.current.listening).toBe(false); expect(startRecording).toHaveBeenCalledOnce();
  });

  it("pending permission is aborted; late recorder never replaces the new recorder", async () => {
    const old = deferred<Recorder>(); const oldStop = vi.fn().mockResolvedValue(recording);
    const newStop = vi.fn().mockResolvedValue(recording);
    vi.mocked(startRecording).mockReturnValueOnce(old.promise).mockResolvedValueOnce({ stop: newStop });
    const transcribe = vi.fn().mockResolvedValue("new"); const onText = vi.fn();
    const { result } = renderHook(() => useVoice({ local: { transcribe }, onText, onError: vi.fn(), pauseSend: false }));
    act(() => result.current.start());
    const signal = vi.mocked(startRecording).mock.calls[0]![2]!.signal!;
    act(() => result.current.cancel()); expect(signal.aborted).toBe(true);
    act(() => result.current.start()); await opened();
    await act(async () => old.resolve({ stop: oldStop }));
    expect(oldStop).toHaveBeenCalledOnce(); expect(newStop).not.toHaveBeenCalled();
    act(() => result.current.stop());
    await waitFor(() => expect(onText).toHaveBeenCalledWith("new"));
    expect(newStop).toHaveBeenCalledOnce();
  });

  it.each(["disable", "unmount"])("%s invalidates an already running ASR", async (end) => {
    ready(); const answer = deferred<string>(); const onText = vi.fn(); const onError = vi.fn();
    const transcribe = vi.fn().mockReturnValue(answer.promise);
    const { result, rerender, unmount } = renderHook(({ enabled }) => useVoice({ local: { transcribe }, onText, onError, enabled }), { initialProps: { enabled: true } });
    act(() => result.current.start()); await opened(); act(() => result.current.stop());
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    if (end === "disable") rerender({ enabled: false }); else unmount();
    await act(async () => answer.resolve("stale command"));
    expect(onText).not.toHaveBeenCalled(); expect(onError).not.toHaveBeenCalled();
  });

  it("always mode cancellation during ASR discards only that phrase and resumes", async () => {
    let sink: FrameSink | undefined;
    vi.mocked(startRecording).mockImplementation(async (_rate, callback) => { sink = callback; return { stop: vi.fn().mockResolvedValue(recording) }; });
    const answer = deferred<string>(); const onText = vi.fn(); const onError = vi.fn();
    const transcribe = vi.fn().mockReturnValueOnce(answer.promise).mockResolvedValue("следующая");
    const { result } = renderHook(() => useVoice({ local: { transcribe }, always: true, onText, onError }));
    const phrase = () => act(() => {
      for (let i = 0; i < 5; i++) sink?.(new Float32Array(1024).fill(0.3), 16000);
      for (let i = 0; i < 20; i++) sink?.(new Float32Array(1024), 16000);
    });
    act(() => result.current.start()); await opened(); phrase();
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    const signal = transcribe.mock.calls[0]![1] as AbortSignal;
    act(() => result.current.cancel());
    expect(signal.aborted).toBe(true);
    await act(async () => answer.resolve("не выполнять"));
    await waitFor(() => expect(startRecording).toHaveBeenCalledTimes(2));
    expect(result.current.listening).toBe(true); expect(onText).not.toHaveBeenCalled();
    phrase(); await waitFor(() => expect(onText).toHaveBeenCalledWith("следующая"));
    expect(onError).not.toHaveBeenCalled();
    act(() => result.current.stop());
  });

  it("system recognition cancellation stops the device and ignores late callbacks", () => {
    const deviceStop = vi.fn(); vi.mocked(listen).mockReturnValueOnce({ stop: deviceStop });
    const onText = vi.fn(); const onError = vi.fn();
    const { result } = renderHook(() => useVoice({ onText, onError }));
    act(() => result.current.start());
    const callbacks = vi.mocked(listen).mock.calls.at(-1)![0] as VoiceListeners;
    act(() => result.current.cancel());
    expect(deviceStop).toHaveBeenCalledOnce();
    act(() => { callbacks.onText("stale"); callbacks.onError("stale"); });
    expect(onText).not.toHaveBeenCalled(); expect(onError).not.toHaveBeenCalled();
  });

  it("Escape cancels ASR after release without swallowing unrelated Escape", async () => {
    ready(); const answer = deferred<string>(); const onText = vi.fn();
    const transcribe = vi.fn().mockReturnValue(answer.promise);
    const { result } = renderHook(() => useVoice({ local: { transcribe }, onText, onError: vi.fn() }));
    const idleEscape = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    window.dispatchEvent(idleEscape); expect(idleEscape.defaultPrevented).toBe(false);
    act(() => result.current.start()); await opened(); act(() => result.current.stop());
    await waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
    await act(async () => answer.resolve("stale"));
    expect(onText).not.toHaveBeenCalled();
  });

  // D-085, шаг 183: обрыв останавливает все режимы без отправки части фразы.
  it.each([
    { always: false, pauseSend: false },
    { always: false, pauseSend: true },
    { always: true, pauseSend: true },
  ])("обрыв трека отменяет захват и позволяет повторить: %o", async ({ always, pauseSend }) => {
    ready();
    const onError = vi.fn(); const onText = vi.fn(); const transcribe = vi.fn();
    const { result } = renderHook(() => useVoice({ local: { transcribe }, onText, onError, always, pauseSend }));
    act(() => result.current.start()); await opened();
    const options = vi.mocked(startRecording).mock.calls[0]![2]!;
    expect(result.current.listening).toBe(true);
    act(() => options.onDeviceLost!());
    expect(options.signal?.aborted).toBe(true);
    expect(result.current.listening).toBe(false);
    expect(result.current.processing).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
    expect(onError.mock.calls[0]![0]).toContain("текущая фраза не отправлена");
    act(() => { options.onDeviceLost!(); result.current.stop(); });
    expect(onError).toHaveBeenCalledOnce();
    expect(transcribe).not.toHaveBeenCalled(); expect(onText).not.toHaveBeenCalled();
    act(() => result.current.start()); await opened();
    expect(result.current.listening).toBe(true);
    expect(startRecording).toHaveBeenCalledTimes(2);
    act(() => result.current.cancel());
  });

  // D-085: событие старого устройства не может завершить новую запись.
  it("поздний обрыв предыдущего трека не останавливает следующий", async () => {
    ready(); const onError = vi.fn();
    const { result } = renderHook(() => useVoice({ local: { transcribe: vi.fn() }, onText: vi.fn(), onError, pauseSend: false }));
    act(() => result.current.start()); await opened();
    const old = vi.mocked(startRecording).mock.calls[0]![2]!;
    act(() => result.current.cancel());
    act(() => result.current.start()); await opened();
    act(() => old.onDeviceLost!());
    expect(result.current.listening).toBe(true); expect(onError).not.toHaveBeenCalled();
    act(() => result.current.cancel());
  });

  // D-085: отмена фразы в постоянном режиме не отменяет слежение за ещё открытым устройством.
  it("обрыв текущего трека после отмены фразы завершает постоянное слушание", async () => {
    ready(); const onError = vi.fn();
    const { result } = renderHook(() => useVoice({ local: { transcribe: vi.fn() }, onText: vi.fn(), onError, always: true }));
    act(() => result.current.start()); await opened();
    const current = vi.mocked(startRecording).mock.calls[0]![2]!;
    act(() => result.current.cancel());
    expect(result.current.listening).toBe(true);
    act(() => current.onDeviceLost!());
    expect(result.current.listening).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
  });

  // D-085: поздний сигнал старого сегмента не завершает следующий.
  it("поздний обрыв старой фразы не останавливает новый сегмент", async () => {
    let sink: FrameSink | undefined;
    vi.mocked(startRecording).mockImplementation(async (_rate, callback) => { sink = callback; return { stop: vi.fn().mockResolvedValue(recording) }; });
    const onError = vi.fn();
    const { result } = renderHook(() => useVoice({ local: { transcribe: vi.fn().mockResolvedValue("тест") }, onText: vi.fn(), onError, always: true }));
    act(() => result.current.start()); await opened();
    const old = vi.mocked(startRecording).mock.calls[0]![2]!;
    act(() => {
      for (let i = 0; i < 5; i++) sink?.(new Float32Array(1024).fill(0.3), 16000);
      for (let i = 0; i < 20; i++) sink?.(new Float32Array(1024), 16000);
    });
    await waitFor(() => expect(startRecording).toHaveBeenCalledTimes(2));
    act(() => old.onDeviceLost!());
    expect(result.current.listening).toBe(true); expect(onError).not.toHaveBeenCalled();
    act(() => result.current.stop());
  });

  // D-086, шаг 183: отказ stop не доказывает сохранение или распознавание фрагмента.
  it("сбой записи объясняется без выдуманного сохранения (шаг 55)", async () => {
    // Выдернули гарнитуру: recorder.stop() падает. Показать «NotReadableError»
    // значит сказать человеку «сам разбирайся» — а он говорил и ждёт, что его
    // услышали.
    vi.mocked(startRecording).mockResolvedValue({
      stop: vi.fn().mockRejectedValue(new Error("NotReadableError: track ended")),
    });
    const errors: string[] = [];
    const transcribe = vi.fn();
    const { result } = renderHook(() =>
      useVoice({ local: { transcribe }, onText: vi.fn(), onError: (m) => errors.push(m) }),
    );

    act(() => result.current.start());
    await opened();
    act(() => result.current.stop());
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    expect(errors.length).toBeGreaterThan(0);
    // Сказано, что случилось и что делать; английского имени ошибки нет.
    expect(errors[0]).toContain("фраза не получена");
    expect(errors[0]).not.toMatch(/NotReadableError|сохранено|сейчас разберу/);
  });

  it("подсказка по словарю доходит до движка, а не остаётся в правилах (шаг 56)", async () => {
    // В «открой блокнот» ошибаются именно на имени программы, и вся фраза
    // становится другой. Подсказка должна идти в распознаватель, а не лежать
    // рядом красивым правилом.
    ready();
    const transcribe = vi.fn().mockResolvedValue("открой блокнот");
    const hints: string[] = [];
    const { result } = renderHook(() =>
      useVoice({
        local: { transcribe },
        process: "code.exe",
        own: ["Отчёт Квартал-3"],
        onText: vi.fn(),
        onError: vi.fn(),
        onHint: (said) => hints.push(said),
      }),
    );

    act(() => result.current.start());
    await opened();
    act(() => result.current.stop());
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    expect(transcribe).toHaveBeenCalled();
    const terms = transcribe.mock.calls[0]?.[2] as string[] | undefined;
    // Своё слово — первым: человек добавил его, потому что его не слышат.
    expect(terms?.[0]).toBe("Отчёт Квартал-3");
    expect(terms).toContain("code");
    // И сказано, чем помогли: иначе та же фраза распознаётся иначе без причины.
    expect(hints.length).toBeGreaterThan(0);
    expect(hints[0]).toContain("распознаю точнее");
  });
});
