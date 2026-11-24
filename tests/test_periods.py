"""验证本地作息表连续、时刻有效并与每日节次数一致。"""
import json
from unittest import TestCase

from scripts.check_periods import PERIODS_PATH, PREVIEW_PATH, validate_periods


class PeriodsValidationTest(TestCase):
    def setUp(self):
        self.data = json.loads(PERIODS_PATH.read_text(encoding="utf-8"))
        timetable = json.loads(PREVIEW_PATH.read_text(encoding="utf-8"))
        self.unit_count = timetable["unit_count"]

    def test_transcribed_schedules_match_unit_count(self):
        self.assertTrue(validate_periods(self.data, self.unit_count))
        self.assertEqual(list(self.data["campuses"]), ["south", "north"])
        self.assertEqual(self.data["campuses"]["south"]["periods"][-1]["end"], None)

    def test_rejects_non_continuous_sections(self):
        self.data["campuses"]["south"]["periods"][3]["section"] = 8
        with self.assertRaisesRegex(ValueError, "不连续"):
            validate_periods(self.data, self.unit_count)

    def test_rejects_time_regression_or_overlap(self):
        self.data["campuses"]["north"]["periods"][3]["start"] = "07:30"
        with self.assertRaisesRegex(ValueError, "递增|重叠"):
            validate_periods(self.data, self.unit_count)

    def test_rejects_unit_count_mismatch(self):
        with self.assertRaisesRegex(ValueError, "unit_count"):
            validate_periods(self.data, self.unit_count - 1)

    def test_summer_and_winter_source_times_are_both_checked(self):
        self.data["campuses"]["north"]["periods"][6]["seasonTimes"]["winter"]["start"] = "13:30"
        with self.assertRaisesRegex(ValueError, "regress or overlap"):
            validate_periods(self.data, self.unit_count)

    def test_only_terminal_lights_out_may_be_a_point(self):
        self.data["campuses"]["south"]["periods"][4]["end"] = None
        with self.assertRaises(ValueError):
            validate_periods(self.data, self.unit_count)
