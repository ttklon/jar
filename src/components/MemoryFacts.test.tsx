// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryFacts } from "./MemoryFacts";

/**
 * «Что я о вас помню» — проверяется глазами человека: все факты в одном списке,
 * у каждого ровно одна кнопка, забытое исчезает и объясняется словами.
 */

let stored: Record<string, string> = {};

/**
 * Заглушка удаляет **по точному ключу** — как ядро.
 *
 * Раньше она искала первую попавшуюся строку по префиксу до двоеточия. Из-за
 * этого она «удаляла» ключ, которого в базе нет, и тест был зелёным на дефекте:
 * экран строил id `folder:<значение>`, а в памяти лежало `вопрос:путь`. Нажатие
 * «забыть» показывало «удалено», а факт оставался. Заглушка обязана врать
 * меньше, чем проверяемый код, иначе она проверяет саму себя.
 */
const forgetFact = vi.fn(async (id: string) => {
  delete stored[id];
  return id;
});

const rememberFact = vi.fn(async (key: string, value: string) => {
  stored[key] = value;
});

const readFacts = vi.fn(async () => Object.entries(stored).map(([key, value]) => ({ key, value })));

vi.mock("../ipc", () => ({
  isTauri: () => true,
  facts: () => readFacts(),
  forgetFact: (id: string) => forgetFact(id),
  rememberFact: (key: string, value: string) => rememberFact(key, value),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  stored = {};
});

describe("экран памяти", () => {
  it("показывает все факты одним списком и ровно одну кнопку на факт", async () => {
    stored = { "folder:D:\\Отчёты": "отчёты", "voice:Алла": "Алла" };
    render(<MemoryFacts />);

    expect(await screen.findByText(/2 факта, каждый удаляется одной кнопкой/)).toBeTruthy();
    // Факт назван своими словами: вид и значение, без внутреннего ключа.
    expect(screen.getByText("папка D:\\Отчёты")).toBeTruthy();
    expect(screen.getByText("голос Алла")).toBeTruthy();
    expect(screen.queryByText(/folder:/)).toBeNull();
    // Ни «очистить всё», ни второго действия на строку. Кнопок «забыть» —
    // ровно по одной на факт; «показать файлом» — не действие над фактом, а
    // другой вид того же списка, поэтому в этот счёт не входит.
    expect(screen.queryByText(/очистить всё/i)).toBeNull();
    expect(screen.getAllByRole("button", { name: /^забыть: / })).toHaveLength(2);
  });

  it("удалённый факт исчезает из списка, но может появиться снова", async () => {
    stored = { "voice:Алла": "Алла" };
    render(<MemoryFacts />);

    fireEvent.click(await screen.findByRole("button", { name: /забыть/ }));

    expect(await screen.findByText(/после запроса факт не найден в списке: голос Алла/)).toBeTruthy();
    expect(screen.getByText(/Если сказать это снова, факт может появиться заново/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("голос Алла")).toBeNull());
  });

  it("ответ на вопрос плана показан словами человека, а не именем поля", async () => {
    // Настоящий дефект шага 41: ядро хранит `вопрос:путь` → `D:\\Отчёты`, а
    // экран показывал «папка путь» — значение бралось из ключа, а само
    // значение не показывалось вообще.
    stored = { "вопрос:путь": "D:\\Отчёты" };
    render(<MemoryFacts />);

    expect(await screen.findByText("путь: D:\\Отчёты")).toBeTruthy();
    expect(screen.queryByText(/папка путь/)).toBeNull();
  });

  it("«забыть» удаляет тот ключ, который лежит в памяти", async () => {
    // Главное: id факта — настоящий ключ базы. Иначе удаление промахивается.
    stored = { "вопрос:путь": "D:\\Отчёты", "voice:Алла": "Алла" };
    render(<MemoryFacts />);

    fireEvent.click(await screen.findByRole("button", { name: "забыть: путь: D:\\Отчёты" }));

    await waitFor(() => expect(forgetFact).toHaveBeenCalledWith("вопрос:путь"));
    // И второй факт не тронут: удаляется ровно то, что показано.
    await waitFor(() => expect(screen.queryByText("путь: D:\\Отчёты")).toBeNull());
    expect(screen.getByText("голос Алла")).toBeTruthy();
  });

  it("служебное названо служебным, а не привычкой", async () => {
    // Хеш модели — не «память обо мне». Показывать его как «папка qwen» значит
    // врать дважды: и про вид, и про то, что это вообще ваша привычка.
    stored = { "model.sha256:qwen": "abc123" };
    render(<MemoryFacts />);

    expect(await screen.findByText("модель «qwen» (отпечаток)")).toBeTruthy();
    expect(screen.getByText(/служебное/)).toBeTruthy();
    expect(screen.queryByText(/папка qwen/)).toBeNull();
  });

  it("память показывается файлом, который человек может поправить", async () => {
    stored = { "вопрос:путь": "D:\\Отчёты" };
    render(<MemoryFacts />);
    await screen.findByText(/1 факт/);

    fireEvent.click(screen.getByRole("button", { name: /показать файлом/ }));

    const file = (await screen.findByLabelText("файл памяти")) as HTMLTextAreaElement;
    // В файле — слово человека и происхождение, а не внутренний ключ.
    expect(file.value).toContain("D:\\Отчёты");
    expect(file.value).toContain("вы сказали");
    expect(file.value).toContain("Память приложения");
    expect(file.value).not.toContain("вопрос:путь");
  });

  it("правка файла принимается и называет результат", async () => {
    stored = { "voice:Алла": "Алла" };
    render(<MemoryFacts />);
    await screen.findByText(/1 факт/);
    fireEvent.click(screen.getByRole("button", { name: /показать файлом/ }));

    const file = (await screen.findByLabelText("файл памяти")) as HTMLTextAreaElement;
    fireEvent.change(file, { target: { value: "folder: D:\\Архив — вы сказали\n" } });
    fireEvent.click(screen.getByRole("button", { name: /принять правку/ }));

    // «Прочитано 1» — число, а не обещание «сохранено».
    expect(await screen.findByText(/прочитано 1/)).toBeTruthy();
    await waitFor(() => expect(rememberFact).toHaveBeenCalledWith("folder:D:\\Архив", "D:\\Архив"));
  });

  it("непонятная строка в файле называется, а не теряется", async () => {
    stored = {};
    render(<MemoryFacts />);
    await screen.findByText(/в памяти ничего нет/);
    fireEvent.click(screen.getByRole("button", { name: /показать файлом/ }));

    const file = (await screen.findByLabelText("файл памяти")) as HTMLTextAreaElement;
    fireEvent.change(file, { target: { value: "это я так, заметка\n" } });
    fireEvent.click(screen.getByRole("button", { name: /принять правку/ }));

    // «заметка» есть и в подсказке у поля, поэтому ищем строку отчёта целиком:
    // «пропущено 1: это я так, заметка».
    expect(await screen.findByText(/пропущено 1: это я так, заметка/)).toBeTruthy();
  });

  it("пустая память говорит об этом словами, а не пустым экраном", async () => {
    render(<MemoryFacts />);

    expect(await screen.findByText(/в памяти ничего нет/)).toBeTruthy();
    // Удалять нечего — кнопок «забыть» нет. «Показать файлом» остаётся: файл
    // можно посмотреть и дописать в него факт руками.
    expect(screen.queryAllByRole("button", { name: /^забыть: / })).toHaveLength(0);
    expect(screen.getByRole("button", { name: /показать файлом/ })).toBeTruthy();
  });
});

/** D-033, шаг 149: удаление нельзя объявлять до ответа и повторного чтения. */
describe("проверка удаления факта", () => {
  it("отказ памяти не выдаётся за удаление", async () => {
    stored = { "voice:Алла": "Алла" };
    forgetFact.mockRejectedValueOnce(new Error("ошибка"));
    render(<MemoryFacts />);
    fireEvent.click(await screen.findByRole("button", { name: "забыть: голос Алла" }));
    expect(await screen.findByText(/не удалось удалить факт/)).toBeTruthy();
    expect(screen.getByText("голос Алла")).toBeTruthy();
    expect(screen.queryByText(/после запроса факт не найден в списке: голос Алла/)).toBeNull();
  });

  it("успешный ответ без удаления не выдаётся за удаление", async () => {
    stored = { "voice:Алла": "Алла" };
    forgetFact.mockResolvedValueOnce("voice:Алла");
    render(<MemoryFacts />);
    fireEvent.click(await screen.findByRole("button", { name: "забыть: голос Алла" }));
    expect(await screen.findByText(/факт остался в памяти/)).toBeTruthy();
    expect(screen.queryByText(/после запроса факт не найден в списке: голос Алла/)).toBeNull();
  });

  it("ошибка повторного чтения не считается доказанным удалением", async () => {
    stored = { "voice:Алла": "Алла" };
    render(<MemoryFacts />);
    const button = await screen.findByRole("button", { name: "забыть: голос Алла" });
    readFacts.mockRejectedValueOnce(new Error("не читается"));
    fireEvent.click(button);
    expect(await screen.findByText(/проверить память не удалось/)).toBeTruthy();
    expect(screen.queryByText(/после запроса факт не найден в списке: голос Алла/)).toBeNull();
  });

  it("ожидает ответа и блокирует повторное нажатие", async () => {
    stored = { "voice:Алла": "Алла" };
    let finish: (() => void) | undefined;
    forgetFact.mockImplementationOnce((id) => new Promise<string>((resolve) => {
      finish = () => { delete stored[id]; resolve(id); };
    }));
    render(<MemoryFacts />);
    const button = await screen.findByRole("button", { name: "забыть: голос Алла" }) as HTMLButtonElement;
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button.disabled).toBe(true);
    expect(forgetFact).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/после запроса факт не найден в списке: голос Алла/)).toBeNull();
    finish?.();
    expect(await screen.findByText(/после запроса факт не найден в списке: голос Алла/)).toBeTruthy();
  });
});

