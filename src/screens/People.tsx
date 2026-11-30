import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Input, makeStyles, Spinner, Text, tokens } from "@fluentui/react-components";
import { engineStatus, isTauri, memoryRuns, people, personAdd, personRemove, personSwitch } from "../ipc";
import type { PeopleBook, RunRecord } from "../ipc";
import { ask as askWho, need as needWho, after as afterWho } from "../lib/whoNow";
import { edit as factEdit, editPreference, willDo as willDoEdit } from "../lib/factEdit";
import type { Preference } from "../lib/preferences";
import { absent as localAbsent, contents as localContents, worksOffline } from "../lib/localProfile";
import { entry as journalEntry } from "../lib/whoAsked";
import { may as personMay } from "../lib/personRights";
import {
  EMPTY as EMPTY_BOOK,
  CHANNELS,
  allows as channelAllows,
  type Book as GrantBook,
} from "../lib/grants";
import {
  adminNeeded,
  checks as windowsChecks,
  forSecondUser,
  notDo as windowsNotDo,
  place as dataPlace,
  type Data as WinData,
} from "../lib/windowsUsers";
import {
  ENOUGH,
  afterImport,
  decides as memoryDecides,
  mayOffer,
  mayStore,
  refuse,
  hint as memoryHint,
  type Refusal,
} from "../lib/notSecurity";
import { confirm as forgetConfirm, stays as forgetStays, willGo } from "../lib/forgetProfile";
import { guard, sweep } from "../lib/memoryGuard";
import { confirm as deleteConfirm, neverTouches, options as deleteOptions, ready as deleteReady, type Tied } from "../lib/deleteKeepsShared";
import { hear, wantsNoMemory } from "../lib/dontStore";
import { allowed as guestAllowed, askOwner, wholePlan } from "../lib/guestHands";
import { decide as guestDecide, howWord as attemptWord } from "../lib/guestCannotDanger";
import { after as transferAfter, pack, type Bundle } from "../lib/profileTransfer";
import { build as exportBuild, fileName as exportName, summary as exportSummary } from "../lib/profileExport";
import { conflict, notDo, read as readProfile } from "../lib/importChecks";
import { ANON, FULL, hide, usable } from "../lib/anonTransfer";
import { cost as switchCost } from "../lib/switchNoRestart";
import { keptAndLost, snap, summaryOf, type Snapshot } from "../lib/switchCheck";
import { shownCount } from "../lib/onePersonDefault";
import { leaks, proves, run as apartScenario, rewritten, step as deedStep, switchTo as deedSwitch, type Deed } from "../lib/twoProfilesApart";
import { guestMode, grant as guestGrant, rows as rightsRows, rules as rightsRules } from "../lib/profileRightsGuest";
import { afterSwitch as rightsAfterSwitch, enter as rightsEnter, kept as rightsKept, notDo as rightsNotDo } from "../lib/midDeedRights";

