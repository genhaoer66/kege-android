"""Parse the known exam-result table from HTML text, without network or JS."""

from datetime import date, datetime, time, timedelta, timezone
import re

from .html_table import read_known_rows


EXAM_COLUMNS = (
    "课程序号", "课程名称", "考试类别", "考试日期", "考试安排",
    "考试地点", "考场座位号", "考试情况", "其它说明",
)
CHINA_TIME = timezone(timedelta(hours=8))
PENDING = "时间未安排"


class ExamParseError(ValueError):
    """Unrecognized or inconsistent exam table; do not treat it as no exams."""


def parse_exam_table(source, *, as_of=None):
    """Extract rows; optional aware clock classifies scheduled rows as finished.

    Pass the exam content frame, not the browser's wrapper or a login page.
    Identifiers, seats, and free-form notes are not part of the returned data.
    """
    if as_of is not None and (not isinstance(as_of, datetime) or as_of.utcoffset() is None):
        raise ValueError("as_of must be a timezone-aware datetime")
    items = []
    for row in read_known_rows(source, EXAM_COLUMNS, ExamParseError):
        if len(row) != len(EXAM_COLUMNS) or not row[1] or not row[2]:
            raise ExamParseError("Malformed exam result row")
        raw_date, raw_time = row[3:5]
        exam_date = start = end = room = None
        if raw_date == raw_time == PENDING:
            status = "pending"
        else:
            hours = re.fullmatch(r"(\d{2}:\d{2})\s*~\s*(\d{2}:\d{2})", raw_time, re.ASCII)
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw_date, re.ASCII) or not hours:
                raise ExamParseError("Unrecognized exam date or time")
            start, end = hours.groups()
            try:
                day = date.fromisoformat(raw_date)
                starts, ends = time.fromisoformat(start), time.fromisoformat(end)
                if starts >= ends:
                    raise ValueError
            except ValueError:
                raise ExamParseError("Invalid exam date or time") from None
            exam_date = day.isoformat()
            room = row[5] or None
            ends_at = datetime.combine(day, ends, tzinfo=CHINA_TIME)
            status = "finished" if as_of is not None and as_of >= ends_at else "scheduled"
        items.append({"name": row[1], "kind": row[2], "date": exam_date, "start": start,
                      "end": end, "room": room, "status": status, "source_status": row[7] or None})
    return items
