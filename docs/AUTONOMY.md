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

* `src/app.tsx:316` — useEffect(() => {
* `src/app.tsx:331` — useEffect(() => {
* `src/app.tsx:351` — useEffect(() => {
* `src/app.tsx:367` — useEffect(() => {
* `src/app.tsx:393` — useEffect(() => {
* `src/app.tsx:490` — useEffect(() => {
* `src/app.tsx:510` — useEffect(() => {
* `src/app.tsx:531` — useEffect(() => {
* `src/app.tsx:557` — useEffect(() => {
* `src/app.tsx:564` — useEffect(() => {
* `src/app.tsx:571` — useEffect(() => {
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
* `src/screens/Voice.tsx:600` — useEffect(() => {
* `src/screens/Voice.tsx:887` — useEffect(() => {
* `src/screens/Voice.tsx:968` — useEffect(() => {
* `src/screens/Voice.tsx:972` — useEffect(
* `src/screens/Voice.tsx:1036` — useEffect(() => {
* `src/screens/Voice.tsx:1079` — useEffect(() => {
* `src/screens/Voice.tsx:1770` — useEffect(() => {
* `src/screens/Voice.tsx:1786` — useEffect(() => {
* `src/screens/Voice.tsx:2389` — useEffect(() => {
* `src/screens/Voice.tsx:2444` — useEffect(() => {
* `src/screens/Voice.tsx:2454` — useEffect(() => {
* `src/screens/Voice.tsx:2484` — useEffect(() => {
* `src/screens/Voice.tsx:2675` — useEffect(() => {
* `src/screens/Voice.tsx:2701` — useEffect(() => {
* `src/screens/Voice.tsx:2737` — useEffect(() => {
* `src/screens/Voice.tsx:2745` — useEffect(() => {
* `src/screens/Voice.tsx:2752` — useEffect(() => {
* `src/screens/Voice.tsx:2777` — useEffect(() => {
* `src/screens/Voice.tsx:2792` — useEffect(() => {
* `src/screens/Voice.tsx:2818` — useEffect(() => {
* `src/screens/Voice.tsx:2886` — useEffect(() => {
* `src/screens/Voice.tsx:2892` — useEffect(() => {
* `src/screens/Voice.tsx:2906` — useEffect(() => {
* `src/screens/Voice.tsx:3176` — useEffect(() => {
* `src/screens/Voice.tsx:3211` — useEffect(
* `src/screens/Voice.tsx:3313` — useEffect(() => {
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
* `src/components/ReadinessCard.tsx:116` — useEffect(() => {
* `src/components/ReadinessCard.tsx:167` — useEffect(() => {
* `src/components/ReadinessCard.tsx:188` — useEffect(() => {
* `src/components/ReadinessCard.tsx:193` — useEffect(() => {
* `src/components/ReadinessCard.tsx:200` — useEffect(() => {
* `src/components/ReadinessCard.tsx:228` — useEffect(() => {
* `src/components/ReadinessCard.tsx:422` — useEffect(() => { if (!status?.engine_running) setSmoke(null); }, [status?.engine_running]);
* `src/components/ReadinessCard.tsx:423` — useEffect(() => { setSmoke(null); }, [status?.engine_program, status?.model_name]);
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
| `src/components/ReadinessCard.tsx` | 701 | по нажатию |
| `src/components/ReadinessCard.tsx` | 728 | по нажатию |
| `src/components/ReadinessCard.tsx` | 762 | по нажатию |
| `src/components/ReadinessCard.tsx` | 793 | по нажатию |

## Что это значит

Если в колонке «как вызывается» появилось **САМО** у вызова, который пишет
или ходит в сеть, — это и есть незаметная автономность, и `--check` валит
сборку. Чтение состояния из эффекта при открытии — не она: без него экран
пуст, и оно ничего не меняет.
