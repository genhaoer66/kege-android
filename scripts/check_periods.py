"""Validate the local timetable-unit to daily-big-period mapping."""
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
PERIODS_PATH = ROOT / "web/data/periods.json"
PREVIEW_PATH = ROOT / "contract/golden/preview.json"
TIME_RE = re.compile(r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
EXPECTED_CAMPUSES = {"south": "南校区", "north": "北校区"}
EXPECTED_SCHEDULE_ROW_COUNT = 11
EXPECTED_DAILY_ROWS = {1, 2, 3, 6, 9, 11}
EXPECTED_BIG_ROWS = {1: 4, 2: 5, 3: 7, 4: 8, 5: 10}
EXPECTED_LABELS = {1: "第一大节", 2: "第二大节", 3: "第三大节", 4: "第四大节", 5: "第五大节"}


def minute_of_day(value):
    if not isinstance(value, str) or not TIME_RE.match(value):
        raise ValueError("时刻必须符合 HH:MM")
    hour, minute = value.split(":")
    return int(hour) * 60 + int(minute)


def validate_periods(data, timetable_unit_count):
    if not isinstance(data, dict) or data.get("unitCount") != timetable_unit_count:
        raise ValueError("作息节次数与课表 unit_count 不一致")
    if not isinstance(timetable_unit_count, int) or timetable_unit_count != 10:
        raise ValueError("课表 unit_count 必须为 10 个教学节次")
    if data.get("scheduleRowCount") != EXPECTED_SCHEDULE_ROW_COUNT:
        raise ValueError("scheduleRowCount 必须为 11，与教学节次数分离")
    campuses = data.get("campuses")
    if not isinstance(campuses, dict) or set(campuses) != set(EXPECTED_CAMPUSES):
        raise ValueError("必须且只能包含 south 与 north 两个校区")

    for key, expected_name in EXPECTED_CAMPUSES.items():
        campus = campuses[key]
        expected_season = "夏季" if key == "south" else "冬季"
        if campus.get("name") != expected_name or campus.get("season") != expected_season or not campus.get("note"):
            raise ValueError("校区、季节或图中备注缺失：{}".format(key))
        rows = campus.get("scheduleRows")
        if not isinstance(rows, list) or len(rows) != EXPECTED_SCHEDULE_ROW_COUNT:
            raise ValueError("作息表原图行必须为 11 行：{}".format(key))

        for season in ("summer", "winter"):
            previous_start = -1
            previous_end = -1
            for index, row in enumerate(rows):
                season_times = row.get("seasonTimes")
                if not isinstance(season_times, dict) or set(season_times) != {"summer", "winter"}:
                    raise ValueError("原图夏冬时刻缺失：{}".format(key))
                pair = season_times[season]
                start = minute_of_day(pair.get("start"))
                if start <= previous_start or start < previous_end:
                    raise ValueError("原图夏冬时刻倒退或重叠：{}".format(key))
                end_value = pair.get("end")
                if end_value is None:
                    if index != EXPECTED_SCHEDULE_ROW_COUNT - 1 or row.get("kind") != "point" or row.get("label") != "熄灯":
                        raise ValueError("仅末行熄灯时点可没有结束时刻：{}".format(key))
                    previous_end = start
                else:
                    end = minute_of_day(end_value)
                    if end <= start:
                        raise ValueError("原图时段起止无效：{}".format(key))
                    previous_end = end
                previous_start = start

        for expected_row, row in enumerate(rows, 1):
            if row.get("row") != expected_row:
                raise ValueError("作息表原图行号不连续：{}".format(key))
            expected_category = "daily_routine" if expected_row in EXPECTED_DAILY_ROWS else "teaching_big_period"
            if row.get("category") != expected_category:
                raise ValueError("作息行日常/教学类别错误：{} row {}".format(key, expected_row))
        selected_season = "summer" if expected_season == "夏季" else "winter"
        big_periods = campus.get("bigPeriods")
        if not isinstance(big_periods, list) or len(big_periods) != 5:
            raise ValueError("必须有五个教学大节：{}".format(key))
        for number, big in enumerate(big_periods, 1):
            units = [2 * (number - 1), 2 * (number - 1) + 1]
            row = rows[EXPECTED_BIG_ROWS[number] - 1]
            if (big.get("bigPeriod") != number or big.get("label") != EXPECTED_LABELS[number] or
                    big.get("units") != units or big.get("seasonTimes") != row.get("seasonTimes")):
                raise ValueError("大节编号、节次映射或原图时刻不一致：{}".format(key))
            pair = big["seasonTimes"][selected_season]
            minute_of_day(pair.get("start"))
            minute_of_day(pair.get("end"))
        periods = campus.get("periods")
        if not isinstance(periods, list) or len(periods) != timetable_unit_count:
            raise ValueError("教学节次映射数量与 unit_count 不一致：{}".format(key))
        for unit, period in enumerate(periods):
            if period.get("unit") != unit or period.get("section") != unit + 1:
                raise ValueError("教学节次索引不连续：{}".format(key))
            big = next(item for item in big_periods if unit in item["units"])
            selected = big["seasonTimes"][selected_season]
            if (period.get("majorSection") != big["bigPeriod"] or period.get("start") != selected["start"] or
                    period.get("end") != selected["end"] or period.get("seasonTimes") != big["seasonTimes"]):
                raise ValueError("教学节次必须复用所属大节时刻：{}".format(key))
    return True


def main():
    data = json.loads(PERIODS_PATH.read_text(encoding="utf-8"))
    timetable = json.loads(PREVIEW_PATH.read_text(encoding="utf-8"))
    validate_periods(data, timetable.get("unit_count"))
    print("PASS periods data: 2 campuses, 11 source rows (including daily routine), 5 teaching big periods mapped to 10 units, unitCount {}".format(
        timetable["unit_count"]))


if __name__ == "__main__":
    main()
