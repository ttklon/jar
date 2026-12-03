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

* `src/app.tsx:294` — useEffect(() => {
* `src/app.tsx:310` — useEffect(() => {
* `src/app.tsx:332` — useEffect(() => {
* `src/app.tsx:348` — useEffect(() => {
* `src/app.tsx:374` — useEffect(() => {
* `src/app.tsx:471` — useEffect(() => {
* `src/app.tsx:491` — useEffect(() => {
* `src/app.tsx:512` — useEffect(() => {
* `src/app.tsx:538` — useEffect(() => {
* `src/app.tsx:545` — useEffect(() => {
* `src/app.tsx:552` — useEffect(() => {
* `src/screens/Apps.tsx:25` — useEffect(() => {
* `src/screens/Ask.tsx:168` — useEffect(() => {
* `src/screens/DataPlaces.tsx:53` — useEffect(() => {
* `src/screens/DataPlaces.tsx:67` — useEffect(() => {
* `src/screens/Flows.tsx:27` — useEffect(() => {
* `src/screens/Hands.tsx:58` — useEffect(() => {
* `src/screens/Hands.tsx:72` — useEffect(() => {
* `src/screens/Journal.tsx:230` — useEffect(() => {
* `src/screens/Journal.tsx:434` — useEffect(() => {
* `src/screens/Models.tsx:221` — useEffect(load, [load]);
* `src/screens/People.tsx:55` — useEffect(() => {
* `src/screens/Schedule.tsx:242` — useEffect(() => {
* `src/screens/Settings.tsx:92` — useEffect(() => {
* `src/screens/StateRoute.tsx:37` — useEffect(() => {
* `src/screens/StateRoute.tsx:78` — useEffect(() => {
* `src/screens/Undo.tsx:68` — useEffect(load, [load]);
* `src/screens/Voice.tsx:686` — useEffect(() => {
* `src/screens/Voice.tsx:717` — useEffect(() => {
* `src/screens/Voice.tsx:1079` — useEffect(() => {
* `src/screens/Voice.tsx:1158` — useEffect(() => {
* `src/screens/Voice.tsx:1162` — useEffect(
* `src/screens/Voice.tsx:1226` — useEffect(() => {
* `src/screens/Voice.tsx:1287` — useEffect(() => {
* `src/screens/Voice.tsx:1967` — useEffect(() => {
* `src/screens/Voice.tsx:1983` — useEffect(() => {
* `src/screens/Voice.tsx:2591` — useEffect(() => {
* `src/screens/Voice.tsx:2646` — useEffect(() => {
* `src/screens/Voice.tsx:2656` — useEffect(() => {
* `src/screens/Voice.tsx:2678` — useEffect(() => {
* `src/screens/Voice.tsx:2883` — useEffect(() => {
* `src/screens/Voice.tsx:2907` — useEffect(() => {
* `src/screens/Voice.tsx:2941` — useEffect(() => {
* `src/screens/Voice.tsx:2947` — useEffect(() => {
* `src/screens/Voice.tsx:2954` — useEffect(() => {
* `src/screens/Voice.tsx:2979` — useEffect(() => {
* `src/screens/Voice.tsx:2994` — useEffect(() => {
* `src/screens/Voice.tsx:3020` — useEffect(() => {
* `src/screens/Voice.tsx:3087` — useEffect(() => {
* `src/screens/Voice.tsx:3093` — useEffect(() => {
* `src/screens/Voice.tsx:3107` — useEffect(() => {
* `src/screens/Voice.tsx:3368` — useEffect(() => {
* `src/screens/Voice.tsx:3403` — useEffect(
* `src/screens/Voice.tsx:3505` — useEffect(() => {
* `src/components/DownloadBar.tsx:73` — useEffect(() => {
* `src/components/DownloadBar.tsx:80` — useEffect(() => {
* `src/components/EveryDayCard.tsx:53` — useEffect(() => {
* `src/components/EveryDayCard.tsx:58` — useEffect(() => {
* `src/components/HotkeyCard.tsx:89` — useEffect(() => {
* `src/components/MemoryBackups.tsx:57` — useEffect(() => {
* `src/components/MemoryFacts.tsx:149` — useEffect(load, [load]);
* `src/components/MemoryNote.tsx:42` — useEffect(() => {
* `src/components/MicrophoneCheck.tsx:22` — useEffect(() => {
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
* `src/lib/useVoice.ts:661` — useEffect(() => {
* `src/lib/useVoice.ts:698` — useEffect(
* `src/lib/useVoice.ts:711` — useEffect(() => {
* `src/lib/useVoice.ts:718` — useEffect(() => {

## Сетевые вызовы и запись

| Где | Строка | Как вызывается |
| --- | --- | --- |
| `src/components/ReadinessCard.tsx` | 700 | по нажатию |
| `src/components/ReadinessCard.tsx` | 727 | по нажатию |
| `src/components/ReadinessCard.tsx` | 761 | по нажатию |
| `src/components/ReadinessCard.tsx` | 792 | по нажатию |

## Что это значит

Если в колонке «как вызывается» появилось **САМО** у вызова, который пишет
или ходит в сеть, — это и есть незаметная автономность, и `--check` валит
сборку. Чтение состояния из эффекта при открытии — не она: без него экран
пуст, и оно ничего не меняет.
