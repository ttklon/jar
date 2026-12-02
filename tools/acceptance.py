#!/usr/bin/env python3
"""Автоматические тесты цепочки и их исторический журнал, не ручная приёмка.

    python3 tools/acceptance.py            # запустить тесты и записать время часов среды
    python3 tools/acceptance.py --run      # запустить тесты без записи журнала
    python3 tools/acceptance.py --show     # прочитать историю
    python3 tools/acceptance.py --check    # свежесть последней записи по часам среды
    python3 tools/acceptance.py --selftest # проверки валидатора и журнала

Тесты используют имитации и не проверяют выполнение на устройстве человека.
Часы окружения могут расходиться с реальным временем: запись об этом не говорит.
"""
from __future__ import annotations

import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOG = ROOT / "data" / "acceptance.json"

# Автоматические тесты правил и экрана; не живое выполнение.
SCENARIO = {
    "name": "сказал → сделано",
    "what": "фраза находит действие, права названы причиной, план не подделывает исполнение",
    "files": [
        "src/lib/headline.test.ts",
        "src/lib/nothingExtra.test.ts",
        "src/lib/harshEnv.test.ts",
        "src/screens/Catalog.test.tsx",
    ],
}


def read_log() -> list[dict]:
    if not LOG.exists():
        return []
    return json.loads(LOG.read_text(encoding="utf-8")).get("runs", [])


def write_log(runs: list[dict]) -> None:
    LOG.write_text(
        json.dumps({"scenario": SCENARIO["name"], "runs": runs[-52:]}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def just_run(record_result: bool = True) -> int:
    missing = [name for name in SCENARIO["files"] if not (ROOT / name).is_file()]
    if missing:
        print(f"автотесты сценария: нет файлов {missing}", file=sys.stderr)
        return 1
    result = subprocess.run(
        ["npx", "--no-install", "vitest", "run", *SCENARIO["files"]],
        cwd=ROOT,
        capture_output=True,
        text=True,
    )
    passed = result.returncode == 0
    if record_result:
        now = datetime.now(timezone.utc)
        record = {
            "date": now.strftime("%Y-%m-%d"),
            "at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "scenario": SCENARIO["name"],
            "what": SCENARIO["what"],
            "files": SCENARIO["files"],
            "passed": passed,
        }
        runs = [run for run in read_log() if run["date"] != record["date"]]
        runs.append(record)
        runs.sort(key=lambda run: run["date"])
        write_log(runs)
    if passed:
        print("автотесты сценария прошли; это не ручная приёмка")
        return 0
    print("автотесты сценария НЕ прошли", file=sys.stderr)
    print((result.stdout + result.stderr)[-4000:], file=sys.stderr)
    return 1


def show() -> int:
    runs = read_log()
    if not runs:
        print("журнал автотестов пуст: записей нет")
        return 1
    for run in runs:
        mark = "прошёл" if run["passed"] else "НЕ прошёл"
        print(f"{run['date']}  {mark}  {run['scenario']} — {run['what']}")
    return 0


def stale(now: datetime | None = None) -> int:
    """Проверяет только последнюю запись по часам окружения, не ручную приёмку."""
    try:
        runs = read_log()
        if not runs:
            print("записей автотестов не было", file=sys.stderr)
            return 1
        last = runs[-1]
        date = datetime.strptime(last["date"], "%Y-%m-%d").date()
        if last["passed"] is not True:
            print("последний записанный прогон не прошёл или его итог некорректен", file=sys.stderr)
            return 1
        timestamp = last.get("at")
        if timestamp is not None and not isinstance(timestamp, str):
            raise ValueError("время записи имеет неверный тип")
        when = datetime.fromisoformat(timestamp.replace("Z", "+00:00")) if timestamp is not None else None
        if when is not None and (when.utcoffset() is None or when.astimezone(timezone.utc).date() != date):
            raise ValueError("время записи не соответствует её дате UTC")
    except (KeyError, TypeError, ValueError, OSError) as exc:
        print(f"не удалось прочитать журнал автотестов: {exc}", file=sys.stderr)
        return 1
    current = now or datetime.now(timezone.utc)
    age = (current.date() - date).days
    if age < 0 or (when is not None and when > current):
        print("последняя запись в будущем по часам окружения — свежесть неизвестна", file=sys.stderr)
        return 1
    if age > 7:
        print(f"последняя запись автотестов: {age} дн. назад — недельный прогон пропущен", file=sys.stderr)
        return 1
    print(f"последняя запись автотестов свежая по часам окружения: {date}; это не ручная приёмка")
    return 0


def selftest() -> int:
    """
    Проверка на проверке: журнал обязан уметь сказать «пусто» и «не прошёл».

    Без этого `--show` всегда бы отвечал «прошёл» просто потому, что так записано.
    """
    failures = 0
    if read_log() is None:
        failures += 1
        print("selftest: журнал читается как None", file=sys.stderr)
    # Дата в записи обязана быть настоящей датой, а не «сегодня».
    for run in read_log():
        try:
            datetime.strptime(run["date"], "%Y-%m-%d")
        except (KeyError, ValueError):
            failures += 1
            print(f"selftest: в записи неверная дата: {run.get('date')}", file=sys.stderr)
        if not isinstance(run.get("passed"), bool):
            failures += 1
            print("selftest: в записи нет булева исхода", file=sys.stderr)
    if failures:
        return 1
    print(f"selftest: {len(read_log())} записей, даты и исходы читаются")
    return 0


def main() -> int:
    if "--selftest" in sys.argv:
        return selftest()
    if "--run" in sys.argv:
        return just_run(record_result=False)
    if "--check" in sys.argv:
        return stale()
    if "--show" in sys.argv:
        return show()
    return just_run()


if __name__ == "__main__":
    raise SystemExit(main())
