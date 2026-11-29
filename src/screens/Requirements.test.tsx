// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Requirements } from "./Requirements";

/**
 * «Требования и слабая машина» (шаги 232/236/253/492).
 *
 * Проверяем то, что иначе превращается в обещание: числа у батареи, «работа та
 * же» у экономного режима и названное ожидание на медленной машине.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(cleanup);

describe("экран «Требования»", () => {
  it("экономный режим меняет замеры, но не работу", () => {
    render(<Requirements />);
    fireEvent.click(screen.getByRole("button", { name: "экономный" }));
    expect(screen.getByText(/экономный режим включён/)).toBeTruthy();
    expect(screen.getByText(/замеры раз в 5000 мс, анимации 90 мс/)).toBeTruthy();
    // Главное: список дел и порог подтверждения те же.
    expect(screen.getByText(/работа та же: 835 дел/)).toBeTruthy();
  });

  it("батарея названа числом с единицей, а не «экономно»", () => {
    render(<Requirements />);
    expect(screen.getByText(/в простое: .* %\/час/)).toBeTruthy();
    expect(screen.getByText(/в разговоре: .* %\/час/)).toBeTruthy();
  });

  it("на медленной машине ожидание названо с секундами", () => {
    render(<Requirements />);
    fireEvent.click(screen.getByRole("button", { name: "обычная машина" }));
    expect(screen.getByText(/долго: ждём 4 с\. Это медленная машина или занятый диск, а не зависание/)).toBeTruthy();
  });

  it("пустая машина: данных нет — и это данные, а не ошибка", () => {
    render(<Requirements />);
    fireEvent.click(screen.getByRole("button", { name: "с данными" }));
    // Пустая машина — отдельный случай: на ней нечего показать, и это не сбой.
    expect(screen.getByText(/0 фактов, и это не ошибка/)).toBeTruthy();
  });

  it("в приёмке есть слабая машина, и это сказано классом", () => {
    render(<Requirements />);
    expect(screen.getByText(/ноутбук 2015, 4 ГБ · 4 ГБ · 12 ГБ свободно/)).toBeTruthy();
    expect(screen.getByText("класс «слабая»")).toBeTruthy();
  });
});

describe("шаг 108: если не запускается — три шага, а не список причин", () => {
  it("каждый шаг кончается фактом «что видно», и их ровно три", () => {
    render(<Requirements />);
    expect(screen.getByText("Если не запускается: три шага")).toBeTruthy();
    expect(screen.getByText(/^1\. откройте журнал первого запуска/)).toBeTruthy();
    expect(screen.getAllByText(/^видно: /).length).toBe(3);
    // Инструкция проверена собой же, а не объявлена хорошей.
    expect(screen.getByText(/проверка инструкции: три шага, у каждого есть «что видно»/)).toBeTruthy();
  });

  it("известная причина даёт одно действие, а не семь вариантов", () => {
    render(<Requirements />);
    fireEvent.click(screen.getByRole("button", { name: "в журнале «нет WebView2»" }));
    // `role="status"` на экране два (ожидание медленной машины тоже), берём по тексту.
    expect(screen.getByText(/^похоже, причина вот в этом: webview\. Вот что делать — поставить WebView2/)).toBeTruthy();
  });

  it("нет журнала — это названо, а не выдано за «ошибок нет»", () => {
    render(<Requirements />);
    fireEvent.click(screen.getByRole("button", { name: "в журнале «нет WebView2»" }));
    expect(screen.getByText(/последняя ошибка: нет записей — значит, программа не дошла до журнала/)).toBeTruthy();
  });

  it("вредных советов нет даже в разделе «чего не советуем»", () => {
    render(<Requirements />);
    expect(screen.getByText(/отключить антивирус — маскирует причину/)).toBeTruthy();
    expect(screen.getByText(/переустановить — стирает следы, по которым ищут причину/)).toBeTruthy();
  });
});

describe("шаг 121: место на диске и администратор — числами", () => {
  it("место предлагается с числами и без двойного двоеточия", () => {
    render(<Requirements />);
    // D-024: «D::» было дефектом, и оно видно здесь же, на экране.
    expect(
      screen.getByText("Предлагаю хранить на D: — на C: свободно 1,5 ГБ, а нужно 4,0 ГБ; на D: свободно 240,0 ГБ."),
    ).toBeTruthy();
  });

  it("тихий перенос не делается: куда писать — решает человек", () => {
    render(<Requirements />);
    expect(screen.getByText(/тихо переносить не будем: куда писать — решает человек, а не приложение/)).toBeTruthy();
  });

  it("UAC просится только там, где без него нельзя, и у отказа есть выход", () => {
    render(<Requirements />);
    expect(screen.getByText(/установка: понадобится разрешение Windows: запись в Program Files/)).toBeTruthy();
    // Отказ — не тупик: сказано, что можно без администратора.
    expect(screen.getByText(/Можно иначе: поставить для одного пользователя в %LOCALAPPDATA%/)).toBeTruthy();
    // И список того, что работает без него, — приёмочный.
    expect(screen.getByText(/без администратора работает: память и журнал, скачивание и обновление модели, автозапуск \(HKCU\)/)).toBeTruthy();
  });
});
