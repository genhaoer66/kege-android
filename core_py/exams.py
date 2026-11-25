"""Parse the known exam-result table from HTML text, without network or JS."""

from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from html.parser import HTMLParser
import re


EXAM_COLUMNS = (
    "课程序号", "课程名称", "考试类别", "考试日期", "考试安排",
    "考试地点", "考场座位号", "考试情况", "其它说明",
)
MAX_HTML = 2 * 1024 * 1024
CHINA_TIME = timezone(timedelta(hours=8))
PENDING = "时间未安排"


class ExamParseError(ValueError):
    """Unrecognized or inconsistent exam table; do not treat it as no exams."""


@dataclass
class _Table:
    rows: list = field(default_factory=list)
    row: object = None
    cell: object = None

    def end_cell(self):
        if self.cell is not None:
            self.row.append(" ".join("".join(self.cell).split()))
            self.cell = None

    def end_row(self):
        self.end_cell()
        if self.row is not None:
            if self.row:
                self.rows.append(tuple(self.row))
            self.row = None


class _ExamTableParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.matches = []
        self.hidden_text = None

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style"):
            self.hidden_text = tag
        elif tag == "table":
            self.stack.append(_Table())
        elif self.stack:
            current = self.stack[-1]
            if tag == "tr":
                current.end_row()
                current.row = []
            elif tag in ("td", "th") and current.row is not None:
                current.end_cell()
                current.cell = []
            elif tag == "br" and current.cell is not None:
                current.cell.append(" ")

    def handle_endtag(self, tag):
        if tag == self.hidden_text:
            self.hidden_text = None
        if not self.stack:
            return
        current = self.stack[-1]
        if tag == "table":
            current.end_row()
            self.stack.pop()
            if current.rows and current.rows[0] == EXAM_COLUMNS:
                self.matches.append(current.rows[1:])
        elif tag == "tr":
            current.end_row()
        elif tag in ("th", "td"):
            current.end_cell()

    def handle_data(self, data):
        if self.stack and self.stack[-1].cell is not None and self.hidden_text is None:
            self.stack[-1].cell.append(data)


def parse_exam_table(source, *, as_of=None):
    """Extract rows; optional aware clock classifies scheduled rows as finished.

    Pass the exam content frame, not the browser's wrapper or a login page.
    Identifiers, seats, and free-form notes are not part of the returned data.
    """
    if not isinstance(source, str) or len(source) > MAX_HTML:
        raise ExamParseError("Unsupported exam HTML")
    if as_of is not None and (not isinstance(as_of, datetime) or as_of.utcoffset() is None):
        raise ValueError("as_of must be a timezone-aware datetime")
    parser = _ExamTableParser()
    parser.feed(source)
    parser.close()
    if len(parser.matches) != 1:
        raise ExamParseError("Expected exactly one known exam result table")

    items = []
    for row in parser.matches[0]:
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
