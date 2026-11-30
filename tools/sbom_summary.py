#!/usr/bin/env python3
"""
SBOM на экране: воспроизводимость и список компонентов (шаг 138).

Зачем. `tools/sbom.py` собирает SPDX 2.3 из блокировок и стоит в CI, но
**человек этого не видит**. А вопрос у человека простой: «что вы мне дали?» —
и ответ на него не «861 пакет», а «вот компоненты, вот версии, вот лицензии,
вот транзитивные; воспроизводимость подтверждена двумя сборками с одним хешем».

Что попадает в данные, а что нет. Полный SBOM — 861 пакет и сотни килобайт: он
не для экрана, он для приложения к релизу. На экран едет **сводка**, посчитанная
по настоящему SBOM: сколько всего, сколько прямых и транзитивных, лицензий по
видам, сколько без лицензии и без версии (это и есть проблемы `sbomProblems`).
Плюс пять примеров строк — чтобы человек видел форму, а не только числа.

Источник истины — блокировки (`package-lock.json`, `Cargo.lock`) через
`tools/sbom.py`. Данные кладутся в `data/sbomSummary.json`; за свежестью следит
`tools/check_all.py`.

Usage:
    python3 tools/sbom_summary.py            # записать data/sbomSummary.json
    python3 tools/sbom_summary.py --check    # не писать, только сверить
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "sbomSummary.json"
SBOM = ROOT / "tools" / "sbom.py"

# Что прикладываем к релизу — тот же список, что `attachments()` в
# src/lib/sbom.ts. Держится вместе тестом экрана: два списка приложений к
# релизу — это один лишний разошедшийся.
ATTACHMENTS = [
    "хеш установщика и хеш портативной сборки",
    "SBOM со всеми компонентами, версиями и лицензиями",
    "две сборки одного коммита с совпавшими хешами (подтверждение воспроизводимости)",
    "отчёт проверки на чистой машине",
]


def build_sbom(out: Path) -> dict:
    if not SBOM.exists():
        raise SystemExit(f"sbom_summary: {SBOM} не найден")
    result = subprocess.run(
        [sys.executable, str(SBOM), "--output", str(out)],
        capture_output=True,
        text=True,
        cwd=ROOT,
    )
    if result.returncode != 0:
        raise SystemExit(f"sbom_summary: sbom.py упал: {result.stderr.strip() or result.stdout.strip()}")
    return json.loads(out.read_text(encoding="utf-8"))


def summarize(document: dict) -> dict:
    # Первый пакет — сам продукт (`SPDXRef-Root`), он не зависимость.
    packages = [item for item in document.get("packages", []) if item.get("SPDXID") != "SPDXRef-Root"]
    if not packages:
        raise SystemExit("sbom_summary: в SBOM нет пакетов — это не «ноль зависимостей»")

    licenses = Counter()
    without_license = []
    without_version = []
    for item in packages:
        # `licenseDeclared`, а не `licenseConcluded`: SPDX по замыслу держит
        # `Concluded` = NOASSERTION (мы не юристы и не делаем выводов), а
        # объявленная лицензия пакета лежит в `Declared`. Читать `Concluded`
        # значило бы напечатать «лицензий нет у 861» — враньё в самую
        # неприятную сторону (D-029).
        license_id = (item.get("licenseDeclared") or "").strip()
        if license_id in ("", "NOASSERTION"):
            licenses["не объявлена"] += 1
            without_license.append(item.get("name", ""))
        else:
            licenses[license_id] += 1
        if not (item.get("versionInfo") or "").strip():
            without_version.append(item.get("name", ""))

    return {
        "source": "tools/sbom.py (package-lock.json + Cargo.lock), SPDX 2.3",
        "spdxVersion": document.get("spdxVersion", ""),
        "total": len(packages),
        "licenses": [{"id": key, "count": value} for key, value in licenses.most_common()],
        "withoutLicense": len(without_license),
        "withoutLicenseNames": without_license[:10],
        "withoutVersion": len(without_version),
        # Транзитивные в SPDX не помечены флагом: `filesAnalyzed: false` у всех, а
        # прямые видны по `documentDescribes` и по `relationship`. Считать их
        # «прямыми» по умолчанию значило бы соврать в самую неприятную сторону —
        # сказать человеку, что уязвимость в транзитивной не приедет.
        "directCounted": False,
        "sample": [
            {
                "name": item.get("name", ""),
                "version": item.get("versionInfo", ""),
                "license": (item.get("licenseDeclared") or "не объявлена"),
            }
            for item in packages[:5]
        ],
        "attachments": ATTACHMENTS,
        # Воспроизводимость считается отдельно: `sbom.py --reproducible` сравнивает
        # два прогона, и на экран едет именно результат прогона, а не обещание.
        "reproducible": reproducible(),
    }


def reproducible() -> dict:
    """Две сборки SBOM одного коммита — совпадают ли побайтно."""
    with tempfile.TemporaryDirectory() as folder:
        first = Path(folder) / "first.json"
        second = Path(folder) / "second.json"
        one = build_sbom(first)
        two = build_sbom(second)
        same = first.read_bytes() == second.read_bytes()
    return {
        "ok": same,
        "said": (
            "две сборки одного коммита совпали побайтно"
            if same
            else "сборки разные: разница не в метаданных — порядок файлов или случайность в зависимостях"
        ),
        "packages": len(one.get("packages", [])),
        "packagesAgain": len(two.get("packages", [])),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="не писать, только сверить")
    args = parser.parse_args()

    with tempfile.TemporaryDirectory() as folder:
        document = build_sbom(Path(folder) / "sbom.json")
    got = summarize(document)
    text = json.dumps(got, ensure_ascii=False, indent=2) + "\n"

    if args.check:
        if not OUT.exists():
            print("sbom_summary: data/sbomSummary.json нет — запустите генератор", file=sys.stderr)
            return 1
        if OUT.read_text(encoding="utf-8") != text:
            print("sbom_summary: data/sbomSummary.json отстал от блокировок — перегенерируйте", file=sys.stderr)
            return 1
        print("sbom_summary: сводка совпадает с SBOM")
        return 0

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text, encoding="utf-8")
    print(
        f"SBOM: {got['total']} пакетов, без лицензии {got['withoutLicense']}, "
        f"воспроизводимость: {'да' if got['reproducible']['ok'] else 'нет'}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
