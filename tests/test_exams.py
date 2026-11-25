from datetime import datetime, timezone
import json
from pathlib import Path
import unittest

from core_py.exams import ExamParseError, parse_exam_table


FIXTURE = (Path(__file__).resolve().parents[1] / "contract/fixtures/exams_synthetic.html").read_text(encoding="utf-8")


class ExamTableTest(unittest.TestCase):
    def test_timing_state_does_not_infer_pass_from_source_state(self):
        # 10:05 Beijing = 02:05 UTC; the second dated exam is still in the future.
        result = parse_exam_table(FIXTURE, as_of=datetime(2031, 4, 8, 2, 5, tzinfo=timezone.utc))
        self.assertEqual(result, [
            {"name": "示例课程甲 & 实验", "kind": "期末考试", "date": "2031-04-08", "start": "08:20", "end": "10:05",
             "room": "示例教室甲", "status": "finished", "source_status": "正常"},
            {"name": "示例课程乙", "kind": "期末考试", "date": None, "start": None, "end": None,
             "room": None, "status": "pending", "source_status": "正常"},
            {"name": "示例课程丙", "kind": "期末考试", "date": "2031-04-09", "start": "16:10", "end": "17:45",
             "room": "示例教室丙", "status": "scheduled", "source_status": "正常"},
        ])
        self.assertEqual(parse_exam_table(FIXTURE)[0]["status"], "scheduled")

    def test_result_preserves_each_rows_original_exam_category(self):
        mixed = FIXTURE.replace("<td>期末考试</td>", "<td>重修考试</td>", 1)
        self.assertEqual([row["kind"] for row in parse_exam_table(mixed)],
                         ["重修考试", "期末考试", "期末考试"])

    def test_preview_fixture_matrix_parses_in_python(self):
        path = Path(__file__).resolve().parents[1] / "contract/fixtures/exams_preview.json"
        fixture = json.loads(path.read_text(encoding="utf-8"))
        self.assertTrue(fixture["demo"])
        limits = {"demo-autumn": {"final": 3, "retake": 1}, "demo-spring": {"final": 1, "retake": 0}}
        self.assertEqual(set(limits), {item["id"] for item in fixture["semesters"]})
        for term in fixture["semesters"]:
            self.assertEqual(set(term["tables"]), {"final", "retake"})
            for batch, label in (("final", "期末考试"), ("retake", "重修考试")):
                with self.subTest(term=term["id"], batch=batch):
                    rows = parse_exam_table(term["tables"][batch])
                    self.assertEqual(len(rows), limits[term["id"]][batch])
                    self.assertTrue(all(row["kind"] == label for row in rows))

    def test_unrecognized_or_inconsistent_is_not_empty_success(self):
        for html in ("<html><input type='password'></html>", FIXTURE + FIXTURE,
                     FIXTURE.replace("2031-04-08", "2031-04-31"), FIXTURE.replace("08:20~10:05", "10:05~08:20"),
                     FIXTURE.replace("<td>示例座位甲</td>", ""), FIXTURE.replace("2031-04-08", "时间未安排")):
            with self.subTest(length=len(html)):
                with self.assertRaises(ExamParseError):
                    parse_exam_table(html)
        with self.assertRaises(ValueError):
            parse_exam_table(FIXTURE, as_of=datetime(2031, 4, 8))

    def test_true_empty_table_is_distinct_and_scripts_are_not_data(self):
        no_rows = FIXTURE[:FIXTURE.index("<tbody>")] + "</table>"
        self.assertEqual(parse_exam_table(no_rows), [])
        inert = FIXTURE.replace("<span>示例课程甲</span>", '<script>throw "not data"</script><span>示例课程甲</span>')
        self.assertEqual(parse_exam_table(inert)[0]["name"], "示例课程甲 & 实验")
