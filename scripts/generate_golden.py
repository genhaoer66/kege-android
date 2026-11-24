"""Produce the offline sample from the Python parser and its public field allowlist."""
import argparse
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from core_py.course import parse_course_table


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
    for source in sorted(fixtures.glob("*.js")):
        target = ROOT / "contract/golden" / (source.stem + ".json")
        value = preview() if source.stem == "preview" else snapshot(source)
        text = json.dumps(value, ensure_ascii=False, indent=2) + "\n"
        if args.check:
            if not target.is_file() or target.read_text(encoding="utf-8") != text:
                sys.exit("Golden does not match Python parser: " + target.name)
            print("Golden matches Python parser: " + target.name)
        else:
            target.write_text(text, encoding="utf-8")
