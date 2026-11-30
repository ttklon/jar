// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Build } from "./Build";

/**
 * Шаг 137: политика не расширяется молча — и это видно.
 *
 * Проверка уже стояла в CI (`tools/policy_drift.py`), но человек её не видел:
 * он видел экран «Сборка и проверки» и слово «безопасно» без доказательства.
 *
 * Данные приезжают из настоящего `src-tauri/src/policy.rs` через
 * `data/policyDrift.json` (генератор `tools/policy_screen.py`, сторож в
 * `check_all`), поэтому экран показывает **ту же таблицу**, что читает
 * проверка, а не похожую.
 *
 * Главное здесь — прогон подмены: одна ветка с `Deny` на `Confirm` — и система,
 * которая «не подписывает за человека», начинает подписывать. Проверка обязана
 * это поймать, иначе она декоративная.
 */

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

afterEach(cleanup);

describe("шаг 137: политика из policy.rs на экране", () => {
  it("шесть рисков сверены, источник назван", () => {
    render(<Build />);
    expect(
      screen.getByText(
        /источник: src-tauri\/src\/policy.rs — рисков 6; политика не расширилась: 6 рисков сверены с policy.rs/,
      ),
    ).toBeTruthy();
    // Каждая строка называет и обе стороны, и что это значит человеком.
    expect(
      screen.getByText(/read: было «allow», сейчас «allow» — прочитать можно сразу, спроса нет/),
    ).toBeTruthy();
    expect(
      screen.getByText(/identity: было «deny», сейчас «deny» — учётные данные и подпись — только человек, система не может/),
    ).toBeTruthy();
  });

  it("подмена identity на «confirm» ловится, а не проходит молча", () => {
    render(<Build />);
    expect(
      screen.getByText(
        /если бы identity стал «confirm»: identity: было «deny», стало «confirm» — система могла только отказать, а теперь может спросить и выполнить/,
      ),
    ).toBeTruthy();
    // Нынешняя таблица при этом чиста — иначе проверку не отличить от «всегда красной».
    expect(screen.getByText(/проверка нынешней таблицы: политика не расширилась/)).toBeTruthy();
  });

  it("объявленная граница названа целиком, а сужение не падает", () => {
    render(<Build />);
    expect(
      screen.getByText(
        /объявленная граница на экране: 6 рисков — read allow, write-local confirm, external confirm, destructive confirm, identity deny, money deny/,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(/сужение не падает никогда: закрывать дыры должно быть легко, иначе их не закроют/),
    ).toBeTruthy();
  });
});
