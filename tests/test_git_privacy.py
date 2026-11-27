import contextlib
import io
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import check_git_privacy as audit


class GitPrivacyTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.git("init", "-q")
        self.git("config", "user.name", "Fixture Author")
        self.git("config", "user.email", "author" + "@" + "fixture.invalid")
        self.git("config", "commit.gpgsign", "false")

    def git(self, *args):
        subprocess.run(["git", *args], cwd=self.root, check=True, capture_output=True)

    def commit(self):
        self.git("add", "-A")
        self.git("commit", "-qm", "test: synthetic history fixture")

    def run_audit(self, *args):
        output = io.StringIO()
        with patch.object(audit, "ROOT", self.root), contextlib.redirect_stdout(output):
            code = audit.main(args)
        return code, output.getvalue()

    def test_reports_removed_value_without_echoing_it_or_git_identity(self):
        candidate = "fixture" + "@" + "example.invalid"
        sample = self.root / "sample.txt"
        sample.write_text(candidate, encoding="utf-8")
        self.commit()
        sample.unlink()
        self.commit()
        code, output = self.run_audit()
        self.assertEqual(code, 1)
        self.assertIn("text blob / email address: 1", output)
        self.assertNotIn(candidate, output)
        self.assertNotIn("commit or tag message / email address", output)

    def test_identity_header_candidates_are_counted_only_when_requested(self):
        (self.root / "sample.txt").write_text("synthetic data", encoding="utf-8")
        self.commit()
        self.git("tag", "-am", "fixture tag message", "fixture")
        code, output = self.run_audit()
        self.assertEqual(code, 0)
        self.assertNotIn("REVIEW Git identity header", output)
        code, output = self.run_audit("--include-identities")
        self.assertEqual(code, 1)
        self.assertIn("REVIEW Git identity header / email address: 3", output)
        self.assertNotIn("author" + "@" + "fixture.invalid", output)
        self.assertNotIn("Fixture Author", output)

    def test_protected_tree_stops_before_opening_any_blobs(self):
        (self.root / ".env").write_text("fixture only", encoding="utf-8")
        self.commit()
        opened = []
        original = audit.objects

        def record(ids):
            for kind, content in original(ids):
                opened.append(kind)
                yield kind, content

        with patch.object(audit, "objects", record):
            code, output = self.run_audit()
        self.assertEqual(code, 2)
        self.assertIn("INCOMPLETE", output)
        self.assertEqual(opened, [b"tree"])
        self.assertNotIn(".env", output)
