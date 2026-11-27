"""Read one known HTML table as inert text for offline parsers."""

from dataclasses import dataclass, field
from html.parser import HTMLParser

MAX_HTML = 2 * 1024 * 1024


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


class _KnownTableParser(HTMLParser):
    def __init__(self, matches_table):
        super().__init__(convert_charrefs=True)
        self.matches_table = matches_table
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
            if self.matches_table(current.rows):
                self.matches.append(current.rows)
        elif tag == "tr":
            current.end_row()
        elif tag in ("th", "td"):
            current.end_cell()

    def handle_data(self, data):
        if self.stack and self.stack[-1].cell is not None and self.hidden_text is None:
            self.stack[-1].cell.append(data)


def read_matched_table(source, matches_table, error_type):
    """Read a single inert table selected by its structural row pattern."""
    if not isinstance(source, str) or len(source) > MAX_HTML:
        raise error_type("Unsupported HTML input")
    parser = _KnownTableParser(matches_table)
    parser.feed(source)
    parser.close()
    if len(parser.matches) != 1:
        raise error_type("Expected exactly one known result table")
    return parser.matches[0]


def read_known_rows(source, columns, error_type):
    """Select by header and return only the data rows."""
    return read_matched_table(source, lambda rows: bool(rows) and rows[0] == columns, error_type)[1:]
