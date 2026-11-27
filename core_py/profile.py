"""按已观察的标签布局离线读取账户表，不返回不必要的字段。"""
from .html_table import read_matched_table

LABELS = (
    ("名称", "姓名"), ("电子邮件", "创建时间"), ("状态", "修改时间"),
    ("有效期限", "密码过期"), ("备注", "创建人"),
)
DISPLAY_FIELDS = (("姓名", 0, 3), ("状态", 2, 1), ("有效期限", 3, 1))


class ProfileParseError(ValueError):
    """未识别或存在歧义的账户资料表。"""


def _matches(rows):
    return len(rows) == len(LABELS) and all(
        len(row) == 4 and row[0].rstrip(":：") == left and row[2].rstrip(":：") == right
        for row, (left, right) in zip(rows, LABELS)
    )


def parse_profile_table(source):
    rows = read_matched_table(source, _matches, ProfileParseError)
    fields = []
    for label, row, column in DISPLAY_FIELDS:
        value = rows[row][column]
        if len(value.encode("utf-16-le", errors="surrogatepass")) > 256 or any(
            ord(c) < 32 or 127 <= ord(c) <= 159 for c in value
        ):
            raise ProfileParseError("Invalid account display value")
        fields.append({"label": label, "value": value or None})
    return {"sections": [{"title": "基本信息", "fields": fields}]}
