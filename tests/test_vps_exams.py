from datetime import date, datetime, timedelta, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

from vps import fetch_exams as fetch
from vps.webapp_exams import read_exams, verify_bearer

FIXTURE = (Path(__file__).resolve().parents[1] / "contract/fixtures/exams_synthetic.html").read_text(encoding="utf-8")
FORM = '''<select name="examBatch.id"><option value="987">Synthetic A</option>
<option value="986">Synthetic B</option></select>
<select name="project.id"><option value="985">Synthetic project</option></select>
<input type="hidden" name="semester.id" value="984">'''
STAMP = datetime(2030, 1, 1, tzinfo=timezone.utc)


def bearer(day):
    issued = day.isoformat()
    return "Bearer " + issued + "." + hmac.new(b"synthetic-secret", issued.encode(), hashlib.sha256).hexdigest()


class VPSExamsTest(unittest.TestCase):
    def test_batches(self):
        self.assertEqual(fetch.parse_batches(FORM), [("987", "Synthetic A"), ("986", "Synthetic B")])
        with self.assertRaises(fetch.FetchError):
            fetch.parse_batches(FORM.replace('value="986"', 'value="987"'))

    def test_throttle_and_request_limits(self):
        now = [0.0]
        starts = []
        response = Mock(status_code=200)
        response.iter_content.return_value = [FORM.encode()]
        response.__enter__ = Mock(return_value=response)
        response.__exit__ = Mock(return_value=False)
        def get(url, **kw):
            starts.append(now[0])
            self.assertEqual(kw, dict(params=None, timeout=60, allow_redirects=False, stream=True))
            return response
        school = fetch.SchoolGet(Mock(get=get), "http://example.test", clock=lambda: now[0],
                                 sleep=lambda delay: now.__setitem__(0, now[0] + delay))
        school(fetch.ENTRY)
        now[0] += 1
        school(fetch.RESULT)
        response.status_code = 302
        with self.assertRaises(fetch.FetchError):
            school(fetch.RESULT)
        self.assertEqual(starts, [0, 3, 6])

    def test_failures_do_not_replace_existing_data(self):
        for page in ('<form id="casLoginForm"></form>', '请不要过快点击', '没有权限', '<table></table>'):
            with self.subTest(page=page), tempfile.TemporaryDirectory() as directory:
                target = Path(directory) / "exams.json"
                target.write_bytes(b"previous")
                get = Mock(side_effect=[FORM, FIXTURE, page])
                with self.assertRaises(ValueError):
                    fetch.fetch_exams(get, target, now=STAMP)
                self.assertEqual(target.read_bytes(), b"previous")

    def test_known_empty_batch_is_distinct_from_unknown_markup(self):
        empty = FIXTURE.split("<tbody>", 1)[0] + "</table></html>"
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "exams.json"
            fetch.fetch_exams(Mock(side_effect=[FORM, empty, FIXTURE]), target, now=STAMP)
            self.assertEqual(json.loads(target.read_bytes())["batches"][0]["rows"], [])

    def test_discovery_failure_stops_before_batches(self):
        get = Mock(return_value="<html></html>")
        with self.assertRaises(fetch.FetchError):
            fetch.fetch_exams(get, now=STAMP)
        get.assert_called_once_with(fetch.ENTRY)

    def test_fetch_whitelist_and_atomic_replace(self):
        get = Mock(side_effect=[FORM, FIXTURE, FIXTURE])
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "exams.json"
            target.write_bytes(b"previous")
            replace = os.replace
            def verify_replace(temp, destination):
                self.assertEqual(destination, target)
                self.assertEqual(temp.parent, target.parent)
                self.assertEqual(destination.read_bytes(), b"previous")
                self.assertEqual(len(json.loads(temp.read_bytes())["batches"]), 2)
                replace(temp, destination)
            with patch.object(fetch.os, "replace", side_effect=verify_replace) as swap:
                fetch.fetch_exams(get, target, now=STAMP)
            swap.assert_called_once()
            self.assertEqual([call.args for call in get.call_args_list], [(fetch.ENTRY,),
                (fetch.RESULT, {"examBatch.id": "987"}), (fetch.RESULT, {"examBatch.id": "986"})])
            data = json.loads(target.read_bytes())
            self.assertEqual(data["updated_ts"], int(STAMP.timestamp()))
            self.assertEqual([b["label"] for b in data["batches"]], ["Synthetic A", "Synthetic B"])
            for batch in data["batches"]:
                self.assertTrue(batch["rows"])
                for row in batch["rows"]:
                    self.assertEqual(set(row), {"name", "kind", "date", "start", "end", "room", "status"})
            self.assertEqual(list(target.parent.iterdir()), [target])
            before = target.read_bytes()
            with patch.object(fetch.os, "replace", side_effect=OSError), self.assertRaises(OSError):
                fetch.atomic_write(target, {"new": True})
            self.assertEqual(target.read_bytes(), before)
            self.assertEqual(list(target.parent.iterdir()), [target])

    def test_read_handler_bearer_missing_and_success(self):
        today = date.today()
        auth = bearer(today)
        secret = "synthetic-secret"
        self.assertTrue(verify_bearer(secret, bearer(today - timedelta(days=29)), today=today))
        self.assertFalse(verify_bearer(secret, bearer(today - timedelta(days=30)), today=today))
        self.assertFalse(verify_bearer(secret, bearer(today + timedelta(days=1)), today=today))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "exams.json"
            self.assertEqual(read_exams("", secret=secret, path=path)[:2], (401, {"code": "auth_required"}))
            self.assertEqual(read_exams(auth, secret=secret, path=path)[:2], (503, {"code": "no_data"}))
            fetch.fetch_exams(Mock(side_effect=[FORM, FIXTURE, FIXTURE]), path, now=STAMP)
            status, body, headers = read_exams(auth, secret=secret, path=path)
            self.assertEqual(status, 200)
            self.assertEqual(body, json.loads(path.read_bytes()))
            self.assertEqual(headers["Cache-Control"], "private, max-age=300")
            body["batches"][0]["rows"][0]["extra"] = "synthetic value not allowed"
            path.write_text(json.dumps(body), encoding="utf-8")
            self.assertEqual(read_exams(auth, secret=secret, path=path)[:2], (502, {"code": "invalid_snapshot"}))
