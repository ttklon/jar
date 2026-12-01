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

  /** D-053, шаг 163: до защиты файла экран не запускает опасные изменения. */
  it("показывает имена как непроверенные и не предлагает изменять файл", async () => {
    render(<People />);
    expect(await screen.findByText(/Гость · гость \(метка\)/)).toBeTruthy();
    expect(screen.getByText(/показанный список не подтверждён/)).toBeTruthy();
    expect(screen.getByText(/Изменение, переключение и удаление временно отключены/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /завести|удалить человека|это Гость|забыть профиль/ })).toBeNull();
    expect(personAdd).not.toHaveBeenCalled();
    expect(personSwitch).not.toHaveBeenCalled();
    expect(personRemove).not.toHaveBeenCalled();
  });

  it("пустой ответ не доказывает отсутствия записей", async () => {
    vi.mocked(people).mockResolvedValue({ current: "", people: [] });
    render(<People />);
    expect(await screen.findByText(/Записей не получено; это не подтверждает, что список пуст/)).toBeTruthy();
    expect(screen.queryByText(/профиль создаётся сам/)).toBeNull();
  });

  it("ошибка не показывает старый или пустой список, повтор возможен", async () => {
    vi.mocked(people).mockRejectedValueOnce(new Error("сбой")).mockResolvedValueOnce(two);
    render(<People />);
    expect(await screen.findByText(/Не удалось прочитать список людей/)).toBeTruthy();
    expect(screen.queryByText(/Записей не получено/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Попробовать снова" }));
    expect(await screen.findByText(/Аня — выбран в списке/)).toBeTruthy();
  });

  it("в браузере не выдаёт тестовый ответ за настоящий список", async () => {
    vi.mocked(isTauri).mockReturnValue(false);
    render(<People />);
    expect(await screen.findByText(/В браузере список людей недоступен/)).toBeTruthy();
    expect(screen.queryByText(/Аня — выбран в списке/)).toBeNull();
  });
});