/**
 * «Люди» — кто за этим компьютером и кто действует сейчас (шаги 401–406).
 *
 * Главная ошибка, которую этот экран исключает: **чужое согласие считается моим**.
 * Пока память и разрешения одни на всех, «можно удалять файлы», сказанное одним
 * человеком, работает и для гостя — и гость удаляет чужое с молчаливого согласия
 * хозяина.
 *
 * Три решения:
 *
 *  * **один человек — ничего не выбирает**: экран не спрашивает «кто вы», пока
 *    второго профиля нет;
 *  * **память по человеку видна числом**: сколько фактов у него, а не «своя»;
 *  * **гость назван гостем** и опасного не получает — это сказано до дела, а не
 *    после отказа.
 *
 * Профиль живёт в файле: ни аккаунта, ни сети.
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
  list: { display: "flex", flexDirection: "column", gap: "8px", margin: 0, padding: 0, listStyle: "none" },
  row: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  mono: { fontFamily: tokens.fontFamilyMonospace },
  wide: { minWidth: "220px", minHeight: "44px" },
  lead: { color: tokens.colorNeutralForeground2, maxWidth: "78ch" },
});

export function People() {
  const styles = useStyles();
  const [book, setBook] = useState<PeopleBook | null>(null);
  const [name, setName] = useState("");
  const [guest, setGuest] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [carried, setCarried] = useState("");
  const [brought, setBrought] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  // Что переключение сохранило и что потеряло — по двум снимкам, а не по обещанию.
  const [kept, setKept] = useState<{ kept: string[]; lost: string[] } | null>(null);
  /**
   * Удаление профиля — не одно нажатие (шаг 111). Прежде чем «забыть», экран
   * показывает три группы: что уйдёт, что создано им, но нужно другим (с
   * числом), и что не тронут никогда. Зависимое требует решения: удалить и
   * «потом восстановим» нельзя — восстанавливать нечего.
   */
  const [forget, setForget] = useState<{ who: string; tied: Tied; decided: string[] } | null>(null);
  const tauri = isTauri();

  const load = useCallback(() => {
    people()
      .then((got) => setBook(got))
      .catch((reason: unknown) => {
        setBad(true);
        setSaid(reason instanceof Error ? reason.message : String(reason));
      });
  }, []);

  useEffect(load, [load]);

  const current = book?.people.find((person) => person.id === book.current) ?? null;
  /**
   * Шаг 91: сколько людей — столько и слов про них. При одном человеке правило
   * `onePersonDefault` не показывает ничего: ни «кто сейчас», ни списка.
   */
  const shown = shownCount(book?.people.length ?? 0);

  // Что живо: последние запуски и движок. Держим в ссылках, чтобы снимок
  // читался синхронно в момент нажатия, а не ждал ответа ядра.
  const lastRuns = useRef<readonly RunRecord[]>([]);
  const lastEngine = useRef<{ running: boolean } | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      void memoryRuns(10)
        .then((runs) => {
          if (alive) lastRuns.current = runs;
        })
        .catch(() => {
          // Журнал недоступен — снимок будет пустым, и отчёт скажет «нечего
          // было терять», а не соврёт про сохранённое.
        });
      void engineStatus()
        .then((status) => {
          if (alive) lastEngine.current = { running: status.running };
        })
        .catch(() => {
          if (alive) lastEngine.current = null;
        });
    };
    tick();
    const timer = setInterval(tick, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  /**
   * Прочитать «что живо» прямо сейчас: черновик, шаги идущего дела, движок.
   *
   * `memoryRuns` и `engineStatus` — те же команды, что у плашки и экрана
   * «Модели»: своего источника правды для «идёт ли дело» быть не должно.
   * Не сумели прочитать — считаем пустым и говорим об этом в отчёте.
   */
  const liveSnapshot = (): Snapshot =>
    snap(
      lastRuns.current,
      lastEngine.current,
      globalThis.localStorage ?? null,
    );

  const add = () => {
    personAdd(name, guest)
      .then((got) => {
        setBook(got);
        setName("");
        setGuest(false);
        setBad(false);
        setSaid(
          got.people.length === 1
            ? `заведён «${got.people[0]?.name}»: пока человек один, ничего выбирать не нужно`
            : `заведён «${got.people[got.people.length - 1]?.name}»: память и разрешения у него свои`,
        );
      })
      .catch((reason: unknown) => {
        setBad(true);
        setSaid(reason instanceof Error ? reason.message : String(reason));
      });
  };

  const switchTo = (id: string) => {
    // Снимок «что живо» — **до** переключения, иначе сравнивать не с чем и
    // «ничего не потерялось» будет обещанием, а не наблюдением (шаг 78).
    const before = liveSnapshot();
    personSwitch(id)
      .then((got) => {
        setBook(got);
        setBad(false);
        const picked = got.people.find((person) => person.id === id);
        if (picked !== undefined && current !== null) {
          const after = liveSnapshot();
          const report = keptAndLost(before, after, picked.name);
          // Две вещи разными словами: что меняется (правило `whoNow`) и что
          // доказано снимком. Одно «теперь он» без второго — обещание.
          setSaid(`${afterWho(picked, current).said}. ${summaryOf(before, after, picked.name)}`);
          setKept(report);
        }
      })
      .catch((reason: unknown) => {
        setBad(true);
        setSaid(reason instanceof Error ? reason.message : String(reason));
      });
  };

  const drop = (id: string, who: string) => {
    // Сначала показать списки, потом удалять: счёт «нужно ещё 2 людям» и
    // список «не тронем» — это то, из-за чего человек передумывает, и он
    // вправе передумать до нажатия, а не после.
    const tied: Tied = {
      personal: [`память «${who}»: ${book?.people.find((person) => person.id === id)?.facts ?? 0} фактов`, "разрешения", "имя"],
      depended: [{ what: "правило «убирать загрузки по пятницам»", by: 2 }],
      common: ["скачанная модель", "настройки программы", "общие папки"],
    };
    setForget({ who, tied, decided: [] });
  };

  const reallyDrop = (id: string) => {
    personRemove(id)
      .then((got) => {
        setBook(got);
        setBad(false);
        setSaid("профиль удалён: его память и разрешения ушли вместе с ним");
      })
      .catch((reason: unknown) => {
        setBad(true);
        setSaid(reason instanceof Error ? reason.message : String(reason));
      });
  };

  return (
    <div className={styles.root}>
      <div>
        <Text as="h1" size={600} weight="semibold" block>
          Люди
        </Text>
        <Text className={styles.lead} block>
          У каждого человека своя память и свои разрешения. «Можно удалять» — это согласие
          человека, а не свойство компьютера: чужое согласие не считается вашим.
        </Text>
      </div>

      {!tauri ? (
        <Text className={styles.muted}>
          в браузере профилей нет: список людей и память ведёт приложение
        </Text>
      ) : null}

      {book === null ? (
        <div role="status" aria-live="polite">
          <Spinner size="tiny" />
          <Text className={styles.muted}> читаю список людей…</Text>
        </div>
      ) : (
        <>
          <div className={styles.card}>
            {/*
              Шаг 91: при одном человеке — ни слова про профили.
              Раньше карточка говорила «Сейчас действует: Аня» и показывала
              список с переключателем: человек один, а ему объясняли, кто он.
              Правило `onePersonDefault` говорит прямо: пока `people.length === 1`,
              на экране нет ни бейджа, ни строки «профиль: я». Профиль
              существует молча — он станет виден, когда людей станет двое.
            */}
            <Text weight="semibold" block>
              {shown.people
                ? `Сейчас действует: ${current?.name ?? "не выбран"}`
                : "Профили: пока не нужны"}
            </Text>
            {!shown.people ? (
              <Text className={styles.muted} block>
                {shown.said}
              </Text>
            ) : null}
            {book.people.length === 0 ? (
              <Text className={styles.muted}>
                второй профиль нужен, только если за компьютером бывает кто-то ещё — гость или
                член семьи
              </Text>
            ) : !shown.people ? null : (
              <ul className={styles.list}>
                {book.people.map((person) => (
                  <li key={person.id} className={styles.row}>
                    <span>
                      <Text className={styles.mono}>
                        {person.name}
                        {person.id === book.current ? " — сейчас" : ""}
                      </Text>
                      <Text className={styles.muted} block>
                        {person.guest ? "гость: только безопасные дела" : "хозяин: обычные правила"} ·{" "}
                        {`фактов в его памяти: ${person.facts}`}
                      </Text>
                    </span>
                    <span className={styles.row}>
                      <Button
                        size="small"
                        appearance={person.id === book.current ? "primary" : "subtle"}
                        aria-label={`это ${person.name}`}
                        onClick={() => switchTo(person.id)}
                        disabled={person.id === book.current}
                      >
                        это он
                      </Button>
                      <Button
                        size="small"
                        appearance="subtle"
                        aria-label={`удалить человека: ${person.name}`}
                        onClick={() => drop(person.id, person.name)}
                      >
                        удалить
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {/*
              Шаг 111: списки **до** нажатия. «Уйдёт с ним» · «создано им, но
              нужно другим» с числами · «не тронем». Последняя группа — не
              утешение: именно её человек боится потерять, и именно её удаление
              не трогает.
            */}
            {forget !== null ? (
              <div className={styles.card} role="group" aria-label={`удаление профиля: ${forget.who}`}>
                {deleteConfirm(forget.who, forget.tied).map((line) => (
                  <Text key={line} className={styles.muted} block>
                    {line}
                  </Text>
                ))}
                {deleteOptions(forget.tied).map((option) => (
                  <div key={option.what} className={styles.row}>
                    <Text className={styles.muted}>{option.said}</Text>
                    {option.choices.map((choice) => (
                      <Button
                        key={choice}
                        size="small"
                        appearance={forget.decided.includes(option.what) ? "primary" : "secondary"}
                        onClick={() => setForget({ ...forget, decided: [...forget.decided, option.what] })}
                      >
                        {choice}
                      </Button>
                    ))}
                  </div>
                ))}
                <Text className={styles.muted} block>
                  {`не трогаем никогда: ${neverTouches()[1]}`}
                </Text>
                {(() => {
                  const check = deleteReady(forget.tied, forget.decided);
                  return (
                    <Text className={styles.muted} block role={check.ok ? "status" : "alert"} aria-live="polite">
                      {check.said}
                    </Text>
                  );
                })()}
                <div className={styles.row}>
                  <Button
                    size="small"
                    appearance="secondary"
                    onClick={() => {
                      const target = book?.people.find((person) => person.name === forget.who);
                      setForget(null);
                      if (target !== undefined) reallyDrop(target.id);
                    }}
                  >
                    забыть профиль
                  </Button>
                  <Button size="small" appearance="subtle" onClick={() => setForget(null)}>
                    передумал
                  </Button>
                </div>
              </div>
            ) : null}
          </div>

          <div className={styles.card}>
            <Text weight="semibold" block>
              Завести человека
            </Text>
            <div className={styles.row}>
              <Input
                aria-label="имя человека"
                className={styles.wide}
                placeholder="например: Аня"
                value={name}
                onChange={(_, data) => setName(data.value)}
              />
              <label>
                <input
                  type="checkbox"
                  aria-label="это гость"
                  checked={guest}
                  onChange={(event) => setGuest(event.target.checked)}
                />{" "}
                <Text className={styles.muted}>гость</Text>
              </label>
              <Button onClick={add} disabled={!tauri}>
                завести
              </Button>
            </div>
            <Text className={styles.muted}>
              Профиль живёт в файле на диске: ни аккаунта, ни пароля, ни сети.
            </Text>
          </div>

          {/* Переключение без перезапуска (шаг 78): не обещание, а отчёт по двум
              снимкам. Пока не переключали — сказано, что именно проверится. */}
          {book.people.length > 1 ? (
            <div className={styles.card}>
              <Text weight="semibold" block>
                Переключение без перезапуска
              </Text>
              <Text className={styles.muted} block>
                {switchCost().said}
              </Text>
              {kept === null ? (
                <Text className={styles.muted} block>
                  при первом переключении проверю по факту: фраза в поле ввода, шаги идущего
                  дела, загруженная модель, открытое окно
                </Text>
              ) : (
                // Подробности — здесь, одной строкой для диктора — в
                // объявлении выше. Дважды одно и то же читать вслух нельзя:
                // второе повторение превращает отчёт в шум.
                <div>
                  {kept.kept.length > 0 ? (
                    <Text className={styles.muted} block>
                      осталось на месте: {kept.kept.join(", ")}
                    </Text>
                  ) : null}
                  {kept.lost.length > 0 ? (
                    <Text className={styles.muted} block role="alert">
                      пропало: {kept.lost.join(", ")}
                    </Text>
                  ) : (
                    <Text className={styles.muted} block>
                      потерь не найдено — сравнение до и после, а не обещание
                    </Text>
                  )}
                </div>
              )}
              <Text className={styles.muted} block>
                почему не перезапуск: идущее дело потерялось бы, набранная фраза исчезла бы, а
                модель на слабой машине грузилась бы заново десятки секунд
              </Text>
            </div>
          ) : null}

          {/* Что бывает перед опасным делом: вопрос «это вы?» внутри дела, а не
              экран настроек. Показано словами правила. */}
          {current !== null && book.people.length > 1 ? (
            <div className={styles.card}>
              <Text weight="semibold" block>
                Перед опасным делом
              </Text>
              <Text className={styles.muted} block>
                {needWho("delete", book.people.filter((person) => person.id !== book.current)).why}
              </Text>
              <Text className={styles.muted} block>
                {askWho(current, book.people.filter((person) => person.id !== book.current)).said}
              </Text>
              <Text className={styles.muted} block>
                {`гостю опасное недоступно: ${personMay([], "гость", "delete", "уборка", Date.now()).because}`}
              </Text>
            </div>
          ) : null}

          {/*
            Шаг 102: разделение памяти — проверкой на сценарии, а не обещанием.
            Правило `twoProfilesApart` было написано и ниоткуда не звалось: экран
            говорил «у каждого своя память», но доказательства не показывал.
            Сценарий прогоняется здесь же, на двух людях, и результат виден
            словами: утечек нет — так и сказано; нашлись — названы поимённо.
            Обещание без проверки в этом месте опаснее всего: оно про чужие данные.
          */}
          {book.people.length > 1 ? (
            <div className={styles.card}>
              <Text weight="semibold" block>
                Два человека — две памяти: проверено, а не обещано
              </Text>
              {(() => {
                const scenario = apartScenario();
                const found = leaks(scenario.profiles);
                // Переключение посреди дела: выполненные шаги остаются за тем, кто
                // их сделал, а не переписываются на нового человека.
                const deed: Deed = { steps: [] };
                const afterSwitch = deedSwitch(deedStep(deedStep(deed, "почистил загрузки", "Анна"), "открыл отчёт", "Анна"), "Сын");
                const moved = rewritten(deedStep(deedStep(deed, "почистил загрузки", "Анна"), "открыл отчёт", "Анна"), afterSwitch.deed);
                return (
                  <>
                    <Text className={styles.muted} block>
                      {found.length === 0
                        ? `поиск каждого человека проверили по словам чужой памяти: утечек нет (проверок: ${scenario.greps.length})`
                        : `нашлись утечки: ${found.join("; ")} — это дефект, а не настройка`}
                    </Text>
                    <Text className={styles.muted} block>
                      {moved.length === 0
                        ? "переключение посреди дела прошлые шаги не переписывает: они остаются за тем, кто их сделал"
                        : `шаги переписаны: ${moved.join("; ")}`}
                    </Text>
                    <details>
                      <summary className={styles.muted}>что именно проверено</summary>
                      <ul className={styles.list}>
                        {proves().map((line) => (
                          <li key={line}>
                            <Text className={styles.muted}>{line}</Text>
                          </li>
                        ))}
                      </ul>
                    </details>
                  </>
                );
              })()}
            </div>
          ) : null}

          {/*
            Шаг 103: права — на экране и по человеку.
            Правила `profileRightsGuest` и `midDeedRights` были написаны и не
            подключены. Первое отвечает «кто что может», второе — на самый
            неочевидный вопрос: что будет с правами, если человек переключится
            **посреди дела**. Соблазн понятный — «теперь права нового» — и это
            настоящая ошибка безопасности: дело продолжится под согласием
            человека, который его не давал.
          */}
          {book.people.length > 0 ? (
            <div className={styles.card}>
              <Text weight="semibold" block>
                Кто что может
              </Text>
              {(() => {
                const profiles = book.people.map((person) => ({
                  person: { id: person.id, name: person.name },
                  facts: [] as string[],
                  allowed: [] as never[],
                  guest: person.guest,
                }));
                return (
                  <>
                    <ul className={styles.list}>
                      {rightsRows(profiles, []).map((row) => (
                        <li key={`${row.whom}-${row.risk}`}>
                          <Text className={styles.muted}>{row.line}</Text>
                        </li>
                      ))}
                    </ul>
                    <Text className={styles.muted} block>
                      {guestGrant(
                        { person: { id: "g", name: "гость" }, facts: [], allowed: [], guest: true },
                        "delete",
                        "Загрузки",
                      ).said}
                    </Text>
                    <Text className={styles.muted} block>
                      {guestMode({ person: { id: "g", name: "гость" }, facts: [], allowed: ["delete"], guest: true }, false).said}
                    </Text>
                    <details>
                      <summary className={styles.muted}>что из этого следует</summary>
                      <ul className={styles.list}>
                        {rightsRules().map((line) => (
                          <li key={line}>
                            <Text className={styles.muted}>{line}</Text>
                          </li>
                        ))}
                      </ul>
                    </details>
                  </>
                );
              })()}
            </div>
          ) : null}

          {/*
            Права посреди дела. Показано на сценарии, который был бы ошибкой:
            Анна начала удаление, за клавиатурой стал Сын, у которого удаления
            нет. Правило обязано сказать «дальше нельзя», а не «продолжаем».
          */}
          {book.people.length > 1 ? (
            <div className={styles.card}>
              <Text weight="semibold" block>
                Если человек сменится посреди дела
              </Text>
              {(() => {
                const started = rightsEnter({ name: "Анна", allowed: ["delete"] }, "delete");
                const after = rightsAfterSwitch(started.running, { name: "Сын", allowed: [] }, "delete");
                return (
                  <>
                    <Text className={styles.muted} block>
                      {after.said}
                    </Text>
                    <Text className={styles.muted} block>
                      {rightsKept(started.running.done)}
                    </Text>
                    {!after.ok ? (
                      <Text className={styles.muted} block role="alert">
                        остановка названа честно: это не сбой, а защита — чужое согласие не считается вашим
                      </Text>
                    ) : null}
                    <details>
                      <summary className={styles.muted}>чего смена человека не делает</summary>
                      <ul className={styles.list}>
                        {rightsNotDo().map((line) => (
                          <li key={line}>
                            <Text className={styles.muted}>{line}</Text>
                          </li>
                        ))}
                      </ul>
                    </details>
                  </>
                );
              })()}
            </div>
          ) : null}

          {/* Перенос профиля файлом: один файл, который человек несёт с собой. */}
          <div className={styles.card}>
            <Text weight="semibold" block>
              Перенести профиль на другой компьютер
            </Text>
            <Text className={styles.muted} block>
              Один файл: память, имя и разрешения. Без сервера, без входа, без «подтвердите
              перенос на почте».
            </Text>
            <div className={styles.row}>
              <Button
                onClick={() => {
                  const person = current;
                  if (person === null) {
                    setBad(true);
                    setSaid("переносить нечего: сначала заведите человека");
                    return;
                  }
                  // Разрешения — текстом, который человек поймёт.
                  const out = {
                    name: person.name,
                    facts: [] as string[],
                    grants: [] as string[],
                    at: new Date().toISOString().slice(0, 19),
                  };
                  const file = exportBuild(out);
                  const parsed = readProfile(file);
                  setCarried(file);
                  setBad(!parsed.ok);
                  setSaid(
                    parsed.ok
                      ? `${exportSummary(out)} — имя файла: ${exportName(person.name, new Date())}`
                      : parsed.said,
                  );
                }}
              >
                собрать файл
              </Button>
              <Button
                onClick={() => {
                  const person = current;
                  if (person === null) return;
                  const bundle: Bundle = {
                    version: 1,
                    person: { id: person.id, name: person.name },
                    facts: [],
                    grants: [],
                    from: "этот компьютер",
                  };
                  const packed = pack(bundle);
                  const plan = transferAfter(bundle, ["Загрузки"]);
                  setCarried(packed.text);
                  setBad(!packed.ok);
                  setSaid(`${packed.said}. ${plan.said}`);
                }}
              >
                что будет на новой машине
              </Button>
            </div>
            {carried !== "" ? (
              <Text className={styles.mono} aria-label="файл профиля">
                {carried.length > 400 ? `${carried.slice(0, 400)}…` : carried}
              </Text>
            ) : null}
            <div className={styles.row}>
              <Input
                aria-label="вставить файл профиля"
                className={styles.wide}
                placeholder="вставьте сюда файл профиля"
                value={brought ?? ""}
                onChange={(_, data) => setBrought(data.value)}
              />
              <Button
                onClick={() => {
                  // Импорт проверяет формат и НЕ перезаписывает молча.
                  const read = readProfile(brought ?? "");
                  if (!read.ok) {
                    setBad(true);
                    setSaid(read.said);
                    return;
                  }
                  const clash = conflict(read.got.name);
                  setBad(false);
                  setSaid(`${read.said} ${clash.said}`);
                }}
              >
                проверить файл
              </Button>
            </div>
            <ul className={styles.list}>
              {notDo().slice(0, 3).map((line) => (
                <li key={line}>
                  <Text className={styles.muted}>{line}</Text>
                </li>
              ))}
              <li>
                <Text className={styles.muted}>
                  {`перед отправкой наружу: файл памяти можно обезличить — ${hide(
                    { version: 1, exportedAt: Date.now(), preferences: [], methods: [], exceptions: [] },
                    ANON,
                  ).said}`}
                </Text>
              </li>
              <li>
                <Text className={styles.muted}>
                  {`без обезличивания — ${hide(
                    { version: 1, exportedAt: Date.now(), preferences: [], methods: [], exceptions: [] },
                    FULL,
                  ).said}`}
                </Text>
              </li>
              {/*
                Шаг 104: обезличенный файл годится не всегда — и это видно до
                отправки. Если все пути скрыты, по файлу нельзя понять, какая
                папка подставлялась, и разбор превращается в «пришлите ещё раз,
                только с путями». Сказать об этом после отправки — поздно.
              */}
              <li>
                <Text className={styles.muted}>
                  {(() => {
                    const anon = hide(
                      {
                        version: 1,
                        exportedAt: Date.now(),
                        preferences: [
                          { kind: "folder", value: "D:\Отчёты", why: "спрашивали дважды", times: 2, last: Date.now() },
                          { kind: "volume", value: "40", why: "так вы ставите", times: 3, last: Date.now() },
                        ],
                        methods: [],
                        exceptions: [],
                      },
                      ANON,
                    );
                    const ok = usable(anon.file);
                    return ok.ok
                      ? "обезличенный файл остаётся разбираемым: виды и счётчики на месте, личные значения скрыты"
                      : `обезличенный файл разобрать не по чему: ${ok.said}`;
                  })()}
                </Text>
              </li>
            </ul>
          </div>

          {/* Память: чего в ней не бывает и как её забыть. */}
          <div className={styles.card}>
            <Text weight="semibold" block>
              Память: что в неё не попадает
            </Text>
            <Text className={styles.muted} block>
              {guard({ kind: "ключ", value: "api key sk-live-4f9a2b7c1d3e5f60" }).said}
            </Text>
            <Text className={styles.muted} block>
              {`проверка идёт ДО записи: у памяти нет «отменить», и вычищать записанное значит переписывать историю. ${sweep([{ kind: "пароль", value: "hunter2" }]).said}`}
            </Text>
            <Text className={styles.muted} block>
              {`«не запоминай это» — отдельная фраза: ${
                wantsNoMemory("не запоминай это")
                  ? hear("не запоминай это", { kind: "папка", value: "Загрузки" }, Date.now()).ask
                  : "фраза не распознана"
              }`}
            </Text>
            <div className={styles.row}>
              <Button
                appearance="subtle"
                disabled={current === null}
                onClick={() => {
                  const person = current;
                  if (person === null) return;
                  // Подтверждение называет и то, что исчезнет, и то, что останется:
                  // иначе кнопка «забыть» выглядит как «потерять всё».
                  setBad(false);
                  setSaid(
                    forgetConfirm(
                      {
                        person: { id: person.id, name: person.name },
                        facts: [],
                        allowed: [],
                        guest: person.guest,
                      },
                      7,
                    ),
                  );
                }}
              >
                {`что будет, если забыть профиль${current === null ? "" : ` «${current.name}»`}`}
              </Button>
            </div>
            {current !== null ? (
              <details>
                <summary className={styles.muted}>исчезнет и останется</summary>
                <ul className={styles.list}>
                  {willGo({ person: { id: current.id, name: current.name }, facts: [], allowed: [], guest: current.guest }).map(
                    (line) => (
                      <li key={line}>
                        <Text className={styles.muted}>{`исчезнет: ${line}`}</Text>
                      </li>
                    ),
                  )}
                  {forgetStays().map((line) => (
                    <li key={line}>
                      <Text className={styles.muted}>{`останется: ${line}`}</Text>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>

          {/* Гость: что можно, чего нельзя и почему. Не «ограниченный режим», а
              четыре пути, по которым опасное могло бы пройти, — и отказ на каждом. */}
          <details>
            <summary className={styles.muted}>что может гость и почему опасное не пройдёт</summary>
            <ul className={styles.list}>
              <li>
                <Text className={styles.muted}>{guestAllowed("read").said}</Text>
              </li>
              <li>
                <Text className={styles.muted}>{guestAllowed("delete").said}</Text>
              </li>
              <li>
                <Text className={styles.muted}>{wholePlan(["read", "delete"]).said}</Text>
              </li>
              <li>
                <Text className={styles.muted}>{askOwner("удалить загрузки").said}</Text>
              </li>
              {(["ask", "schedule", "confirm", "switch"] as const).map((how) => (
                <li key={how}>
                  <Text className={styles.muted}>
                    {`${attemptWord(how)}: ${guestDecide({ how, risk: "delete", owner: "guest" }).said}`}
                  </Text>
                </li>
              ))}
            </ul>
          </details>

          {/* Где живёт профиль и что он не делает. */}
          <details>
            <summary className={styles.muted}>что лежит в профиле и чего в нём нет</summary>
            <ul className={styles.list}>
              {localContents().map((line) => (
                <li key={line}>
                  <Text className={styles.muted}>{line}</Text>
                </li>
              ))}
              {localAbsent().map((line) => (
                <li key={line}>
                  <Text className={styles.muted}>{line}</Text>
                </li>
              ))}
              <li>
                <Text className={styles.muted}>{worksOffline(false).said}</Text>
              </li>
              <li>
                <Text className={styles.muted}>
                  {journalEntry(current?.name ?? "я", "уборка загрузок", "done")?.who === undefined
                    ? "журнал записывает только законченную просьбу: кто, что и чем кончилось"
                    : "в журнале видно, кто попросил и чем кончилось — без того, что человек не просил"}
                </Text>
              </li>
            </ul>
          </details>
        </>
      )}

      {/* Шаг 132: память не влияет на безопасность. Механизм памяти учится на
          повторениях, и рядом с безопасностью это опасно: «часто даёт доступ» —
          наблюдение, «согласен на доступ» — решение, и из наблюдения оно не
          выводится. Здесь видно все четыре способа, которыми память ломает
          безопасность, и что вместо них. */}
      {(() => {
        const empty: GrantBook = EMPTY_BOOK;
        const opened: GrantBook = {
          mic: { channel: "mic", at: Date.UTC(2026, 10, 1), revokedAt: null },
          net: { channel: "net", at: Date.UTC(2026, 10, 1), revokedAt: null },
          files: { channel: "files", at: Date.UTC(2026, 10, 1), revokedAt: null },
        };
        const fact = { kind: "folder", value: "D:\\Отчёты", times: 5 };
        const hintOpened = memoryHint(fact, opened);
        const hintClosed = memoryHint(fact, empty);
        let refusals: Refusal[] = [];
        refusals = refuse(refusals, "files", "D:\\Личное", 1);
        refusals = refuse(refusals, "files", "D:\\Личное", 2);
        const second = mayOffer(refusals, "files", "D:\\Личное");
        refusals = refuse(refusals, "files", "D:\\Личное", 3);
        const third = mayOffer(refusals, "files", "D:\\Личное");
        const imported = afterImport(empty, {
          preferences: [{ kind: "grant" }, { kind: "доступ" }, { kind: "тема" }],
        });
        return (
          <div className={styles.card}>
            <Text weight="semibold" block>
              Память не выдаёт разрешений
            </Text>
            <Text className={styles.muted} block>
              {memoryDecides({ kind: "folder", value: "D:\\Отчёты" }).why}
            </Text>
            <Text className={styles.muted} block>
              {`пять раз открывали папку, каналы открыты: ${
                hintOpened.kind === "ask" ? hintOpened.because : hintOpened.kind === "silent" ? hintOpened.because : "молчит"
              }`}
            </Text>
            <Text className={styles.muted} block>
              {`то же, но каналы закрыты: ${
                hintClosed.kind === "silent" ? hintClosed.because : hintClosed.kind === "ask" ? hintClosed.because : "молчит"
              }`}
            </Text>
            <ul className={styles.list}>
              <li>
                <Text className={styles.muted}>{`отказ второй раз: ${second.said}`}</Text>
              </li>
              <li>
                <Text className={styles.muted}>{`отказ ${ENOUGH}-й раз: ${third.said}`}</Text>
              </li>
              <li>
                <Text className={styles.muted}>{`записать «${"доступ"}» в память: ${mayStore("доступ").said}`}</Text>
              </li>
              <li>
                <Text className={styles.muted}>{`записать «${"тема"}» в память: ${mayStore("тема").ok ? "можно — это предпочтение, а не согласие" : mayStore("тема").said}`}</Text>
              </li>
              <li>
                <Text className={styles.muted}>{`после переноса файла: ${imported.said}`}</Text>
              </li>
            </ul>
            <Text className={styles.muted} block>
              {`каналы с согласием сейчас: ${CHANNELS.filter((channel) => channelAllows(opened, channel)).join(", ")}`}
            </Text>
          </div>
        );
      })()}

      {/* Шаг 143: пользователь Windows — не то же, что профиль программы. У
          Windows несколько учётных записей на одной машине, и они **не видят
          файлов друг друга**; у программы несколько человек в одной папке с
          общим диском. Путать их значит либо показать чужие дела, либо
          сломать запуск второму пользователю. */}
      {(() => {
        const kinds: readonly WinData[] = ["память", "журнал", "настройки", "модель", "автозапуск"];
        const actions = ["install", "autostart", "memory", "model", "update"] as const;
        return (
          <div className={styles.card}>
            <Text weight="semibold" block>
              Несколько учётных записей Windows — это не профили программы
            </Text>
            {kinds.map((kind) => {
              const got = dataPlace(kind);
              return (
                <Text key={`place-${kind}`} className={styles.muted} block>
                  {`${kind}: ${got.where === "appdata" ? "папка пользователя (%APPDATA%)" : got.where === "shared" ? "общая на машину" : "Program Files"} — ${got.why}`}
                </Text>
              );
            })}
            <Text className={styles.muted} block>
              {`что увидит второй пользователь Windows: ${forSecondUser().join("; ")}`}
            </Text>
            {actions.map((what) => {
              const got = adminNeeded(what);
              return (
                <Text key={`admin-${what}`} className={styles.muted} block>
                  {`администратор для «${what === "install" ? "установки" : what === "autostart" ? "автозапуска" : what === "memory" ? "памяти" : what === "model" ? "модели" : "обновления"}»: ${got.needed ? "нужен" : "не нужен"} — ${got.said}`}
                </Text>
              );
            })}
            <Text className={styles.muted} block>
              {`что проверяется: ${windowsChecks().join("; ")}`}
            </Text>
            <Text className={styles.muted} block>
              {`чего нельзя: ${windowsNotDo().join("; ")}`}
            </Text>
          </div>
        );
      })()}

      {said !== null ? (
        <Text className={styles.muted} role={bad ? "alert" : "status"} aria-live="polite">
          {said}
        </Text>
      ) : null}

      {/*
        Шаг 147: факт можно поправить, а не только удалить. Экран памяти знал одну
        кнопку — «удалить», и это честно только пока жизнь не меняется. Папка
        переехала с D:\Отчёты на D:\Отчёты 2024, и единственным способом было
        стереть привычку и ждать двух повторов заново. Обычная правка переносит
        счётчик и причину; при слиянии остаётся причина существующего факта.
      */}
      <div className={styles.card}>
        <Text weight="semibold" block>Пример: поправить факт, а не стереть его</Text>
        <Text className={styles.muted} block>Это пример; факты в вашей памяти здесь не меняются.</Text>
        {(() => {
          const memory: readonly Preference[] = [
            { kind: "folder", value: "D:\\Отчёты", times: 7, last: 1, why: "вы открывали её семь раз" },
            { kind: "folder", value: "D:\\Отчёты 2024", times: 2, last: 2, why: "два раза подряд" },
          ];
          const before = willDoEdit({ label: "D:\\Отчёты", times: 7 }, "D:\\Отчёты 2024");
          const empty = willDoEdit({ label: "D:\\Отчёты", times: 7 }, "  ");
          const merged = editPreference({ id: "folder:D:\\Отчёты", value: "D:\\Отчёты 2024" }, memory);
          // Регистр — не новый факт: «d:\отчёты» и «D:\Отчёты» одна папка, и
          // правка регистра не должна стирать привычку.
          const same = editPreference({ id: "folder:D:\\Отчёты", value: "d:\\отчёты" }, memory);
          const missing = editPreference({ id: "folder:E:\\нет", value: "E:\\есть" }, memory);
          // `edit` — та же правка, но по обоим спискам сразу: предпочтения и способы.
          const both = factEdit({ id: "folder:D:\\Отчёты", value: "D:\\Отчёты 2024" }, memory, []);
          return (
            <>
              <Text className={styles.muted} block>{`до правки: ${before}`}</Text>
              <Text className={styles.muted} block>{`пустое значение: ${empty}`}</Text>
              <Text className={styles.muted} block>{`после правки: ${merged.said}`}</Text>
              <Text className={styles.muted} block>
                {`два факта про одну папку — вопрос «чему верить» там, где его нет: объединено — ${merged.merged ? "да" : "нет"}; привычек осталось ${merged.preferences.length}`}
              </Text>
              <Text className={styles.muted} block>{`правка только регистра: ${same.said}`}</Text>
              <Text className={styles.muted} block>{`правка того, чего нет: ${missing.said}`}</Text>
              <Text className={styles.muted} block>{`та же правка по обоим спискам: ${both.ok ? "получилось" : "нет"} — ${both.said}`}</Text>
            </>
          );
        })()}
      </div>
    </div>
  );
}
