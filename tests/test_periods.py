"""作息表映射与原图时刻校验。"""
import json
from unittest import TestCase

from scripts.check_periods import PERIODS_PATH, PREVIEW_PATH, validate_periods


class PeriodsValidationTest(TestCase):
    def setUp(self):
        self.data = json.loads(PERIODS_PATH.read_text(encoding="utf-8"))
        self.unit_count = json.loads(PREVIEW_PATH.read_text(encoding="utf-8"))["unit_count"]

    def test_transcribed_schedules_match_unit_count(self):
        self.assertTrue(validate_periods(self.data, self.unit_count))
        self.assertEqual(list(self.data["campuses"]), ["south", "north"])
        self.assertEqual(self.data["campuses"]["south"]["scheduleRows"][-1]["seasonTimes"]["summer"]["end"], None)
        self.assertEqual(self.data["campuses"]["south"]["periods"][0]["start"], "08:00")
        self.assertEqual(self.data["unitCount"], 10)
        self.assertEqual(self.data["scheduleRowCount"], 11)
        self.assertEqual(len(self.data["campuses"]["south"]["scheduleRows"]), 11)
        self.assertEqual(len(self.data["campuses"]["south"]["periods"]), 10)
        self.assertEqual(self.data["campuses"]["south"]["scheduleRows"][0]["category"], "daily_routine")
        self.assertEqual(self.data["campuses"]["south"]["scheduleRows"][10]["category"], "daily_routine")

    def test_rejects_source_row_count_and_category_mismatch(self):
        self.data["scheduleRowCount"] = 10
        with self.assertRaisesRegex(ValueError, "scheduleRowCount"):
            validate_periods(self.data, self.unit_count)
        self.data["scheduleRowCount"] = 11
        self.data["campuses"]["south"]["scheduleRows"][10]["category"] = "teaching_big_period"
        with self.assertRaisesRegex(ValueError, "类别"):
            validate_periods(self.data, self.unit_count)

    def test_rejects_non_continuous_source_rows(self):
        self.data["campuses"]["south"]["scheduleRows"][0]["row"] = 2
        with self.assertRaisesRegex(ValueError, "行号不连续"):
            validate_periods(self.data, self.unit_count)

    def test_rejects_time_regression_or_overlap(self):
        self.data["campuses"]["north"]["scheduleRows"][3]["seasonTimes"]["winter"]["start"] = "07:30"
        with self.assertRaisesRegex(ValueError, "倒退或重叠"):
            validate_periods(self.data, self.unit_count)

    def test_rejects_unit_count_mismatch(self):
        with self.assertRaisesRegex(ValueError, "unit_count"):
            validate_periods(self.data, self.unit_count - 1)

    def test_summer_and_winter_source_times_are_both_checked(self):
        self.data["campuses"]["north"]["scheduleRows"][6]["seasonTimes"]["winter"]["start"] = "13:30"
        with self.assertRaisesRegex(ValueError, "倒退或重叠"):
            validate_periods(self.data, self.unit_count)

    def test_only_terminal_lights_out_may_be_a_point(self):
        self.data["campuses"]["south"]["scheduleRows"][4]["seasonTimes"]["summer"]["end"] = None
        with self.assertRaises(ValueError):
            validate_periods(self.data, self.unit_count)

    def test_rejects_split_or_invented_unit_times(self):
        self.data["campuses"]["south"]["periods"][1]["end"] = "09:40"
        with self.assertRaises(ValueError):
            validate_periods(self.data, self.unit_count)

    def test_checks_big_period_unit_mapping_and_times(self):
        self.data["campuses"]["south"]["bigPeriods"][0]["units"] = [1, 2]
        with self.assertRaises(ValueError):
            validate_periods(self.data, self.unit_count)
