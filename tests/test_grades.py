import json
from pathlib import Path
import unittest

from core_py.grades import GradeNotPublished, GradeParseError, parse_grade_table

ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT / "contract/fixtures/grades_synthetic.html").read_text(encoding="utf-8")
GOLDEN = json.loads((ROOT / "contract/golden/grades_synthetic.json").read_text(encoding="utf-8"))["grades"]


class GradeTableTest(unittest.TestCase):
    def test_golden_keeps_attempts_and_source_values_but_not_ids(self):
        rows = parse_grade_table(SOURCE)
        self.assertEqual(rows, GOLDEN)
        self.assertTrue(all(set(row) == {"semester", "name", "kind", "credits", "overall", "final", "gpa"}
                            for row in rows))
        self.assertEqual(rows[0]["name"], rows[1]["name"])
        self.assertNotEqual(rows[0]["semester"], rows[1]["semester"])
        self.assertEqual((rows[0]["overall"], rows[0]["final"]), ("51", "不及格"))
        self.assertEqual((rows[2]["overall"], rows[2]["final"], rows[2]["gpa"]), (None, "合格", "0"))

    def test_preserves_attempts_even_when_the_displayed_term_and_name_match(self):
        rows = parse_grade_table(SOURCE.replace("2032-2033 1", "2032-2033 2"))
        self.assertEqual(rows[0]["semester"], rows[1]["semester"])
        self.assertNotEqual(rows[0]["final"], rows[1]["final"])
        self.assertEqual(len(rows), len(GOLDEN))

    def test_inert_markup_and_empty_result(self):
        noisy = SOURCE.replace("<span>虚构基础课</span>",
                               "<!--伪成绩--><script>not executed</script>"
                               "<style>.x{color:red}</style><table><tr><td>旁表</td></tr></table>"
                               "<span title='含大于号 >'>虚构基础课</span>", 1)
        self.assertEqual(parse_grade_table(noisy), GOLDEN)
        self.assertEqual(parse_grade_table(SOURCE.split("<tbody>")[0] + "</table>"), [])

    def test_unknown_login_or_corrupt_rows_are_not_empty_results(self):
        variants = ["<form><input type='password'></form>", SOURCE * 2,
                    SOURCE.replace("<th>最终</th>", "<th>未识别</th>"),
                    SOURCE.replace("2032-2033 1", "2032-2034 1"),
                    SOURCE.replace("2032-2033 1", "2032-2033 9"),
                    SOURCE.replace("<td>3.20</td>", "<td>—</td>"),
                    SOURCE.replace("<td>2.50</td>", "<td>非学分</td>"),
                    SOURCE.replace("<td>B+</td>", "<td>未知&#64;值</td>"),
                    SOURCE.replace("<td>0.00</td>", ""),
                    SOURCE.split("<tbody>")[0] + '<tr><td colspan="9">未知空态</td></tr></table>',
                    "x" * (2 * 1024 * 1024 + 1)]
        for i, bad in enumerate(variants):
            with self.subTest(case=i), self.assertRaises(GradeParseError):
                parse_grade_table(bad)

    def test_restricted_table_requires_exact_single_header_and_no_data(self):
        limited = (ROOT / "contract/fixtures/grades_not_published_synthetic.html").read_text(encoding="utf-8")
        with self.assertRaises(GradeNotPublished) as known:
            parse_grade_table(limited)
        self.assertEqual(known.exception.code, "GRADE_NOT_PUBLISHED")
        empty = SOURCE.split("<tbody>")[0] + "</table>"
        for bad in (limited + "<table></table>", limited.replace("<th>学分</th>", "<td>学分</td>"),
                    limited.replace("</tbody>", "<tr></tr></tbody>"),
                    limited.replace("</tbody>", "<td>synthetic</td></tbody>"),
                    limited.replace("</tbody>", "<tr><td>synthetic</td></tr></tbody>"),
                    limited.replace("学分", "unknown"), empty.replace("<th>最终</th>", "<td>最终</td>")):
            with self.assertRaises(GradeParseError) as rejected:
                parse_grade_table(bad)
            self.assertNotIsInstance(rejected.exception, GradeNotPublished)
