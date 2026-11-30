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
* `src/app.tsx:365` — useEffect(() => {
* `src/app.tsx:381` — useEffect(() => {
* `src/app.tsx:403` — useEffect(() => {
* `src/app.tsx:419` — useEffect(() => {
* `src/app.tsx:445` — useEffect(() => {
* `src/app.tsx:542` — useEffect(() => {
* `src/app.tsx:562` — useEffect(() => {
* `src/app.tsx:583` — useEffect(() => {
* `src/app.tsx:609` — useEffect(() => {
* `src/app.tsx:616` — useEffect(() => {
* `src/app.tsx:623` — useEffect(() => {
* `src/screens/Apps.tsx:25` — useEffect(() => {
* `src/screens/Ask.tsx:168` — useEffect(() => {
* `src/screens/DataPlaces.tsx:53` — useEffect(() => {
* `src/screens/DataPlaces.tsx:67` — useEffect(() => {
* `src/screens/Flows.tsx:27` — useEffect(() => {
* `src/screens/Hands.tsx:58` — useEffect(() => {
* `src/screens/Hands.tsx:72` — useEffect(() => {
* `src/screens/Journal.tsx:229` — useEffect(() => {
* `src/screens/Journal.tsx:428` — useEffect(load, [load]);
* `src/screens/Models.tsx:221` — useEffect(load, [load]);
* `src/screens/People.tsx:119` — useEffect(load, [load]);
* `src/screens/People.tsx:132` — useEffect(() => {
* `src/screens/Schedule.tsx:222` — useEffect(load, [load]);
* `src/screens/Settings.tsx:92` — useEffect(() => {
* `src/screens/StateRoute.tsx:37` — useEffect(() => {
* `src/screens/StateRoute.tsx:78` — useEffect(() => {
* `src/screens/Undo.tsx:68` — useEffect(load, [load]);
* `src/screens/Voice.tsx:697` — useEffect(() => {
* `src/screens/Voice.tsx:728` — useEffect(() => {
* `src/screens/Voice.tsx:1088` — useEffect(() => {
* `src/screens/Voice.tsx:1165` — useEffect(() => {
* `src/screens/Voice.tsx:1169` — useEffect(
* `src/screens/Voice.tsx:1233` — useEffect(() => {
* `src/screens/Voice.tsx:1294` — useEffect(() => {
* `src/screens/Voice.tsx:1962` — useEffect(() => {
* `src/screens/Voice.tsx:1978` — useEffect(() => {
* `src/screens/Voice.tsx:2584` — useEffect(() => {
* `src/screens/Voice.tsx:2639` — useEffect(() => {
* `src/screens/Voice.tsx:2649` — useEffect(() => {
* `src/screens/Voice.tsx:2671` — useEffect(() => {
* `src/screens/Voice.tsx:2842` — useEffect(() => {
* `src/screens/Voice.tsx:2893` — useEffect(() => {
* `src/screens/Voice.tsx:2918` — useEffect(() => {
* `src/screens/Voice.tsx:2929` — useEffect(() => {
* `src/screens/Voice.tsx:2987` — useEffect(() => {
* `src/screens/Voice.tsx:2993` — useEffect(() => {
* `src/screens/Voice.tsx:3000` — useEffect(() => {
* `src/screens/Voice.tsx:3025` — useEffect(() => {
* `src/screens/Voice.tsx:3040` — useEffect(() => {
* `src/screens/Voice.tsx:3066` — useEffect(() => {
* `src/screens/Voice.tsx:3133` — useEffect(() => {
* `src/screens/Voice.tsx:3139` — useEffect(() => {
* `src/screens/Voice.tsx:3153` — useEffect(() => {
* `src/screens/Voice.tsx:3392` — useEffect(() => {
* `src/screens/Voice.tsx:3427` — useEffect(
* `src/screens/Voice.tsx:3529` — useEffect(() => {
* `src/screens/Welcome.tsx:161` — useEffect(() => {
* `src/components/DownloadBar.tsx:73` — useEffect(() => {
* `src/components/DownloadBar.tsx:80` — useEffect(() => {
* `src/components/EveryDayCard.tsx:56` — useEffect(() => {
* `src/components/HotkeyCard.tsx:89` — useEffect(() => {
* `src/components/MemoryBackups.tsx:87` — useEffect(() => {
* `src/components/MemoryFacts.tsx:149` — useEffect(load, [load]);
* `src/components/MemoryNote.tsx:65` — useEffect(() => {
* `src/components/MicrophoneCheck.tsx:22` — useEffect(() => {
* `src/components/NetworkCard.tsx:78` — useEffect(() => {
* `src/components/PauseSwitch.tsx:21` — useEffect(() => {
* `src/components/PauseSwitch.tsx:37` — useEffect(() => {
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
* `src/components/RightNowCard.tsx:40` — useEffect(() => {
* `src/components/SleepCard.tsx:44` — useEffect(() => {
* `src/components/StartupCard.tsx:35` — useEffect(() => {
* `src/components/TrustCard.tsx:72` — useEffect(() => {
* `src/components/UpdateCard.tsx:72` — useEffect(() => {
* `src/components/WeekStatsCard.tsx:57` — useEffect(() => {
* `src/lib/useVoice.ts:672` — useEffect(() => {
* `src/lib/useVoice.ts:709` — useEffect(
* `src/lib/useVoice.ts:722` — useEffect(() => {
* `src/lib/useVoice.ts:729` — useEffect(() => {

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
