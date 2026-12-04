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

* `src/app.tsx:295` — useEffect(() => {
* `src/app.tsx:311` — useEffect(() => {
* `src/app.tsx:333` — useEffect(() => {
* `src/app.tsx:349` — useEffect(() => {
* `src/app.tsx:375` — useEffect(() => {
* `src/app.tsx:472` — useEffect(() => {
* `src/app.tsx:492` — useEffect(() => {
* `src/app.tsx:513` — useEffect(() => {
* `src/app.tsx:539` — useEffect(() => {
* `src/app.tsx:546` — useEffect(() => {
* `src/app.tsx:553` — useEffect(() => {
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
* `src/screens/Settings.tsx:91` — useEffect(() => {
* `src/screens/StateRoute.tsx:37` — useEffect(() => {
* `src/screens/StateRoute.tsx:78` — useEffect(() => {
* `src/screens/Undo.tsx:68` — useEffect(load, [load]);
* `src/screens/Voice.tsx:686` — useEffect(() => {
* `src/screens/Voice.tsx:717` — useEffect(() => {
* `src/screens/Voice.tsx:1080` — useEffect(() => {
* `src/screens/Voice.tsx:1159` — useEffect(() => {
* `src/screens/Voice.tsx:1163` — useEffect(
* `src/screens/Voice.tsx:1227` — useEffect(() => {
* `src/screens/Voice.tsx:1288` — useEffect(() => {
* `src/screens/Voice.tsx:1968` — useEffect(() => {
* `src/screens/Voice.tsx:1984` — useEffect(() => {
* `src/screens/Voice.tsx:2592` — useEffect(() => {
* `src/screens/Voice.tsx:2647` — useEffect(() => {
* `src/screens/Voice.tsx:2657` — useEffect(() => {
* `src/screens/Voice.tsx:2679` — useEffect(() => {
* `src/screens/Voice.tsx:2885` — useEffect(() => {
* `src/screens/Voice.tsx:2911` — useEffect(() => {
* `src/screens/Voice.tsx:2947` — useEffect(() => {
* `src/screens/Voice.tsx:2955` — useEffect(() => {
* `src/screens/Voice.tsx:2962` — useEffect(() => {
* `src/screens/Voice.tsx:2987` — useEffect(() => {
* `src/screens/Voice.tsx:3002` — useEffect(() => {
* `src/screens/Voice.tsx:3028` — useEffect(() => {
* `src/screens/Voice.tsx:3096` — useEffect(() => {
* `src/screens/Voice.tsx:3102` — useEffect(() => {
* `src/screens/Voice.tsx:3116` — useEffect(() => {
* `src/screens/Voice.tsx:3377` — useEffect(() => {
* `src/screens/Voice.tsx:3412` — useEffect(
* `src/screens/Voice.tsx:3514` — useEffect(() => {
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
| `src/components/ReadinessCard.tsx` | 700 | по нажатию |
| `src/components/ReadinessCard.tsx` | 727 | по нажатию |
| `src/components/ReadinessCard.tsx` | 761 | по нажатию |
| `src/components/ReadinessCard.tsx` | 792 | по нажатию |

## Что это значит

Если в колонке «как вызывается» появилось **САМО** у вызова, который пишет
или ходит в сеть, — это и есть незаметная автономность, и `--check` валит
сборку. Чтение состояния из эффекта при открытии — не она: без него экран
пуст, и оно ничего не меняет.
