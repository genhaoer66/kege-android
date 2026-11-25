"""Parse the known grade result table without network, rendering, or ranking."""
import re

from .html_table import read_known_rows

GRADE_COLUMNS = (
    "学年学期", "课程代码", "课程序号", "课程名称", "课程类别",
    "学分", "总评成绩", "最终", "绩点",
)
SEMESTER = re.compile(r"([0-9]{4})-([0-9]{4}) [12]")
DECIMAL = re.compile(r"[0-9]{1,3}(?:\.[0-9]{1,6})?")
GRADE_LABEL = re.compile(r"[A-F][+-]?|[\u3400-\u9fff]{1,12}")


class GradeParseError(ValueError):
    """Unrecognized or inconsistent grade result, not an empty result."""


def _valid_grade(value):
    return not value or DECIMAL.fullmatch(value) or GRADE_LABEL.fullmatch(value)


def parse_grade_table(source):
    """Read rows in order. Keep display text and separate attempts; omit IDs."""
    results = []
    for row in read_known_rows(source, GRADE_COLUMNS, GradeParseError):
        if len(row) != len(GRADE_COLUMNS):
            raise GradeParseError("Malformed grade result row")
        semester, _, _, name, kind, credits, overall, final, gpa = row
        years = SEMESTER.fullmatch(semester)
        if (not years or int(years[1]) < 1 or int(years[2]) != int(years[1]) + 1
                or not name or not DECIMAL.fullmatch(credits) or not DECIMAL.fullmatch(gpa)
                or not _valid_grade(overall) or not _valid_grade(final)):
            raise GradeParseError("Malformed grade result row")
        results.append({"semester": semester, "name": name, "kind": kind or None,
                        "credits": credits, "overall": overall or None, "final": final or None,
                        "gpa": gpa})
    return results
