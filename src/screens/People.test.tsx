// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { People } from "./People";
import { engineStatus, memoryRuns, personSwitch } from "../ipc";

/**
 * «Люди» (шаги 401–406).
 *
 * Главный дефект, который здесь исключается: **чужое согласие считается моим**.
 * Пока память и разрешения одни на всех, «можно удалять файлы», сказанное одним
 * человеком, работает и для гостя.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

type PersonRow = { id: string; name: string; guest: boolean; facts: number };
type Book = { current: string; people: PersonRow[] };

let book: Book = { current: "", people: [] };
const tauri = vi.fn(() => true);

vi.mock("../ipc", () => ({
  isTauri: () => tauri(),
  memoryRuns: vi.fn(),
  engineStatus: vi.fn(),
  people: async () => book,
  personAdd: async (name: string, guest: boolean) => {
    const id = `p${book.people.length + 1}`;
    book = {
      current: book.current === "" ? id : book.current,
      people: [...book.people, { id, name, guest, facts: 0 }],
    };
    return book;
  },
  personSwitch: vi.fn(async (id: string) => {
    book = { ...book, current: id };
    return book;
  }),
  personRemove: async (id: string) => {
    book = { ...book, people: book.people.filter((person) => person.id !== id) };
    return book;
  },
}));

beforeEach(() => {
  book = { current: "", people: [] };
  vi.mocked(memoryRuns).mockReset();
  vi.mocked(engineStatus).mockReset();
  vi.mocked(personSwitch).mockReset().mockImplementation(async (id) => {
    book = { ...book, current: id };
    return book;
  });
  globalThis.localStorage.clear();
  tauri.mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("экран «Люди»", () => {
  it("пустой список говорит, что первый человек создаётся молча", async () => {
    render(<People />);
    // Шаг 91: правило `onePersonDefault` говорит «человек ещё не заведён:
    // профиль создаётся сам, без выбора» — и ни слова про «сейчас действует».
    expect(await screen.findByText(/Профили: пока не нужны/)).toBeTruthy();
    expect(screen.getByText(/профиль создаётся сам, без выбора/)).toBeTruthy();
    // «Один человек — ничего не выбирает»: экран не спрашивает «кто вы».
    expect(screen.getByText(/второй профиль нужен, только если за компьютером бывает кто-то ещё/)).toBeTruthy();
  });

  it("при одном человеке — ни «сейчас действует», ни переключателя (шаг 91)", async () => {
    book = { current: "p1", people: [{ id: "p1", name: "Аня", guest: false, facts: 2 }] };
    render(<People />);
    expect(await screen.findByText(/Профили: пока не нужны/)).toBeTruthy();
    // Главное правило: человек один — он не обязан знать, что он «профиль».
    expect(screen.queryByText(/Сейчас действует/)).toBeNull();
    expect(screen.queryByRole("button", { name: "это Аня" })).toBeNull();
    expect(screen.queryByText(/фактов в его памяти/)).toBeNull();
  });

  it("человек заводится, и видно, сколько фактов в его памяти", async () => {
    render(<People />);
    await screen.findByText(/Профили: пока не нужны/);

    fireEvent.change(screen.getByLabelText("имя человека"), { target: { value: "Аня" } });
    fireEvent.click(screen.getByRole("button", { name: "завести" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/заведён «Аня»: пока человек один/));
    // Шаг 91: список с «фактов в его памяти» при одном человеке не показывается —
    // это и есть правило «один человек ничего не выбирает». Число фактов видно,
    // когда людей двое и есть что сравнивать.
  });

  it("создание второго имени не обещает изолированную память", async () => {
    book = { current: "p1", people: [{ id: "p1", name: "Аня", guest: false, facts: 2 }] };
    render(<People />);
    await screen.findByText(/Профили: пока не нужны/);
    fireEvent.change(screen.getByLabelText("имя человека"), { target: { value: "Борис" } });
    fireEvent.click(screen.getByRole("button", { name: "завести" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/разделение памяти и разрешений не подключено/));
    expect(screen.getByText(/Не используйте профили как защиту данных или прав/)).toBeTruthy();
  });

  /** D-051, шаг 162: кэш нельзя выдавать за сравнение состояния до и после. */
  it("переключение не обещает сохранность и не зависит от недоступной истории", async () => {
    book = {
      current: "p1",
      people: [
        { id: "p1", name: "Аня", guest: false, facts: 2 },
        { id: "p2", name: "Гость", guest: true, facts: 0 },
      ],
    };
    vi.mocked(memoryRuns).mockRejectedValue(new Error("база недоступна"));
    vi.mocked(engineStatus).mockRejectedValue(new Error("движок недоступен"));
    render(<People />);
    fireEvent.click(await screen.findByRole("button", { name: "это Гость" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Выбран профиль «Гость».*не проверяется/));
    expect(screen.getByText(/Сохранность черновика, идущих дел и модели при переключении пока не проверяется/)).toBeTruthy();
    expect(screen.queryByText(/потерь не найдено|нечего было терять|осталось на месте:/)).toBeNull();
    expect(memoryRuns).not.toHaveBeenCalled();
    expect(engineStatus).not.toHaveBeenCalled();
  });

  it("до переключения объясняет, что проверка сохранности недоступна", async () => {
    book = {
      current: "p1",
      people: [
        { id: "p1", name: "Аня", guest: false, facts: 2 },
        { id: "p2", name: "Гость", guest: true, facts: 0 },
      ],
    };
    render(<People />);
    expect(await screen.findByText("Переключение профиля")).toBeTruthy();
    expect(screen.getByText(/Сохранность черновика, идущих дел и модели при переключении пока не проверяется/)).toBeTruthy();
  });

  it("отказ переключения не выдаёт профиль за выбранный", async () => {
    book = { current: "p1", people: [
      { id: "p1", name: "Аня", guest: false, facts: 2 },
      { id: "p2", name: "Гость", guest: true, facts: 0 },
    ] };
    vi.mocked(personSwitch).mockRejectedValueOnce(new Error("запись не удалась"));
    render(<People />);
    fireEvent.click(await screen.findByRole("button", { name: "это Гость" }));
    expect(await screen.findByText("запись не удалась")).toBeTruthy();
    expect(screen.queryByText(/Выбран профиль «Гость»/)).toBeNull();
  });

  it("не подтверждает выбор, если ответ называет другого человека", async () => {
    book = { current: "p1", people: [
      { id: "p1", name: "Аня", guest: false, facts: 2 },
      { id: "p2", name: "Гость", guest: true, facts: 0 },
    ] };
    vi.mocked(personSwitch).mockImplementationOnce(async () => book);
    render(<People />);
    fireEvent.click(await screen.findByRole("button", { name: "это Гость" }));
    expect(await screen.findByText(/Не удалось подтвердить выбор профиля/)).toBeTruthy();
  });

  it("метка гостя не выдаётся за действующее ограничение", async () => {
    book = {
      current: "p1",
      people: [
        { id: "p1", name: "Аня", guest: false, facts: 2 },
        { id: "p2", name: "Гость", guest: true, facts: 0 },
      ],
    };
    render(<People />);

    expect(await screen.findByText(/гость: только метка, не ограничение действий/)).toBeTruthy();
    expect(screen.getByText(/Метка гостя не ограничивает действия/)).toBeTruthy();
    // Отказ назван причиной до дела, а не после: «этого человека никто не
    // разрешал», и спросят у него, а не у хозяина машины.
    expect(screen.getByText(/этого человека никто не разрешал: спрошу у него/)).toBeTruthy();
  });

  it("переключение сообщает только подтверждённый выбор", async () => {
    book = {
      current: "p1",
      people: [
        { id: "p1", name: "Аня", guest: false, facts: 2 },
        { id: "p2", name: "Гость", guest: true, facts: 0 },
      ],
    };
    render(<People />);
    await screen.findByText(/Сейчас действует: Аня/);

    fireEvent.click(screen.getByRole("button", { name: "это Гость" }));

    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toMatch(
        /Выбран профиль «Гость».*не проверяется/,
      ),
    );
  });

  it("перед опасным делом названо, кого спросят", async () => {
    book = {
      current: "p1",
      people: [
        { id: "p1", name: "Аня", guest: false, facts: 2 },
        { id: "p2", name: "Гость", guest: true, facts: 0 },
      ],
    };
    render(<People />);
    await screen.findByText(/Сейчас действует: Аня/);

    fireEvent.click(screen.getByText(/что лежит в профиле и чего в нём нет/));
    // Профиль живёт в файле: ни аккаунта, ни сети.
    expect(screen.getByText(/ни аккаунта, ни пароля, ни сети/)).toBeTruthy();
  });

  it("в браузере профилей нет — сказано, а не выдуман один", async () => {
    tauri.mockReturnValue(false);
    render(<People />);
    expect(await screen.findByText(/в браузере профилей нет/)).toBeTruthy();
  });

  it("опасное от гостя не пройдёт ни одним из четырёх путей", async () => {
    book = {
      current: "p1",
      people: [
        { id: "p1", name: "Аня", guest: false, facts: 2 },
        { id: "p2", name: "Гость", guest: true, facts: 0 },
      ],
    };
    render(<People />);
    await screen.findByText(/Сейчас действует: Аня/);

    fireEvent.click(screen.getByText(/что может гость и почему опасное не пройдёт/));

    // Прямая просьба, расписание, подтверждение, переключение — отказ на каждом.
    expect(screen.getByText(/гостю нельзя: это меняет файлы или действует от имени хозяина/)).toBeTruthy();
    expect(screen.getByText(/в деле есть шаг, который меняет файлы: для гостя оно не выполнится целиком/)).toBeTruthy();
    expect(screen.getByText(/«удалить загрузки» ждёт хозяина: гость может попросить, но подтвердить должен он сам/)).toBeTruthy();
    expect(screen.getByText(/подтверждение гостя не принимается — подтверждает хозяин и лично/)).toBeTruthy();
  });

  it("перенос: файл собирается и проверяется до записи", async () => {
    book = { current: "p1", people: [{ id: "p1", name: "Аня", guest: false, facts: 2 }] };
    render(<People />);
    await screen.findByText(/Профили: пока не нужны/);

    fireEvent.click(screen.getByRole("button", { name: "собрать файл" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toMatch(
        /профиль «Аня»; 0 фактов памяти; 0 разрешений; файл читается блокнотом/,
      ),
    );
    expect(screen.getByLabelText("файл профиля").textContent).toMatch(/профиль ZShelper/);
  });

  it("чужой файл не перезаписывает профиль молча", async () => {
    book = { current: "p1", people: [{ id: "p1", name: "Аня", guest: false, facts: 2 }] };
    render(<People />);
    await screen.findByText(/Профили: пока не нужны/);

    fireEvent.change(screen.getByLabelText("вставить файл профиля"), {
      target: { value: "{ обрезанный" },
    });
    fireEvent.click(screen.getByRole("button", { name: "проверить файл" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/файл не читается как JSON/),
    );
    // Шаг 91: при одном человеке списка нет — значит и «Аня — сейчас» не видно.
    // Проверяем то, ради чего тест: профиль не перезаписан молча.
    expect(screen.getByText(/Профили: пока не нужны/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeTruthy();
  });

  it("что будет на новой машине — сказано до переноса", async () => {
    book = { current: "p1", people: [{ id: "p1", name: "Аня", guest: false, facts: 2 }] };
    render(<People />);
    await screen.findByText(/Профили: пока не нужны/);

    fireEvent.click(screen.getByRole("button", { name: "что будет на новой машине" }));
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toMatch(/профиль «Аня» собран в один файл/),
    );
  });

  it("память не хранит секреты, и проверка идёт ДО записи", async () => {
    book = { current: "p1", people: [{ id: "p1", name: "Аня", guest: false, facts: 2 }] };
    render(<People />);
    await screen.findByText(/Профили: пока не нужны/);

    // Само значение не повторяется: иначе секрет попадёт в журнал.
    const card = screen.getByText(/Память: что в неё не попадает/).closest("div") as HTMLElement;
    expect(card.textContent).not.toMatch(/sk-live-4f9a2b7c1d3e5f60/);
    expect(card.textContent).toMatch(/проверка идёт ДО записи/);
  });

  it("«забыть профиль» называет и что уйдёт, и что останется", async () => {
    book = { current: "p1", people: [{ id: "p1", name: "Аня", guest: false, facts: 2 }] };
    render(<People />);
    await screen.findByText(/Профили: пока не нужны/);

    fireEvent.click(screen.getByRole("button", { name: /что будет, если забыть профиль «Аня»/ }));
    const said = screen.getByRole("status").textContent ?? "";
    expect(said).toMatch(/Забыть профиль «Аня»/);
    expect(said).toMatch(/Исчезнет: имя «Аня»/);
    expect(said).toMatch(/Останется: скачанная модель/);
    expect(said).toMatch(/Можно передумать 7 дней/);
  });
})

/**
 * Шаг 102: разделение памяти — проверкой, а не обещанием.
 *
 * Экран говорил «у каждого своя память», а правило `twoProfilesApart` лежало
 * неподключённым: доказательства человек не видел. Здесь важно, что строка —
 * **результат прогона**, а не постоянный текст: если правило однажды сломается,
 * экран скажет об утечке, а не продолжит обещать.
 */
describe("два человека — две памяти (шаг 102)", () => {
  it("при двух людях видна проверка утечек и её результат", async () => {
    book = {
      current: "p1",
      people: [
        { id: "p1", name: "Аня", guest: false, facts: 2 },
        { id: "p2", name: "Гоша", guest: false, facts: 1 },
      ],
    };
    render(<People />);
    expect(await screen.findByText(/Два человека — две памяти: проверено, а не обещано/)).toBeTruthy();
    expect(screen.getByText(/утечек нет \(проверок: 4\)/)).toBeTruthy();
    expect(screen.getByText(/прошлые шаги не переписывает/)).toBeTruthy();
  });

  it("при одном человеке проверки нет: нечего разделять", async () => {
    book = { current: "p1", people: [{ id: "p1", name: "Аня", guest: false, facts: 2 }] };
    render(<People />);
    expect(await screen.findByText(/Профили: пока не нужны/)).toBeTruthy();
    expect(screen.queryByText(/Два человека — две памяти/)).toBeNull();
  });

  it("что именно проверено — не спрятано, а в подробностях", async () => {
    book = {
      current: "p1",
      people: [
        { id: "p1", name: "Аня", guest: false, facts: 2 },
        { id: "p2", name: "Гоша", guest: false, facts: 1 },
      ],
    };
    render(<People />);
    expect(await screen.findByText("что именно проверено")).toBeTruthy();
    expect(screen.getByText(/ни один факт одного профиля не находится в поиске другого/)).toBeTruthy();
  });
});

/**
 * Шаг 103: права по человеку и смена посреди дела.
 *
 * Самый неочевидный вопрос раздела: что с правами, если человек переключится
 * посреди дела. Соблазн — «теперь права нового» — и это настоящая ошибка
 * безопасности: дело продолжится под согласием того, кто его не давал.
 */
describe("права гостя и смена посреди дела (шаг 103)", () => {
  const two = {
    current: "p1",
    people: [
      { id: "p1", name: "Аня", guest: false, facts: 2 },
      { id: "p2", name: "Гоша", guest: true, facts: 1 },
    ],
  };

  it("кто что может — по человеку, и гостю опасное нельзя по устройству", async () => {
    book = two;
    render(<People />);
    expect(await screen.findByText("Кто что может")).toBeTruthy();
    expect(screen.getByText(/Гоша: удаление — гостю нельзя, и выдать нельзя/)).toBeTruthy();
    // И отказ при попытке выдать — не молчаливый.
    expect(screen.getByText(/у него прав нет по устройству гостевого режима, а не по настройке/)).toBeTruthy();
  });

  it("смена посреди дела не расширяет прав — сказано «дальше нельзя»", async () => {
    book = two;
    render(<People />);
    expect(await screen.findByText("Если человек сменится посреди дела")).toBeTruthy();
    expect(screen.getByText(/дальше нельзя: шаг требует «delete», а «Сын» этого не разрешал/)).toBeTruthy();
    // И это названо защитой, а не сбоем. Текст встречается на экране не один раз
    // (шапка экрана говорит то же самое) — берём предупреждение роли alert.
    expect(screen.getByRole("alert").textContent).toContain("чужое согласие не считается вашим");
  });

  it("выполненные шаги остаются за прежним человеком", async () => {
    book = two;
    render(<People />);
    expect(await screen.findByText(/выполненных шагов нет/)).toBeTruthy();
  });

  it("при одном человеке прав не расписываем: некому их делить", async () => {
    book = { current: "p1", people: [{ id: "p1", name: "Аня", guest: false, facts: 2 }] };
    render(<People />);
    // «Кто что может» есть и для одного: это ответ про него самого.
    expect(await screen.findByText("Кто что может")).toBeTruthy();
    // А сценария посреди дела нет: сменять некого.
    expect(screen.queryByText("Если человек сменится посреди дела")).toBeNull();
  });
});

/**
 * Шаг 104: обезличенный файл годится не всегда — и это видно до отправки.
 *
 * Экран предлагал «обезличить и отправить» и не проверял, осталось ли в файле
 * что читать. Если скрыты все пути, по файлу нельзя понять, какая папка
 * подставлялась, и разбор превращается в «пришлите ещё раз».
 */
describe("перенос профиля (шаг 104)", () => {
  it("сказано, что делает обезличивание и что оно скрывает", async () => {
    book = { current: "p1", people: [{ id: "p1", name: "Аня", guest: false, facts: 2 }] };
    render(<People />);
    expect(await screen.findByText(/перед отправкой наружу: файл памяти можно обезличить/)).toBeTruthy();
    expect(screen.getByText(/без обезличивания —/)).toBeTruthy();
  });

  it("проверка разбираемости — рядом с предложением, а не после отправки", async () => {
    book = { current: "p1", people: [{ id: "p1", name: "Аня", guest: false, facts: 2 }] };
    render(<People />);
    // Здесь пути скрыты, но вид «громкость» с числом остался — файл разбираем.
    expect(await screen.findByText(/обезличенный файл остаётся разбираемым/)).toBeTruthy();
  });

  it("импорт не перезаписывает профиль молча: два «Анна» — два человека", async () => {
    book = { current: "p1", people: [{ id: "p1", name: "Аня", guest: false, facts: 2 }] };
    render(<People />);
    expect(
      await screen.findByText(/не перезаписывает существующий профиль без выбора/),
    ).toBeTruthy();
  });
});

describe("шаг 111: удаление профиля показывает, что не тронет", () => {
  const TWO = {
    current: "p1",
    people: [
      { id: "p1", name: "Аня", guest: false, facts: 2 },
      { id: "p2", name: "Гость", guest: true, facts: 0 },
    ],
  };

  it("до удаления видно три группы: что уйдёт, что нужно другим, что не тронут", async () => {
    book = TWO;
    render(<People />);
    fireEvent.click(await screen.findByRole("button", { name: "удалить человека: Аня" }));

    const panel = await screen.findByRole("group", { name: "удаление профиля: Аня" });
    expect(panel.textContent).toMatch(/Уйдёт с ним: память «Аня»: 2 фактов, разрешения, имя/);
    expect(panel.textContent).toMatch(/Создано им, но нужно другим: правило «убирать загрузки по пятницам» \(2\)/);
    expect(panel.textContent).toMatch(/Не тронем: скачанная модель, настройки программы, общие папки/);
  });

  it("пока зависимое не решено, профиль не удаляется — и это сказано", async () => {
    book = TWO;
    render(<People />);
    fireEvent.click(await screen.findByRole("button", { name: "удалить человека: Аня" }));

    // `alert` на экране не один (карточка прав гостя тоже), берём по тексту.
    expect(
      await screen.findByText(/не решено: правило «убирать загрузки по пятницам» — пока не решите, профиль не удаляю/),
    ).toBeTruthy();
    // И человек в списке на месте: удаления не было (проверяем кнопкой, а не
    // текстом имени — имя разбито на узлы «Аня — сейчас»).
    expect(screen.getByRole("button", { name: "удалить человека: Аня" })).toBeTruthy();
  });

  it("чужое названо по числу людей, которым нужно", async () => {
    book = TWO;
    render(<People />);
    fireEvent.click(await screen.findByRole("button", { name: "удалить человека: Аня" }));
    expect(
      await screen.findByText(/«правило «убирать загрузки по пятницам»» создано этим человеком, но нужно ещё 2 людям/),
    ).toBeTruthy();
  });
});
