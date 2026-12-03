"""Produce the offline samples from the Python parsers."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from core_py.course import parse_course_table
from core_py.exams import parse_exam_table
from core_py.grades import parse_grade_table
from core_py.profile import parse_profile_table, parse_student_detail


def snapshot(source):
    return snapshot_text(source.read_text(encoding="utf-8"))


def snapshot_text(text):
    table = parse_course_table(text)
    fields = ("name", "teachers", "room", "day", "units", "weeks")
    return {
        "unit_count": table.unit_count,
        "courses": [{field: getattr(item, field) for field in fields} for item in table.activities],
    }


def preview():
    return {
        "demo": True, "semester_start": "2026-11-23", "current_week": 1,
        "server_today": "2026-11-23", **snapshot(ROOT / "contract/fixtures/preview.js"),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    fixtures = ROOT / "contract/fixtures"
    cases = [(source, preview() if source.stem == "preview" else snapshot(source))
             for source in sorted(fixtures.glob("*.js"))]
    exam_fixture = fixtures / "exams_synthetic.html"
    exam_as_of = datetime(2031, 4, 8, 2, 5, tzinfo=timezone.utc)
    cases.append((exam_fixture, {"as_of": exam_as_of.isoformat(),
                                 "exams": parse_exam_table(exam_fixture.read_text(encoding="utf-8"), as_of=exam_as_of)}))
    grade_fixture = fixtures / "grades_synthetic.html"
    cases.append((grade_fixture, {"grades": parse_grade_table(grade_fixture.read_text(encoding="utf-8"))}))
    profile_fixture = fixtures / "profile_synthetic.html"
    cases.append((profile_fixture, parse_profile_table(profile_fixture.read_text(encoding="utf-8"))))
    std_detail_fixture = fixtures / "std_detail_synthetic.html"
    cases.append((std_detail_fixture, parse_student_detail(std_detail_fixture.read_text(encoding="utf-8"))))
    for source, value in cases:
        target = ROOT / "contract/golden" / (source.stem + ".json")
        text = json.dumps(value, ensure_ascii=False, indent=2) + "\n"
        if args.check:
            if not target.is_file() or target.read_text(encoding="utf-8") != text:
                sys.exit("Golden does not match Python parser: " + target.name)
            print("Golden matches Python parser: " + target.name)
        else:
            target.write_text(text, encoding="utf-8")
