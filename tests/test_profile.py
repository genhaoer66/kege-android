from html import escape
import json
from pathlib import Path
import unittest
import re

from core_py.profile import ProfileParseError, parse_home_profile, parse_profile_table, parse_student_detail

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = (ROOT / "contract/fixtures/profile_synthetic.html").read_text(encoding="utf-8")
GOLDEN = json.loads((ROOT / "contract/golden/profile_synthetic.json").read_text(encoding="utf-8"))
STD_DETAIL_FIXTURE = (ROOT / "contract/fixtures/std_detail_synthetic.html").read_text(encoding="utf-8")
STD_DETAIL_GOLDEN = json.loads((ROOT / "contract/golden/std_detail_synthetic.json").read_text(encoding="utf-8"))


class ProfileTableTest(unittest.TestCase):
    def test_golden_only_contains_display_fields(self):
        result = parse_profile_table(FIXTURE)
        self.assertEqual(result, GOLDEN)
        self.assertEqual(result["sections"][0]["fields"], [
            {"label": "姓名", "value": "示例用户"}, {"label": "状态", "value": "示例启用"},
            {"label": "有效期限", "value": None},
        ])
        self.assertNotIn("FIXTURE-", str(result))

    def test_inert_inline_text_and_blank(self):
        source = FIXTURE.replace("示例用户", "<!--无关--><script>throw 1;</script>示例&nbsp;用户")
        self.assertEqual(parse_profile_table(source.replace("状态:", "状态："))["sections"][0]["fields"][0]["value"], "示例 用户")
        self.assertIsNone(parse_profile_table(FIXTURE.replace("示例用户", " "))["sections"][0]["fields"][0]["value"])

    def test_rejects_login_unknown_partial_ambiguous_and_oversized(self):
        for html in ('<form><input type="password"></form>', FIXTURE + FIXTURE,
                     FIXTURE.replace("名称:", "未知:"), FIXTURE.replace("<td>FIXTURE-NOTE</td>", ""),
                     FIXTURE.replace("示例用户", "x" * 129), FIXTURE.replace("示例用户", "🙂" * 65),
                     "x" * (2 * 1024 * 1024 + 1)):
            with self.assertRaises(ProfileParseError):
                parse_profile_table(html)

    def test_preview_markup_matches_fixture_and_bridge_omits_it(self):
        from bridge.server import local_bridge_index

        html = (ROOT / "web/index.html").read_text(encoding="utf-8")
        lines = [line for line in html.splitlines() if " data-profile-preview>" in line]
        self.assertEqual(len(lines), 1)
        markup = lines[0]
        self.assertIn('<details id="profile-preview"', markup)
        self.assertTrue(markup.endswith("</details>"))
        self.assertNotRegex(markup, r"<(?:input|form|button|a)\b")
        self.assertEqual(re.findall(r"<dt>(.*?)</dt><dd>(.*?)</dd>", markup), [
            (escape(field["label"]), escape(field["value"] or "\u672a\u63d0\u4f9b"))
            for field in GOLDEN["sections"][0]["fields"]
        ])
        self.assertNotIn(b'id="profile-preview"', local_bridge_index())

    def test_student_detail_matches_golden_and_strips_contact_fields(self):
        result = parse_student_detail(STD_DETAIL_FIXTURE)
        self.assertEqual(result, STD_DETAIL_GOLDEN)
        self.assertEqual(result["studentId"], "190000000001")
        self.assertEqual(result["name"], "示例同学")
        self.assertEqual(result["college"], "示例工学院")
        self.assertEqual(result["major"], "示例工程")
        self.assertEqual(result["className"], "2401")
        self.assertEqual(result["enrollDate"], "2024-09-01")
        self.assertEqual(result["graduateDate"], "2028-07-01")
        self.assertNotIn("FIXTURE-", json.dumps(result, ensure_ascii=False))

    def test_home_profile_extracts_name_and_student_id(self):
        html = '<div class="personal-list"><a href="/eams/security/my.action" class="personal-name"> 示例同学(190000000001) </a></div>'
        self.assertEqual(parse_home_profile(html), {"name": "示例同学", "studentId": "190000000001"})
        self.assertIsNone(parse_home_profile("<html><title>教务首页</title></html>"))
