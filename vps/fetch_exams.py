"""Fetch only the current term, using an operator-provisioned EAMS session."""
import json
import os
from pathlib import Path
import re
import tempfile
import time
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import urlsplit

from core_py.exams import parse_exam_table

ENTRY = "/eams/stdExamTable.action"
RESULT = "/eams/stdExamTable!examTable.action"
TARGET = Path(__file__).resolve().parent / "data" / "exams.json"
FIELDS = ("name", "kind", "date", "start", "end", "room", "status")
MAX_BYTES = 2 * 1024 * 1024


class FetchError(ValueError):
    pass


def check_page(source):
    if any(marker in source for marker in ("请不要过快点击", "没有权限")) or re.search(
        r'<input\b[^>]*\btype\s*=\s*["\']?password\b|<form\b[^>]*(?:loginForm|casLoginForm)', source, re.I
    ):
        raise FetchError("School session unavailable or access refused")


class ExamForm(HTMLParser):
    def __init__(self):
        super().__init__()
        self.selects = {}
        self.terms = []
        self.select = None
        self.option = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        name = a.get("name")
        if tag == "input" and name == "semester.id" and a.get("type") == "hidden":
            self.terms.append(a.get("value"))
        if tag == "select":
            self.select = name if name in ("examBatch.id", "project.id") else None
            if self.select:
                if self.select in self.selects:
                    raise FetchError("Ambiguous exam selector")
                self.selects[self.select] = []
        if tag == "option" and self.select:
            self.end_option()
            self.option = [a.get("value"), "", "disabled" in a]

    def handle_data(self, data):
        if self.option is not None:
            self.option[1] += data

    def end_option(self):
        if self.option is not None and self.select:
            value, label, disabled = self.option
            if not disabled and value:
                if not re.fullmatch(r"[0-9]+", value) or not label.strip():
                    raise FetchError("Unknown exam selector format")
                self.selects[self.select].append((value, label.strip()))
        self.option = None

    def handle_endtag(self, tag):
        if tag in ("option", "select"):
            self.end_option()
        if tag == "select":
            self.select = None


def parse_batches(source):
    check_page(source)
    form = ExamForm()
    form.feed(source)
    form.close()
    batches = form.selects.get("examBatch.id", [])
    if (not batches or len({key for key, _ in batches}) != len(batches)
            or not form.selects.get("project.id") or len(form.terms) != 1
            or not re.fullmatch(r"[0-9]+", form.terms[0] or "")):
        raise FetchError("Unknown exam form structure")
    return batches


class SchoolGet:
    def __init__(self, session, origin, *, clock=time.monotonic, sleep=time.sleep):
        self.session, self.origin = session, origin
        self.clock, self.sleep, self.last = clock, sleep, None

    def __call__(self, path, params=None):
        if path not in (ENTRY, RESULT):
            raise FetchError("Invalid school request")
        while self.last is not None:
            delay = 3 - (self.clock() - self.last)
            if delay <= 0:
                break
            self.sleep(delay)
        self.last = self.clock()
        with self.session.get(self.origin + path, params=params, timeout=60,
                              allow_redirects=False, stream=True) as reply:
            if reply.status_code != 200:
                raise FetchError("School request did not succeed")
            raw = bytearray()
            for chunk in reply.iter_content(65536):
                raw.extend(chunk)
                if len(raw) > MAX_BYTES:
                    raise FetchError("School page exceeds size limit")
        source = raw.decode("utf-8-sig")
        check_page(source)
        return source


def atomic_write(target, snapshot):
    payload = json.dumps(snapshot, ensure_ascii=False, allow_nan=False).encode("utf-8")
    if len(payload) > MAX_BYTES:
        raise FetchError("Snapshot exceeds size limit")
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = tempfile.NamedTemporaryFile(dir=target.parent, prefix=".exams-", delete=False)
    temporary = Path(temp.name)
    try:
        with temp:
            temp.write(payload)
            temp.flush()
            os.fsync(temp.fileno())
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)


def fetch_exams(get, target=TARGET, *, now=None):
    batches = parse_batches(get(ENTRY))
    stamp = now if now is not None else datetime.now(timezone.utc)
    results = []
    for batch, label in batches:
        source = get(RESULT, {"examBatch.id": batch})
        check_page(source)
        rows = parse_exam_table(source, as_of=stamp)
        results.append({"label": label, "rows": [{k: row[k] for k in FIELDS} for row in rows]})
    atomic_write(target, {"updated_at": stamp.isoformat(), "updated_ts": int(stamp.timestamp()), "batches": results})


def main():
    import requests

    try:
        origin = os.environ["EXAMS_SCHOOL_ORIGIN"].rstrip("/")
        url = urlsplit(origin)
        if (url.scheme not in ("http", "https") or not url.hostname or url.username is not None
                or url.path or url.query or url.fragment):
            raise FetchError("Invalid school origin")
        cookie = os.environ["EXAMS_SESSION_COOKIE"]
        if not cookie or not cookie.isascii() or any(ord(c) < 33 or c in ';,' for c in cookie):
            raise FetchError("Invalid saved session")
        with requests.Session() as session:
            session.trust_env = False
            session.cookies.set("JSESSIONID", cookie, domain=url.hostname, path="/eams",
                                secure=url.scheme == "https")
            fetch_exams(SchoolGet(session, origin))
    except (ValueError, OSError, KeyError, requests.RequestException):
        raise SystemExit("Exam refresh failed; previous snapshot unchanged.") from None
    print("Exam snapshot updated.")


if __name__ == "__main__":
    main()
