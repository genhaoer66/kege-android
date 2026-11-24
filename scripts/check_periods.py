"""Validate the local campus schedules against the timetable unit count."""
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
PERIODS_PATH = ROOT / "web/data/periods.json"
PREVIEW_PATH = ROOT / "contract/golden/preview.json"
TIME_RE = re.compile(r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
EXPECTED_CAMPUSES = {"south": "南校区", "north": "北校区"}


def minute_of_day(value):
    if not isinstance(value, str) or not TIME_RE.match(value):
        raise ValueError("时刻必须符合 HH:MM")
    hour, minute = value.split(":")
    return int(hour) * 60 + int(minute)


def validate_periods(data, timetable_unit_count):
    if not isinstance(data, dict) or data.get("unitCount") != timetable_unit_count:
        raise ValueError("作息节次数与课表 unit_count 不一致")
    if not isinstance(timetable_unit_count, int) or timetable_unit_count <= 0:
        raise ValueError("课表 unit_count 必须为正整数")
    campuses = data.get("campuses")
    if not isinstance(campuses, dict) or set(campuses) != set(EXPECTED_CAMPUSES):
        raise ValueError("必须且只能包含 south 与 north 两个校区")

    for key, expected_name in EXPECTED_CAMPUSES.items():
        campus = campuses[key]
        expected_season = "\u590f\u5b63" if key == "south" else "\u51ac\u5b63"
        if (campus.get("name") != expected_name or campus.get("season") != expected_season or
                not campus.get("note")):
            raise ValueError("Campus name, season, or source note is missing: {}".format(key))
        periods = campus.get("periods")
        if not isinstance(periods, list) or len(periods) != timetable_unit_count:
            raise ValueError("校区节次数与课表 unit_count 不一致：{}".format(key))

        for season in ("summer", "winter"):
            previous_season_start = -1
            previous_season_end = -1
            for index, period in enumerate(periods):
                season_times = period.get("seasonTimes")
                if not isinstance(season_times, dict) or set(season_times) != {"summer", "winter"}:
                    raise ValueError("Season source times are missing: {}".format(key))
                time_pair = season_times[season]
                season_start = minute_of_day(time_pair.get("start"))
                if season_start <= previous_season_start or season_start < previous_season_end:
                    raise ValueError("Season times regress or overlap: {}".format(key))
                season_end_value = time_pair.get("end")
                if season_end_value is None:
                    if index != timetable_unit_count - 1 or period.get("kind") != "point":
                        raise ValueError("Only the final point event may omit an end time: {}".format(key))
                    previous_season_end = season_start
                else:
                    season_end = minute_of_day(season_end_value)
                    if season_end <= season_start:
                        raise ValueError("Season interval is invalid: {}".format(key))
                    previous_season_end = season_end
                previous_season_start = season_start

        previous_start = -1
        previous_end = -1
        for expected_section, period in enumerate(periods, 1):
            if period.get("section") != expected_section:
                raise ValueError("节次不连续：{}".format(key))
            start = minute_of_day(period.get("start"))
            if start <= previous_start or start < previous_end:
                raise ValueError("时刻未递增或时段重叠：{}".format(key))
            selected_season = "summer" if campus.get("season") == "\u590f\u5b63" else "winter"
            if period["seasonTimes"][selected_season] != {"start": period.get("start"), "end": period.get("end")}:
                raise ValueError("Campus time differs from its configured season: {}".format(key))
            end_value = period.get("end")
            if end_value is None:
                if (expected_section != timetable_unit_count or period.get("kind") != "point" or
                        period.get("label") != "熄灯"):
                    raise ValueError("仅末节熄灯时点可没有结束时刻：{}".format(key))
                previous_end = start
            else:
                end = minute_of_day(end_value)
                if end <= start or period.get("kind") == "point":
                    raise ValueError("区间时段必须有递增的起止时刻：{}".format(key))
                previous_end = end
            previous_start = start
    return True


def main():
    data = json.loads(PERIODS_PATH.read_text(encoding="utf-8"))
    timetable = json.loads(PREVIEW_PATH.read_text(encoding="utf-8"))
    validate_periods(data, timetable.get("unit_count"))
    print("PASS periods data: 2 campuses, continuous sections, increasing times, unitCount {}".format(
        timetable["unit_count"]))


if __name__ == "__main__":
    main()
