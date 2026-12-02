"""D-083, D-084, шаг 181: проверки автотестов и независимого журнала."""
import contextlib
import io
import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from tools import acceptance


class AcceptanceTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 11, 20, 12, tzinfo=timezone.utc)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.log = Path(self.temp.name) / "acceptance.json"
        self.log_patch = patch.object(acceptance, "LOG", self.log)
        self.log_patch.start()
        self.addCleanup(self.log_patch.stop)

    def records(self, *runs):
        self.log.write_text(json.dumps({"runs": list(runs)}), encoding="utf-8")

    def check(self, runs):
        self.records(*runs)
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return acceptance.stale(self.now)

    def test_d083_future_missing_stale_failure_and_invalid_are_not_fresh(self):
        good = {"date": "2026-11-20", "passed": True}
        self.assertEqual(self.check([good]), 0)
        self.assertEqual(self.check([]), 1)
        self.assertEqual(self.check([{**good, "date": "2026-11-12"}]), 1)
        self.assertEqual(self.check([{**good, "date": "2026-11-13"}]), 0)
        self.assertEqual(self.check([{**good, "date": "2026-11-21"}]), 1)
        self.assertEqual(self.check([{**good, "at": "2026-11-20T13:00:00Z"}]), 1)
        self.assertEqual(self.check([{**good, "at": "2026-11-20T11:00:00Z"}]), 0)
        self.assertEqual(self.check([{**good, "at": "2026-11-19T11:00:00Z"}]), 1)
        self.assertEqual(self.check([{**good, "at": "2026-11-20T11:00:00"}]), 1)
        self.assertEqual(self.check([{**good, "at": 42}]), 1)
        self.assertEqual(self.check([{**good, "passed": False}]), 1)
        self.assertEqual(self.check([{**good, "passed": "true"}]), 1)
        self.assertEqual(self.check([{**good, "date": "bad"}]), 1)
        self.assertEqual(self.check([{"date": "2026-11-20"}]), 1)
        self.log.write_text("broken", encoding="utf-8")
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(acceptance.stale(self.now), 1)

    def test_d084_run_executes_tests_and_propagates_failure_without_writing(self):
        self.records({"date": "2026-11-20", "passed": True})
        before = self.log.read_bytes()
        completed = SimpleNamespace(returncode=0, stdout="passed", stderr="")
        with patch.object(acceptance.subprocess, "run", return_value=completed) as run:
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(acceptance.just_run(record_result=False), 0)
            args, kwargs = run.call_args
            self.assertEqual(args[0], ["npx", "--no-install", "vitest", "run", *acceptance.SCENARIO["files"]])
            self.assertEqual(kwargs["cwd"], acceptance.ROOT)
            self.assertEqual(self.log.read_bytes(), before)
            completed.returncode = 2
            completed.stderr = "tests failed"
            with contextlib.redirect_stderr(io.StringIO()) as error:
                self.assertEqual(acceptance.just_run(record_result=False), 1)
            self.assertIn("tests failed", error.getvalue())
            self.assertEqual(self.log.read_bytes(), before)

    def test_d084_record_mode_records_actual_test_failure_and_replaces_same_day(self):
        self.records({"date": "2026-11-19", "passed": True})
        result = SimpleNamespace(returncode=1, stdout="", stderr="failure")
        with patch.object(acceptance.subprocess, "run", return_value=result), patch.object(acceptance, "datetime") as clock:
            clock.now.return_value = self.now
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(acceptance.just_run(), 1)
            runs = json.loads(self.log.read_text(encoding="utf-8"))["runs"]
            self.assertEqual(len(runs), 2)
            self.assertEqual(runs[-1]["date"], "2026-11-20")
            self.assertIs(runs[-1]["passed"], False)
            result.returncode = 0
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(acceptance.just_run(), 0)
            runs = json.loads(self.log.read_text(encoding="utf-8"))["runs"]
            self.assertEqual(len(runs), 2)
            self.assertIs(runs[-1]["passed"], True)

    def test_d084_missing_test_file_does_not_pass_or_run(self):
        with tempfile.TemporaryDirectory() as root, patch.object(acceptance, "ROOT", Path(root)), patch.object(acceptance.subprocess, "run") as run:
            with contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(acceptance.just_run(record_result=False), 1)
            run.assert_not_called()
            self.assertFalse(self.log.exists())

    def test_d084_workflows_actually_run_tests_and_keep_history_separate(self):
        root = acceptance.ROOT
        validate = (root / ".github/workflows/validate.yml").read_text(encoding="utf-8")
        nightly = (root / ".github/workflows/nightly.yml").read_text(encoding="utf-8")
        check_all = (root / "tools/check_all.py").read_text(encoding="utf-8")
        self.assertIn("python3 tools/acceptance.py --run", validate)
        self.assertIn("python3 -m unittest tools.test_acceptance", validate)
        self.assertNotIn("python3 tools/acceptance.py --check", validate)
        self.assertIn("python3 tools/acceptance.py --check", nightly)
        self.assertIn('["tools/acceptance.py", "--run"]', check_all)


if __name__ == "__main__":
    unittest.main()
