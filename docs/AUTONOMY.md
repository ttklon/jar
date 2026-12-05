# Что приложение делает само, без спроса

Сгенерировано `tools/autonomy.py`. Не править руками.

Правило шага 20: автономность не должна быть незаметной. Здесь либо пусто,
либо названо — но никогда не «кое-что по мелочи». Незаметное действие
опаснее названного: названное человек может запретить.

## Итог

* действий **по нажатию**: 4 — их человек вызывает сам;
* действий **само**: 0 — ни одного.

## Эффекты при открытии экрана

Места, где код выполняется сам при появлении экрана. Сами по себе они не
опасны: чтение статуса нужно, иначе экран пустой. Опасным было бы **писать**
или **ходить в сеть** из такого эффекта — и вот этого здесь быть не должно.

* `src/app.tsx:304` — useEffect(() => {
* `src/app.tsx:319` — useEffect(() => {
* `src/app.tsx:339` — useEffect(() => {
* `src/app.tsx:355` — useEffect(() => {
* `src/app.tsx:381` — useEffect(() => {
* `src/app.tsx:478` — useEffect(() => {
* `src/app.tsx:498` — useEffect(() => {
* `src/app.tsx:519` — useEffect(() => {
* `src/app.tsx:545` — useEffect(() => {
* `src/app.tsx:552` — useEffect(() => {
* `src/app.tsx:559` — useEffect(() => {
* `src/screens/Apps.tsx:25` — useEffect(() => {
* `src/screens/Ask.tsx:168` — useEffect(() => {
* `src/screens/DataPlaces.tsx:53` — useEffect(() => {
* `src/screens/DataPlaces.tsx:67` — useEffect(() => {
* `src/screens/Flows.tsx:27` — useEffect(() => {
* `src/screens/Hands.tsx:38` — useEffect(() => {
* `src/screens/Hands.tsx:52` — useEffect(() => {
* `src/screens/Journal.tsx:230` — useEffect(() => {
* `src/screens/Journal.tsx:434` — useEffect(() => {
* `src/screens/Models.tsx:221` — useEffect(load, [load]);
* `src/screens/People.tsx:55` — useEffect(() => {
* `src/screens/Schedule.tsx:242` — useEffect(() => {
* `src/screens/Settings.tsx:91` — useEffect(() => {
* `src/screens/StateRoute.tsx:37` — useEffect(() => {
* `src/screens/StateRoute.tsx:78` — useEffect(() => {
* `src/screens/Undo.tsx:72` — useEffect(load, [load]);
* `src/screens/Voice.tsx:602` — useEffect(() => {
* `src/screens/Voice.tsx:889` — useEffect(() => {
* `src/screens/Voice.tsx:970` — useEffect(() => {
* `src/screens/Voice.tsx:974` — useEffect(
* `src/screens/Voice.tsx:1038` — useEffect(() => {
* `src/screens/Voice.tsx:1081` — useEffect(() => {
* `src/screens/Voice.tsx:1772` — useEffect(() => {
* `src/screens/Voice.tsx:1788` — useEffect(() => {
* `src/screens/Voice.tsx:2391` — useEffect(() => {
* `src/screens/Voice.tsx:2446` — useEffect(() => {
* `src/screens/Voice.tsx:2456` — useEffect(() => {
* `src/screens/Voice.tsx:2486` — useEffect(() => {
* `src/screens/Voice.tsx:2705` — useEffect(() => {
* `src/screens/Voice.tsx:2731` — useEffect(() => {
* `src/screens/Voice.tsx:2767` — useEffect(() => {
* `src/screens/Voice.tsx:2775` — useEffect(() => {
* `src/screens/Voice.tsx:2782` — useEffect(() => {
* `src/screens/Voice.tsx:2807` — useEffect(() => {
* `src/screens/Voice.tsx:2822` — useEffect(() => {
* `src/screens/Voice.tsx:2848` — useEffect(() => {
* `src/screens/Voice.tsx:2916` — useEffect(() => {
* `src/screens/Voice.tsx:2922` — useEffect(() => {
* `src/screens/Voice.tsx:2936` — useEffect(() => {
* `src/screens/Voice.tsx:3206` — useEffect(() => {
* `src/screens/Voice.tsx:3241` — useEffect(
* `src/screens/Voice.tsx:3343` — useEffect(() => {
* `src/components/DownloadBar.tsx:73` — useEffect(() => {
* `src/components/DownloadBar.tsx:80` — useEffect(() => {
* `src/components/EveryDayCard.tsx:53` — useEffect(() => {
* `src/components/EveryDayCard.tsx:58` — useEffect(() => {
* `src/components/HotkeyCard.tsx:89` — useEffect(() => {
* `src/components/MemoryBackups.tsx:57` — useEffect(() => {
* `src/components/MemoryFacts.tsx:149` — useEffect(load, [load]);
* `src/components/MemoryNote.tsx:44` — useEffect(() => {
* `src/components/MicrophoneCheck.tsx:32` — useEffect(() => {
* `src/components/NetworkCard.tsx:78` — useEffect(() => {
* `src/components/PlanReviewPanel.tsx:29` — useEffect(() => () => { request.current++; }, []);
* `src/components/ReadinessCard.tsx:119` — useEffect(() => {
* `src/components/ReadinessCard.tsx:170` — useEffect(() => {
* `src/components/ReadinessCard.tsx:191` — useEffect(() => {
* `src/components/ReadinessCard.tsx:196` — useEffect(() => {
* `src/components/ReadinessCard.tsx:203` — useEffect(() => {
* `src/components/ReadinessCard.tsx:231` — useEffect(() => {
* `src/components/ReadinessCard.tsx:425` — useEffect(() => { if (!status?.engine_running) setSmoke(null); }, [status?.engine_running]);
* `src/components/ReadinessCard.tsx:426` — useEffect(() => { setSmoke(null); }, [status?.engine_program, status?.model_name]);
* `src/components/RecentFailures.tsx:58` — useEffect(() => {
* `src/components/ResourceReport.tsx:58` — useEffect(load, []);
* `src/components/SleepCard.tsx:44` — useEffect(() => {
* `src/components/StartupCard.tsx:35` — useEffect(() => {
* `src/components/UpdateCard.tsx:72` — useEffect(() => {
* `src/components/WeekStatsCard.tsx:77` — useEffect(() => {
* `src/lib/useRunningHistory.ts:13` — useEffect(() => {
* `src/lib/useVoice.ts:671` — useEffect(() => {
* `src/lib/useVoice.ts:708` — useEffect(
* `src/lib/useVoice.ts:721` — useEffect(() => {
* `src/lib/useVoice.ts:728` — useEffect(() => {

## Сетевые вызовы и запись

| Где | Строка | Как вызывается |
| --- | --- | --- |
| `src/components/ReadinessCard.tsx` | 743 | по нажатию |
| `src/components/ReadinessCard.tsx` | 770 | по нажатию |
| `src/components/ReadinessCard.tsx` | 804 | по нажатию |
| `src/components/ReadinessCard.tsx` | 835 | по нажатию |

## Что это значит

Если в колонке «как вызывается» появилось **САМО** у вызова, который пишет
или ходит в сеть, — это и есть незаметная автономность, и `--check` валит
сборку. Чтение состояния из эффекта при открытии — не она: без него экран
пуст, и оно ничего не меняет.
