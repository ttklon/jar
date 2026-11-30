// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Settings } from "./Settings";

/**
 * Шаг 142: тихий старт — по способу запуска, а не по настройке.
 *
 * Тихий старт — смысл автозапуска: программа уже ждёт, но не мешает. Проблема в
 * том, что «тихо» бывает двух видов, и путать их нельзя:
 *
 *  * при входе в Windows — правильно: человек просил программу под рукой;
 *  * при двойном клике по ярлыку — неправильно: он нажал, чтобы увидеть окно, и
 *    ничего не произошло.
 *
 * Проверяются все четыре способа запуска, первый запуск (окно всегда) и то,
 * чего тихий старт не делает.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(cleanup);

describe("шаг 142: тихо при входе, но не при ярлыке", () => {
  it("вход в Windows — трей; ярлык — окно", () => {
    render(
      <Settings theme="dark" dark onThemeChange={() => undefined} onShowWelcome={() => undefined} version="0.1.0" source="ядро" />,
    );
    expect(
      screen.getByText(
        /вход в Windows: окно не показываю — запуск при входе: тихо в трее\. Подсказка один раз — чтобы вы знали, что программа здесь/,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(/ярлык: окно показываю — вы запустили сами: окно показываю — иначе это выглядит, как будто ничего не произошло/),
    ).toBeTruthy();
  });

  it("первый запуск и обновление показывают окно всегда", () => {
    render(
      <Settings theme="dark" dark onThemeChange={() => undefined} onShowWelcome={() => undefined} version="0.1.0" source="ядро" />,
    );
    expect(
      screen.getByText(/первый запуск: первый запуск: окно показываю всегда — иначе непонятно, что установилось/),
    ).toBeTruthy();
    expect(
      screen.getByText(/после обновления: окно показываю — после обновления показываю окно: нужно сказать, что изменилось/),
    ).toBeTruthy();
  });

  it("подсказка закрывается сама, и «не молчать» названо запретом", () => {
    render(
      <Settings theme="dark" dark onThemeChange={() => undefined} onShowWelcome={() => undefined} version="0.1.0" source="ядро" />,
    );
    expect(
      screen.getByText(/подсказка при тихом старте \(сама закрывается через 5 с\): ZShelper в трее/),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /не прячет окно при обычном запуске ярлыком: человек нажал и ждёт окно; не молчит после обновления: нужно сказать, что изменилось/,
      ),
    ).toBeTruthy();
  });
});
