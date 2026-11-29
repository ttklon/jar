import { makeStyles, Text, tokens } from "@fluentui/react-components";
import { check as keyboardCheck, escape, steps } from "../lib/keyboardOnly";
import { aria, check as alertCheck, queue } from "../lib/alertA11y";
import { afterFullscreen, decide, notDo as fullNotDo } from "../lib/fullscreenGames";
import { sameEverywhere } from "../lib/barge";
import { LIMIT_MS, worst } from "../lib/bargeMeasure";
import { fits, viewportAt, whyNot, type Visible } from "../lib/zoom";

/**
 * «Доступность» (шаги 193, 198).
 *
 * Два дефекта, которые снаружи не видны, а человеку делают программу
 * непригодной:
 *
 *  * **главный сценарий требует мыши** — человек, который печатает, теряет руки
 *    с клавиатуры на полпути;
 *  * **ошибка видна, но не объявлена** — для человека с экранным диктором её
 *    просто нет: он слышит «всё хорошо», а на экране красное.
 *
 * Поэтому здесь не обещание, а **проверка**: список шагов сценария с клавишами и
 * проверка объявлений у ошибок — с числами, а не «доступно».
 */

const useStyles = makeStyles({
  root: { display: "flex", flexDirection: "column", gap: "16px" },
  card: {
    display: "flex",
    flexDirection: "column",
    gap: "10px",
    padding: "16px 18px",
    borderRadius: tokens.borderRadiusLarge,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  list: { display: "flex", flexDirection: "column", gap: "6px", margin: 0, padding: 0, listStyle: "none" },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  lead: { color: tokens.colorNeutralForeground2, maxWidth: "78ch" },
});

/** Ошибки, на которых проверяем объявления: три разных вида. */
const NOTICES = [
  { level: "ошибка" as const, text: "не удалось удалить файл: он открыт в другой программе", todo: "закройте программу" },
  { level: "ошибка" as const, text: "нет прав на запись в папку программы", todo: "запустите от администратора" },
  { level: "предупреждение" as const, text: "микрофон занят другой программой" },
];

export function Accessibility() {
  const styles = useStyles();
  const wrong = keyboardCheck();
  const problems = NOTICES.flatMap((notice) => alertCheck(notice));
  const first = queue(NOTICES);

  return (
    <div className={styles.root}>
      <div>
        <Text as="h1" size={600} weight="semibold" block>
          Доступность
        </Text>
        <Text className={styles.lead} block>
          Главный сценарий проходит без мыши, а ошибки слышны экранному диктору. Здесь —
          проверка, а не обещание.
        </Text>
      </div>

      <div className={styles.card}>
        <Text weight="semibold" block>
          Игры и полноэкранные приложения
        </Text>
        <ul className={styles.list}>
          <li>
            <Text className={styles.muted}>
              {`опасное дело само: ${decide({ fullscreen: true, byPerson: false, dangerous: true }).said}`}
            </Text>
          </li>
          <li>
            <Text className={styles.muted}>
              {`вы нажали сами: ${decide({ fullscreen: true, byPerson: true, dangerous: false }).said}`}
            </Text>
          </li>
          <li>
            <Text className={styles.muted}>
              {`после игры: ${afterFullscreen(2)}`}
            </Text>
          </li>
          {fullNotDo().map((line) => (
            <li key={line}>
              <Text className={styles.muted}>{`не делаем: ${line}`}</Text>
            </li>
          ))}
        </ul>
      </div>

      <div className={styles.card}>
        <Text weight="semibold" block>
          {wrong.length === 0
            ? `Главный сценарий без мыши: ${steps().length} шагов, все с клавишами`
            : `В сценарии ${wrong.length} мест без клавиш`}
        </Text>
        <ul className={styles.list}>
          {steps().map((step, index) => (
            <li key={step.key}>
              <Text className={styles.mono}>{`${index + 1}. ${step.key}`}</Text>
              <Text className={styles.muted} block>
                {`${step.where} — диктор: «${step.heard}»`}
              </Text>
            </li>
          ))}
        </ul>
        {wrong.length > 0 ? (
          <Text className={styles.muted} role="alert">
            {wrong.join("; ")}
          </Text>
        ) : null}
        {/* Esc — не «закрыть окно», а «шаг назад»: человек, который ушёл не туда,
            не должен терять начатое. */}
        <Text className={styles.muted} block>
          {`Esc: ${escape(steps().length - 1).said}`}
        </Text>
      </div>

      {/* Перебивание числом (шаг 80): обещание «замолкаю быстро» проверяемо
          только замером. Пока замеров не было — сказано, что и где мерится. */}
      <div className={styles.card}>
        <Text weight="semibold" block>
          Перебивание: не дольше {LIMIT_MS} мс
        </Text>
        <ul className={styles.list}>
          {sameEverywhere().map((place) => (
            <li key={place}>
              <Text className={styles.muted}>{place}</Text>
            </li>
          ))}
        </ul>
        {worst() === null ? (
          <Text className={styles.muted} block>
            ещё не мерили: перебейте приложение голосом — здесь появится число, а не «работает»
          </Text>
        ) : (
          <Text className={styles.muted} block role="status" aria-live="polite">
            {`худшее перебивание: ${worst()?.line ?? ""}`}
          </Text>
        )}
        <Text className={styles.muted} block>
          {`среднее не показываем: оно скрывает одно медленное за девятью быстрыми, а человек запоминает медленное`}
        </Text>
      </div>

      <div className={styles.card}>
        <Text weight="semibold" block>
          {problems.length === 0
            ? "Ошибки объявляются экранному диктору: роль, срочность и текст"
            : `У ${problems.length} уведомлений нет объявления`}
        </Text>
        <ul className={styles.list}>
          {NOTICES.map((notice) => {
            const said = aria(notice);
            return (
              <li key={notice.text}>
                <Text className={styles.mono}>{`role="${said.role}" aria-live="${said.live}"`}</Text>
                <Text className={styles.muted} block>
                  {`${notice.text} → «${said.label}»`}
                </Text>
              </li>
            );
          })}
        </ul>
        {/* Очередь: диктор не должен слышать три ошибки разом — это шум. */}
        <Text className={styles.muted} block>
          {`при трёх ошибках подряд диктор скажет сначала: «${first.first ?? ""}», а ещё ${first.rest} — после`}
        </Text>
        {problems.length > 0 ? (
          <Text className={styles.muted} role="alert">
            {problems.join("; ")}
          </Text>
        ) : null}
      </div>

      {/*
        Шаг 136: масштаб 200%. При нём на экране 1280 px остаётся 640 — это уже
        узкий телефон, и боковая лента не помещается рядом с содержимым. Дефект
        проявляется не как «некрасиво», а как **недоступно**: пункт уехал за
        край, и до него не добраться ни мышью, ни Tab. Проверяется решение на
        числах — какие прямоугольники считаются попавшими в окно.
      */}
      {(() => {
        const normal = viewportAt(1, 1280, 800);
        const doubled = viewportAt(2, 1280, 800);
        const box = (left: number, top: number, width: number, height: number) => ({
          left,
          top,
          right: left + width,
          bottom: top + height,
          width,
          height,
        });
        const item = (left: number, top: number, width: number, height: number, over: Partial<Visible> = {}): Visible => ({
          box: box(left, top, width, height),
          hidden: false,
          clipped: false,
          ...over,
        });
        const cases: readonly { what: string; got: Visible }[] = [
          { what: "пункт меню 200×32 в левом верхнем углу", got: item(0, 0, 200, 32) },
          { what: "содержимое 900 px шириной на экране 1280", got: item(300, 40, 900, 600) },
          // Настоящее переполнение при 200%: лента 240 + содержимое 900 при
          // масштабе 2 занимают 1140 «физических» точек — правый край уезжает.
          { what: "лента 240 + содержимое 900 при 200%", got: item(240, 40, 900, 600) },
          { what: "пункт, спрятанный display: none", got: item(0, 0, 200, 32, { hidden: true }) },
          { what: "подпись, обрезанная по высоте", got: item(0, 0, 200, 32, { clipped: true }) },
          { what: "кнопка за правым краем", got: item(1400, 0, 200, 32) },
        ];
        return (
          <div className={styles.card}>
            <Text weight="semibold" block>
              Масштаб 200%: ничего не уезжает и не прячется
            </Text>
            <Text className={styles.muted} block>
              {`окно 1280×800: при обычном масштабе ${normal.width}×${normal.height}, при 200% — ${doubled.width}×${doubled.height} точек вёрстки`}
            </Text>
            <ul className={styles.list}>
              {cases.map((one, index) => {
                // Третья строка — та же ширина, но при 200%: именно её и проверяет шаг.
                const viewport = index === 2 ? doubled : normal;
                const ok = fits(one.got, viewport);
                return (
                  <li key={`${one.what}`}>
                    <Text className={styles.muted}>
                      {ok
                        ? `помещается: ${one.what}`
                        : `не помещается: ${one.what} — ${whyNot(one.got, viewport) ?? "без причины"}`}
                    </Text>
                  </li>
                );
              })}
            </ul>
            <Text className={styles.muted} block>
              проверка по пересечению, а не по «целиком внутри»: пункт, уехавший за край, формально в DOM есть, и тест «элемент существует» его пропустит
            </Text>
          </div>
        );
      })()}
    </div>
  );
}
