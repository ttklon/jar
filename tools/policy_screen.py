#!/usr/bin/env python3
"""
Политика на экране: таблица «риск → решение» из настоящего `policy.rs` (шаг 137).

Почему генератор, а не чтение файла в браузере. `src-tauri/src/policy.rs` —
файл Rust, и сборка интерфейса его не видит: `?raw`-импорт здесь не работает
(проверено, в проекте такого механизма нет), а `fetch` до соседнего каталога в
собранном приложении тоже не пройдёт. Поэтому данные кладутся в `data/`, откуда
их читает и экран, и тест — и оба видят **одно и то же**.

Что это даёт человеку. Проверка «политика не расширилась» уже стоит в
`check_all.py` и падает в CI, но **человек её не видит**: он видит экран
«Сборка и проверки» и слова «безопасно» без доказательства. Здесь та же таблица
приезжает на экран с числами и источником.

Источник истины — `policy.rs`. Объявленная граница — `DECLARED` ниже, и она
обязана совпадать с `tools/policy_drift.py` и `src/lib/policyDrift.ts`; за этим
следит `tools/policy_drift.py --check-screen` и тест экрана.

Usage:
    python3 tools/policy_screen.py            # записать data/policyDrift.json
    python3 tools/policy_screen.py --check    # не писать, только сверить
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
POLICY = ROOT / "src-tauri" / "src" / "policy.rs"
OUT = ROOT / "data" / "policyDrift.json"

# Объявленная граница: что обещано человеку. Обязана совпадать с
# tools/policy_drift.py и src/lib/policyDrift.ts.
DECLARED = {
    "read": "allow",
    "write-local": "confirm",
    "external": "confirm",
    "destructive": "confirm",
    "identity": "deny",
    "money": "deny",
}

SOFT = {"deny": 0, "confirm": 1, "allow_with_notice": 2, "allow": 2}

# Что это значит для человека — словами, а не кодом решения.
MEANING = {
    "read": "прочитать можно сразу, спроса нет",
    "write-local": "изменение в своей папке — только с подтверждением",
    "external": "уходит наружу — только с подтверждением",
    "destructive": "удаление — только с подтверждением",
    "identity": "учётные данные и подпись — только человек, система не может",
    "money": "деньги система не двигает никогда",
}


def softness(decision: str) -> int:
    return SOFT.get(decision.strip().lower(), 9)


def read_policy(text: str) -> dict[str, str]:
    table: dict[str, str] = {}
    for match in re.finditer(r"Risk::(\w+)\s*=>\s*Decision::(\w+)", text):
        name = re.sub(r"(?<=[a-z0-9])([A-Z])", r"-\1", match.group(1)).lower()
        table[name] = match.group(2).lower()
    return table


def build() -> dict:
    if not POLICY.exists():
        raise SystemExit(f"policy_screen: {POLICY} не найден")
    table = read_policy(POLICY.read_text(encoding="utf-8"))
    if not table:
        raise SystemExit("policy_screen: в policy.rs нет строк `Risk::… => Decision::…`")

    rows = []
    drifted = []
    for risk, was in DECLARED.items():
        now = table.get(risk)
        if now is None:
            drifted.append(f"{risk}: ветки нет — объявлено «{was}»")
            continue
        wider = softness(now) > softness(was)
        if wider:
            drifted.append(f"{risk}: было «{was}», стало «{now}»")
        rows.append(
            {
                "risk": risk,
                "was": was,
                "now": now,
                "meaning": MEANING.get(risk, ""),
                "wider": wider,
                "narrower": softness(now) < softness(was),
            }
        )

    return {
        "source": "src-tauri/src/policy.rs",
        "risks": len(DECLARED),
        "rows": rows,
        "drifted": drifted,
        "ok": len(drifted) == 0,
        "said": (
            f"политика не расширилась: {len(DECLARED)} рисков сверены с policy.rs"
            if not drifted
            else "политика расширилась: " + "; ".join(drifted)
        ),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="не писать, только сверить")
    args = parser.parse_args()

    got = build()
    text = json.dumps(got, ensure_ascii=False, indent=2, sort_keys=False) + "\n"

    if args.check:
        if not OUT.exists():
            print("policy_screen: data/policyDrift.json нет — запустите генератор", file=sys.stderr)
            return 1
        if OUT.read_text(encoding="utf-8") != text:
            print("policy_screen: data/policyDrift.json отстал от policy.rs — перегенерируйте", file=sys.stderr)
            return 1
        print("policy_screen: данные экрана совпадают с policy.rs")
        return 0

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text, encoding="utf-8")
    print(got["said"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