/** D-034, шаг 150: ошибка чтения — не пустая память. */
describe("недоступная память", () => {
  it("показывает ошибку вместо пустого списка и позволяет перечитать", async () => {
    stored = { "voice:Алла": "Алла" };
    readFacts.mockRejectedValueOnce(new Error("база недоступна"));
    render(<MemoryFacts />);
    expect(await screen.findByText(/память не ответила: база недоступна/)).toBeTruthy();
    expect(screen.queryByText(/в памяти ничего нет/)).toBeNull();
    expect((screen.getByRole("button", { name: /показать файлом/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /прочитать память снова/ }));
    expect(await screen.findByText("голос Алла")).toBeTruthy();
    expect(screen.queryByText(/память не ответила/)).toBeNull();
    expect((screen.getByRole("button", { name: /показать файлом/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("ошибка проверки удаления скрывает устаревший список, пока память не прочитают снова", async () => {
    stored = { "voice:Алла": "Алла" };
    render(<MemoryFacts />);
    const button = await screen.findByRole("button", { name: "забыть: голос Алла" });
    readFacts.mockRejectedValueOnce(new Error("база недоступна"));
    fireEvent.click(button);
    expect(await screen.findByText(/проверить память не удалось/)).toBeTruthy();
    expect(screen.queryByText("голос Алла")).toBeNull();
    expect(screen.queryByText(/в памяти ничего нет/)).toBeNull();
    expect((screen.getByRole("button", { name: /показать файлом/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /прочитать память снова/ }));
    expect(await screen.findByText(/в памяти ничего нет/)).toBeTruthy();
  });
});

/** D-032, шаг 148: прочитать файл не значит записать его в память. */
describe("результат записи файла памяти", () => {
  it("частичный отказ не скрывается и успешные факты остаются видимыми", async () => {
    rememberFact.mockImplementationOnce(async (key, value) => { stored[key] = value; });
    rememberFact.mockImplementationOnce(async () => { throw new Error("личная ошибка"); });
    render(<MemoryFacts />);
    await screen.findByText(/в памяти ничего нет/);
    fireEvent.click(screen.getByRole("button", { name: /показать файлом/ }));
    fireEvent.change(screen.getByLabelText("файл памяти"), { target: { value: "folder: D:\\Архив — вы сказали\nvoice: Алла — вы сказали\n" } });
    fireEvent.click(screen.getByRole("button", { name: /принять правку/ }));
    expect(await screen.findByText(/прочитано 2; записано 1 из 2; не записаны факты по порядку чтения: 2/)).toBeTruthy();
    expect(await screen.findByText("папка D:\\Архив")).toBeTruthy();
    expect(screen.queryByText("голос Алла")).toBeNull();
    expect(screen.queryByText(/личная ошибка/)).toBeNull();
  });

  it("пока запись не завершена, нельзя отправить её повторно или изменить текст", async () => {
    let finish: (() => void) | undefined;
    rememberFact.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<MemoryFacts />);
    await screen.findByText(/в памяти ничего нет/);
    fireEvent.click(screen.getByRole("button", { name: /показать файлом/ }));
    fireEvent.change(screen.getByLabelText("файл памяти"), { target: { value: "voice: Алла — вы сказали\n" } });
    const button = screen.getByRole("button", { name: /принять правку/ }) as HTMLButtonElement;
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button.disabled).toBe(true);
    expect((screen.getByLabelText("файл памяти") as HTMLTextAreaElement).disabled).toBe(true);
    expect(rememberFact).toHaveBeenCalledTimes(1);
    finish?.();
    expect(await screen.findByText(/записано 1 из 1/)).toBeTruthy();
    expect(button.disabled).toBe(false);
  });

  it("полный отказ и повторная попытка показывают разные исходы", async () => {
    rememberFact.mockImplementationOnce(async () => { throw new Error("отказ"); });
    render(<MemoryFacts />);
    await screen.findByText(/в памяти ничего нет/);
    fireEvent.click(screen.getByRole("button", { name: /показать файлом/ }));
    fireEvent.change(screen.getByLabelText("файл памяти"), { target: { value: "voice: Алла — вы сказали\nнепонятная строка\n" } });
    fireEvent.click(screen.getByRole("button", { name: /принять правку/ }));
    expect(await screen.findByText(/пропущено 1: непонятная строка; записано 0 из 1; не записаны факты по порядку чтения: 1/)).toBeTruthy();
    expect(screen.queryByText("голос Алла")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /принять правку/ }));
    expect(await screen.findByText(/записано 1 из 1/)).toBeTruthy();
    expect(await screen.findByText("голос Алла")).toBeTruthy();
  });

  it("следующая запись начинается после завершения предыдущей", async () => {
    let finish: (() => void) | undefined;
    rememberFact.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<MemoryFacts />);
    await screen.findByText(/в памяти ничего нет/);
    fireEvent.click(screen.getByRole("button", { name: /показать файлом/ }));
    fireEvent.change(screen.getByLabelText("файл памяти"), { target: { value: "voice: Алла — вы сказали\nvoice: Алла — вы сказали\n" } });
    fireEvent.click(screen.getByRole("button", { name: /принять правку/ }));
    expect(rememberFact).toHaveBeenCalledTimes(1);
    finish?.();
    expect(await screen.findByText(/записано 2 из 2/)).toBeTruthy();
    expect(rememberFact).toHaveBeenCalledTimes(2);
  });

  it("старые ключи ответов не выдаются за заменённые", async () => {
    stored = { "вопрос:путь": "D:\\Отчёты" };
    render(<MemoryFacts />);
    await screen.findByText("путь: D:\\Отчёты");
    fireEvent.click(screen.getByRole("button", { name: /показать файлом/ }));
    fireEvent.click(screen.getByRole("button", { name: /принять правку/ }));
    expect(await screen.findByText(/записано 1 из 1; ответы на вопросы могут остаться под прежними ключами/)).toBeTruthy();
    expect(stored["вопрос:путь"]).toBe("D:\\Отчёты");
  });
});

describe("поиск в памяти по смыслу", () => {
  it("синоним находит факт и говорит, почему нашёл", async () => {
    stored = { "folder:D:\\Отчёты": "отчёты", "voice:Алла": "Алла" };
    render(<MemoryFacts />);
    await screen.findByText(/2 факта/);

    // «директория» — синоним «папки», слова «папка» в запросе нет вовсе.
    fireEvent.change(screen.getByLabelText("найти в памяти"), { target: { value: "директория" } });

    expect(await screen.findByText("папка D:\\Отчёты")).toBeTruthy();
    expect(screen.queryByText("голос Алла")).toBeNull();
    // Причина находки названа словами правила — «это папка», а не просто
    // «нашлось»: иначе поиск выглядел бы угадыванием.
    expect(screen.getByText("это папка")).toBeTruthy();
  });

  it("латинская раскладка не мешает найти русское слово", async () => {
    stored = { "folder:D:\\Отчёты": "отчёты" };
    render(<MemoryFacts />);
    await screen.findByText(/1 факт/);

    // «Gfgrf» — это «Папка», набранная в латинице.
    fireEvent.change(screen.getByLabelText("найти в памяти"), { target: { value: "Gfgrf" } });

    expect(await screen.findByText("папка D:\\Отчёты")).toBeTruthy();
  });

  it("пустой результат предлагает близкое слово, а не молчит", async () => {
    stored = { "folder:D:\\Отчёты": "отчёты" };
    render(<MemoryFacts />);
    await screen.findByText(/1 факт/);

    fireEvent.change(screen.getByLabelText("найти в памяти"), { target: { value: "отчот" } });

    const said = await screen.findByRole("status");
    expect(said.textContent).toMatch(/нашлось|может быть/i);
  });
});

/**
 * Шаг 90: рядом со списком — картина «что память знает обо мне».
 */
describe("картина памяти", () => {
  it("по строке на вид, с числом; и названо, чего в памяти нет", async () => {
    stored = { "folder:D:\\Отчёты": "D:\\Отчёты", "folder:C:\\Сметы": "C:\\Сметы" };
    render(<MemoryFacts />);
    expect(await screen.findByText("Что память знает обо мне")).toBeTruthy();
    expect(screen.getByText(/папки: 2 — например/)).toBeTruthy();
    // Чего нет — сказано, а не пропущено: молчание похоже на «не проверяли».
    expect(screen.getAllByText(/нет в памяти: .*пароли/).length).toBeGreaterThan(0);
  });
});
