"""Regression checks for full-term queries without making a network request."""
from types import SimpleNamespace
import unittest
from unittest.mock import Mock

from core_py.course import CourseError, fetch_course_table, fetch_ids_candidates


class CourseRequestTest(unittest.TestCase):
    def test_duplicate_login_form_ids_and_captcha_marker(self):
        from core_py.login_page import parse_login_page

        forms = (
            "<form><input id='cllt' value='fidoLogin'></form>"
            "<form><input id='cllt' value='smsLogin'></form>"
            "<form><input id='cllt' value='userNameLogin'>"
            "<input id='execution' value='sample-execution'>"
            "<input id='pwdEncryptSalt' value='0123456789abcdef'></form>"
            "<form><input id='cllt' value='qrLogin'></form>"
        )
        params, captcha = parse_login_page(forms + "<img id='captchaImg'>")
        self.assertEqual(params["cllt"], "userNameLogin")
        self.assertEqual(params["dllt"], "generalLogin")
        self.assertEqual(params["execution"], "sample-execution")
        self.assertFalse(captcha)
        _, captcha = parse_login_page(forms + "<img id='captchaImg' src='/fixture.svg'>")
        self.assertTrue(captcha)

    def test_full_term_form_uses_record_from_page(self):
        html = 'bg.form.addInput(form,"ids","101"); bg.form.addInput(form,"ids","102");'
        self.assertEqual(fetch_ids_candidates(html), [("std", "101"), ("other", "102")])
        upstream = Mock(return_value=SimpleNamespace(status_code=200, text="var unitCount = 8;",
                                                      apparent_encoding="utf-8"))
        client = SimpleNamespace(config=SimpleNamespace(eams_base="http://127.0.0.1:8766", http_timeout=60),
                                 session=SimpleNamespace(post=upstream))
        _, record = fetch_ids_candidates(html)[0]
        self.assertEqual(fetch_course_table(client, "sample-term", record), "var unitCount = 8;")
        self.assertEqual(upstream.call_args.kwargs["data"], {
            "ignoreHead": "1", "setting.kind": "std", "startWeek": "",
            "semester.id": "sample-term", "ids": "101",
        })

    def test_throttle_response_is_not_a_timetable(self):
        upstream = Mock(return_value=SimpleNamespace(status_code=200, text="\u8fc7\u5feb\u70b9\u51fb",
                                                      apparent_encoding="utf-8"))
        client = SimpleNamespace(config=SimpleNamespace(eams_base="http://127.0.0.1:8766", http_timeout=60),
                                 session=SimpleNamespace(post=upstream))
        with self.assertRaises(CourseError):
            fetch_course_table(client, "sample-term", "101")
        upstream.assert_called_once()

    def test_hardened_task_activity_parser_matches_edge_cases(self):
        from core_py.course import parse_course_table

        sample = "\n".join([
            "var unitCount = 10;",
            "var teachers = [{id:1,name:'示例教师甲'}];",
            "var activity = new TaskActivity(actTeacherId.join(','), actTeacherName.join(','),",
            " 'c1', '大学英语(二)'+periodInfo+'(01)', '', '北一 201', '01100');",
            "index = 0*unitCount+0;",
            "index = 0*unitCount+1;",
            "index = 0*unitCount+4;",
            "index = 0*unitCount+5;",
            "var activity2 = new TaskActivity('', '张老师, 李老师', 'c2', '高等数学(A)', '', '南二 102', '01000');",
            "index = 1*unitCount+2;",
            "index = 1*unitCount+3;",
            "var activity3 = new TaskActivity('', '张老师, 李老师', 'c2', '高等数学(A)', '', '南二 102', '00100');",
            "index = 1*unitCount+2;",
            "index = 1*unitCount+3;",
        ])
        table = parse_course_table(sample)
        self.assertEqual(
            [(a.name, a.teachers, a.room, a.day, a.units, a.weeks) for a in table.activities],
            [
                ("大学英语(二)", "示例教师甲", "北一 201", 0, [0, 1], [1, 2]),
                ("大学英语(二)", "示例教师甲", "北一 201", 0, [4, 5], [1, 2]),
                ("高等数学(A)", "张老师、李老师", "南二 102", 1, [2, 3], [1, 2]),
            ],
        )
