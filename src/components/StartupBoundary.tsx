import { Component, type ErrorInfo, type ReactNode } from "react";

/** Render failures must not leave an empty root. Does not catch module-load or GPU errors. */
export class StartupBoundary extends Component<{ children: ReactNode }, { failed: boolean; detail: string | null; showDetail: boolean }> {
  state: { failed: boolean; detail: string | null; showDetail: boolean } = { failed: false, detail: null, showDetail: false };

  static getDerivedStateFromError(error: unknown) {
    const detail = error instanceof Error ? (error.stack || error.message) : "Неизвестная ошибка интерфейса";
    return { failed: true, detail };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error details may contain user data. Do not send or persist them automatically.
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="startup-fallback" role="alert">
        <h1>Не удалось открыть интерфейс ZShelper</h1>
        <p>Приложение столкнулось с ошибкой при отображении. Результат уже начатых действий здесь не виден.</p>
        <p>Попробуйте перезагрузить окно. Если ошибка повторится, сообщите, какая версия Windows и какой файл приложения использовался.</p>
        <button type="button" onClick={() => globalThis.location.reload()}>Перезагрузить окно</button>
        <p>Технические подробности могут содержать личные данные. Они не отправляются и не сохраняются автоматически.</p>
        <button type="button" onClick={() => this.setState({ showDetail: !this.state.showDetail })}>
          {this.state.showDetail ? "Скрыть подробности" : "Показать технические подробности"}
        </button>
        {this.state.showDetail ? <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{this.state.detail}</pre> : null}
      </main>
    );
  }
}
