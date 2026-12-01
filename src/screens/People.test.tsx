// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { engineStatus, isTauri, memoryRuns, people, personAdd, personRemove, personSwitch } from "../ipc";
import { People } from "./People";

vi.mock("../ipc", () => ({
  isTauri: vi.fn(), people: vi.fn(), memoryRuns: vi.fn(), engineStatus: vi.fn(),
  personAdd: vi.fn(), personSwitch: vi.fn(), personRemove: vi.fn(),
}));

class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

const two = {
  current: "p1",
  people: [
    { id: "p1", name: "Аня", guest: false, facts: 2 },
    { id: "p2", name: "Гость", guest: true, facts: 0 },
  ],
};

beforeEach(() => {
  vi.mocked(isTauri).mockReturnValue(true);
  vi.mocked(people).mockReset().mockResolvedValue(two);
  vi.mocked(memoryRuns).mockReset();
  vi.mocked(engineStatus).mockReset();
  vi.mocked(personAdd).mockReset();
  vi.mocked(personSwitch).mockReset();
  vi.mocked(personRemove).mockReset();
});
afterEach(cleanup);

describe("люди: список и его пределы", () => {
  /** D-051, шаг 162: кэш истории не доказывает сохранность при переключении. */
  it("не обещает сохранность при переключении и не читает фальшивый снимок", async () => {
    render(<People />);
    expect(await screen.findByText(/Аня — выбран в списке/)).toBeTruthy();
    expect(screen.getByText(/Сохранность черновика, идущих дел и модели при переключении не проверяется/)).toBeTruthy();
    expect(screen.queryByText(/потерь не найдено|нечего было терять|осталось на месте:/)).toBeNull();
    expect(memoryRuns).not.toHaveBeenCalled();
    expect(engineStatus).not.toHaveBeenCalled();
  });

  /** D-052, шаг 163: учебные сценарии не выдают себя за защиту и перенос. */
  it("не обещает изоляцию, гостевые права, проверку утечек или перенос", async () => {
    render(<People />);
    await screen.findByText(/Аня — выбран в списке/);
    expect(screen.getByText(/выбор профиля не разделяет память и разрешения/)).toBeTruthy();
    expect(screen.getByText(/Метка гостя не ограничивает действия/)).toBeTruthy();
    expect(screen.getByText(/Перенос профиля и его памяти на другой компьютер пока не подключён/)).toBeTruthy();
    expect(screen.queryByText(/две памяти: проверено|утечек нет \(проверок|гостю опасное недоступно/)).toBeNull();
    expect(screen.queryByRole("button", { name: /собрать файл|проверить файл|что будет на новой машине/ })).toBeNull();
    expect(screen.queryByText(/каналы с согласием сейчас/)).toBeNull();
    expect(screen.getByText(/Это учебный сценарий, не проверка ваших разрешений или памяти/)).toBeTruthy();
  });

  /** D-053, шаг 163; D-056, шаг 164: повторы только после проверенного чтения. */
  it("ошибка изменения скрывает прежний список и блокирует повторы до чтения", async () => {
    vi.mocked(personAdd).mockRejectedValueOnce(new Error("не удалось подтвердить замену"));
    // Первый запрос успешен; второй — отказ, третий — восстановление.
    vi.mocked(people).mockReset().mockResolvedValueOnce(two).mockRejectedValueOnce(new Error("база занята")).mockResolvedValueOnce(two);
    render(<People />);
    await screen.findByText(/Аня — выбран в списке/);
    fireEvent.change(screen.getByLabelText("Имя человека"), { target: { value: "Вера" } });
    fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
    expect(await screen.findByText(/Итог изменения неизвестен/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Добавить" })).toBeNull();
    expect(screen.queryByText(/Аня — выбран в списке/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Перечитать список" }));
    expect(await screen.findByText(/Не удалось прочитать список людей/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Добавить" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Перечитать список" }));
    expect(await screen.findByText(/Аня — выбран в списке/)).toBeTruthy();
    expect((screen.getByLabelText("Имя человека") as HTMLInputElement).value).toBe("Вера");
    expect(personAdd).toHaveBeenCalledTimes(1);
  });

  it("успешно добавляет имя и не обещает изоляции", async () => {
    const added = { current: "p1", people: [...two.people, { id: "p3", name: "Вера", guest: true, facts: 0 }] };
    vi.mocked(personAdd).mockResolvedValueOnce(added);
    render(<People />);
    await screen.findByText(/Аня — выбран в списке/);
    fireEvent.change(screen.getByLabelText("Имя человека"), { target: { value: "Вера" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /гость \(метка\)/ }));
    fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
    expect(await screen.findByText(/«Вера» добавлен в список/)).toBeTruthy();
    expect(personAdd).toHaveBeenCalledWith("Вера", true);
    expect(screen.getByText(/Метка гостя не ограничивает действия/)).toBeTruthy();
  });

  it("не принимает неподтверждённый ответ как успех", async () => {
    vi.mocked(personSwitch).mockResolvedValueOnce(two);
    render(<People />);
    await screen.findByText(/Аня — выбран в списке/);
    fireEvent.click(screen.getByRole("button", { name: "Выбрать Гость" }));
    expect(await screen.findByText(/ответ не подтверждает изменение/)).toBeTruthy();
    expect(screen.queryByText(/Выбран профиль «Гость»/)).toBeNull();
  });

  it("выбор и удаление подтверждаются, удаление требует отдельного решения", async () => {
    const switched = { ...two, current: "p2" };
    const removed = { current: "p1", people: [two.people[0]!] };
    vi.mocked(personSwitch).mockResolvedValueOnce(switched);
    vi.mocked(personRemove).mockResolvedValueOnce(removed);
    render(<People />);
    await screen.findByText(/Аня — выбран в списке/);
    fireEvent.click(screen.getByRole("button", { name: "Выбрать Гость" }));
    expect(await screen.findByText(/Выбран профиль «Гость»/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Удалить Гость" }));
    expect(screen.getByText(/Это не удаляет общую память и разрешения/)).toBeTruthy();
    expect(personRemove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Подтвердить удаление" }));
    expect(await screen.findByText(/«Гость» удалён из списка/)).toBeTruthy();
    expect(personRemove).toHaveBeenCalledWith("p2");
    expect((screen.getByRole("button", { name: "Удалить Аня" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("ошибка чтения не показывает пустой список, повтор возможен", async () => {
    vi.mocked(people).mockRejectedValueOnce(new Error("сбой")).mockResolvedValueOnce(two);
    render(<People />);
    expect(await screen.findByText(/Не удалось прочитать список людей/)).toBeTruthy();
    expect(screen.queryByText(/В списке пока нет людей/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Перечитать список" }));
    expect(await screen.findByText(/Аня — выбран в списке/)).toBeTruthy();
  });

  it("в браузере не выдаёт тестовый ответ за настоящий список", async () => {
    vi.mocked(isTauri).mockReturnValue(false);
    render(<People />);
    expect(await screen.findByText(/В браузере список людей недоступен/)).toBeTruthy();
    expect(screen.queryByText(/Аня — выбран в списке/)).toBeNull();
  });
});
