import json
from pathlib import Path
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import urlopen

from scripts.generate_golden import preview
from scripts.serve_preview import PreviewHandler, ThreadingHTTPServer


class PreviewTest(unittest.TestCase):
    def test_public_fields_and_golden(self):
        data = preview()
        root = Path(__file__).resolve().parents[1]
        self.assertEqual(data, json.loads((root / "contract/golden/preview.json").read_text(encoding="utf-8")))
        self.assertTrue(data["demo"])
        self.assertNotIn("periods", data)
        for row in data["courses"]:
            self.assertEqual(set(row), {"name", "teachers", "room", "day", "units", "weeks"})

    def test_offsets_alternating_and_merge(self):
        first, _, midweek, weekend = preview()["courses"]
        self.assertEqual((first["day"], first["units"], first["weeks"]), (0, [0, 1], [1, 3, 4]))
        self.assertEqual(first["teachers"], "示例教师甲、示例教师乙")
        self.assertEqual((midweek["day"], midweek["units"]), (2, [2, 3]))
        self.assertEqual((weekend["day"], weekend["weeks"]), (5, [2, 4]))

    def test_loopback_preview(self):
        with ThreadingHTTPServer(("127.0.0.1", 0), PreviewHandler) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                origin = "http://127.0.0.1:{}".format(server.server_port)
                for path in ("/", "/app.js", "/style.css", "/favicon.svg", "/data/periods.js",
                             "/data/calendar_export.js", "/data/periods.json", "/data/timetable.js",
                             "/data/exams.js", "/native/parse_html_table.js", "/native/parse_exams.js",
                             "/native/about_config.js", "/data/about_preview.js",
                             "/data/grades.js", "/native/parse_grades.js", "/data/grades_preview.txt"):
                    with urlopen(origin + path, timeout=3) as response:
                        self.assertTrue(response.read())
                with urlopen(origin + "/data/exams_preview.json", timeout=3) as response:
                    self.assertTrue(json.load(response)["demo"])
                with urlopen(origin + "/api/timetable", timeout=3) as response:
                    self.assertEqual(json.load(response), preview())
                with urlopen(origin + "/api/semesters", timeout=3) as response:
                    self.assertEqual(json.load(response), {"semesters": [], "currentId": None})
                with self.assertRaises(HTTPError) as unsupported:
                    urlopen(origin + "/api/exams", timeout=3)
                self.assertEqual(unsupported.exception.code, 501)
                self.assertEqual(json.load(unsupported.exception), {"code": "not_implemented", "error": "此接口当前未实现"})
                with self.assertRaises(HTTPError) as no_grades:
                    urlopen(origin + "/api/grades", timeout=3)
                self.assertEqual(no_grades.exception.code, 501)
                no_grades.exception.close()
                for path in ("/.env", "/native/grade_query_mock.js"):
                    with self.subTest(path=path), self.assertRaises(HTTPError) as missing:
                        urlopen(origin + path, timeout=3)
                    self.assertEqual(missing.exception.code, 404)
                    missing.exception.close()
            finally:
                server.shutdown()
                worker.join()
