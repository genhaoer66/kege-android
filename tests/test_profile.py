import json
from pathlib import Path
import unittest

from core_py.profile import parse_profile_table, ProfileParseError

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = (ROOT / "contract/fixtures/profile_synthetic.html").read_text(encoding="utf-8")
GOLDEN = json.loads((ROOT / "contract/golden/profile_synthetic.json").read_text(encoding="utf-8"))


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
