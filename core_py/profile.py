"""按已观察的标签布局离线读取账户表与学籍信息，不返回不必要的字段。"""
from html import unescape
import re

from .html_table import read_matched_table

LABELS = (
    ("名称", "姓名"), ("电子邮件", "创建时间"), ("状态", "修改时间"),
    ("有效期限", "密码过期"), ("备注", "创建人"),
)
DISPLAY_FIELDS = (("姓名", 0, 3), ("状态", 2, 1), ("有效期限", 3, 1))
DETAIL_REQUIRED = ("学号", "姓名", "院系", "专业", "所属班级")
DETAIL_FIELDS = (
    ("学号", "studentId"),
    ("姓名", "name"),
    ("性别", "gender"),
    ("年级", "grade"),
    ("学制", "duration"),
    ("学历层次", "education"),
    ("院系", "college"),
    ("专业", "major"),
    ("所属校区", "campus"),
    ("所属班级", "className"),
    ("学籍状态", "status"),
    ("入校时间", "enrollDate"),
    ("毕业时间", "graduateDate"),
)
_HOME_NAME_RE = re.compile(
    r'<a\b[^>]*\bclass\s*=\s*["\'][^"\']*\bpersonal-name\b[^"\']*["\'][^>]*>([\s\S]*?)</a>',
    re.I,
)
_NAME_ID_RE = re.compile(r"^(.+?)\(([0-9A-Za-z_-]{4,24})\)$")


class ProfileParseError(ValueError):
    """未识别或存在歧义的账户资料表。"""


def _check_display_value(value):
    if len(value.encode("utf-16-le", errors="surrogatepass")) > 256 or any(
        ord(c) < 32 or 127 <= ord(c) <= 159 for c in value
    ):
        raise ProfileParseError("Invalid account display value")
    return value or None


def _matches(rows):
    return len(rows) == len(LABELS) and all(
        len(row) == 4 and row[0].rstrip(":：") == left and row[2].rstrip(":：") == right
        for row, (left, right) in zip(rows, LABELS)
    )


def _extract_detail_pairs(rows):
    pairs = {}
    for row in rows[1:]:
        for idx in (0, 2):
            if idx + 1 < len(row):
                raw_label = row[idx].strip()
                if raw_label.endswith((":", "：")):
                    label = raw_label.rstrip(":：")
                    if label and label not in pairs:
                        pairs[label] = row[idx + 1]
    return pairs


def _matches_detail(rows):
    if len(rows) < 5 or len(rows[0]) != 1 or rows[0][0] != "学籍信息":
        return False
    pairs = _extract_detail_pairs(rows)
    return all(key in pairs for key in DETAIL_REQUIRED)


def parse_profile_table(source):
    rows = read_matched_table(source, _matches, ProfileParseError)
    fields = [
        {"label": label, "value": _check_display_value(rows[row][column])}
        for label, row, column in DISPLAY_FIELDS
    ]
    return {"sections": [{"title": "基本信息", "fields": fields}]}


def parse_student_detail(source):
    rows = read_matched_table(source, _matches_detail, ProfileParseError)
    pairs = _extract_detail_pairs(rows)
    result = {}
    for label, key in DETAIL_FIELDS:
        value = _check_display_value(pairs.get(label, ""))
        if key in ("studentId", "name") and value is None:
            raise ProfileParseError("Missing required student detail field")
        result[key] = value
    return result


def parse_home_profile(source):
    if not isinstance(source, str):
        return None
    match = _HOME_NAME_RE.search(source)
    if not match:
        return None
    text = " ".join(unescape(re.sub(r"<[^>]*>", " ", match.group(1))).split())
    parsed = _NAME_ID_RE.match(text)
    if not parsed:
        return None
    try:
        name = _check_display_value(parsed.group(1).strip())
        student_id = _check_display_value(parsed.group(2).strip())
    except ProfileParseError:
        return None
    if not name or not student_id:
        return None
    return {"name": name, "studentId": student_id}
