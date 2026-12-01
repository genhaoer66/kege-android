# -*- coding: utf-8 -*-
"""Read-only real timetable probe; offline checks never invoke this network flow.

Uses the existing core_py login/session/course code. Network requests are tightly
bounded, and both raw responses and comparison artifacts stay private.
"""
import argparse
import base64
import contextlib
import getpass
import html
import json
import logging
import os
from pathlib import Path
import re
import subprocess
import sys
import threading
import time
from urllib.parse import parse_qs, quote_plus, unquote, urlsplit

import requests

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from core_py.auth_http import ThrottledAdapter  # noqa: E402
from core_py.course import CourseError, load_course_table, parse_course_table  # noqa: E402
from scripts.generate_golden import snapshot_text  # noqa: E402


# Values match the existing project network build configuration.
AUTH_BASE = "https://authserver.snut.edu.cn/authserver"
ALLOWED_HTTP_EAMS_BASE = "http://jwgl.snut.edu.cn/eams"
EAMS_BASE = ALLOWED_HTTP_EAMS_BASE
MIN_REQUEST_INTERVAL = 3.0
MAX_REQUESTS = 16
MAX_DIAGNOSTIC_HOPS = 8
THROTTLE_PHRASE = "\u8bf7\u4e0d\u8981\u8fc7\u5feb\u70b9\u51fb"
DEFAULT_RAW_DIR = ROOT / "samples" / "private" / "real"
DEFAULT_FIXTURE = ROOT / "samples" / "private" / "comparison" / "real_sanitized.js"
DEFAULT_GOLDEN = DEFAULT_FIXTURE.with_suffix(".json")


class ProbeError(Exception):
    """Probe safety or local processing failure."""


class ProbeThrottle(ProbeError):
    """The server reported throttling; stop the whole run immediately."""


class RequestLimitExceeded(ProbeError):
    """The request cap was reached; retain only display-safe diagnostics."""

    def __init__(self, request_count, max_requests, last_target):
        super().__init__("request limit")
        self.request_count = request_count
        self.max_requests = max_requests
        self.last_target = last_target


class ProbeCaptchaRequired(ProbeError):
    """A human CAPTCHA is required."""


class ProbeAuthFailure(ProbeError):
    """Authentication failed without exposing response details."""


class ProbeCourseFailure(ProbeError):
    """Timetable request or parsing failed without exposing response details."""


NETWORK_KINDS = {
    "tls": "TLS 连接失败", "timeout": "请求超时", "redirect": "跳转次数超限",
    "connection": "连接失败或中断", "response": "响应传输异常", "other": "其他网络异常",
}
NETWORK_STEPS = {
    "eams_home": "教务首页",
    "login_page": "认证页面", "login_post": "提交认证表单", "captcha": "获取验证码图片",
    "handoff": "教务会话跳转", "course": "请求课表数据", "unknown": "未定位到具体请求",
}


def _network_kind(error):
    for error_type, kind in (
        (requests.exceptions.SSLError, "tls"),
        (requests.exceptions.Timeout, "timeout"),
        (requests.exceptions.TooManyRedirects, "redirect"),
        (requests.exceptions.ChunkedEncodingError, "response"),
        (requests.exceptions.ContentDecodingError, "response"),
        (requests.exceptions.ConnectionError, "connection"),
    ):
        if isinstance(error, error_type):
            return kind
    return "other"


def _split_path_parameters(path):
    return re.split(r";|%3b", path, maxsplit=1, flags=re.I)


def _network_step(request):
    if request is None:
        return "unknown"
    try:
        target = urlsplit(request.url or "")
    except (TypeError, ValueError):
        return "unknown"
    # 只返回预定义标签，不显示 URL、查询参数或请求体。
    path = _split_path_parameters(target.path)[0] if request.method == "GET" else target.path
    if target.hostname == urlsplit(AUTH_BASE).hostname:
        if path.endswith("/getCaptcha.htl"):
            return "captcha"
        if path.endswith("/login"):
            return "login_post" if request.method == "POST" else "login_page"
    elif target.hostname == urlsplit(EAMS_BASE).hostname:
        if path == "/eams/homeExt.action":
            return "eams_home"
        if path.endswith("/ssoLogin.action"):
            return "handoff"
        if path.endswith(("/courseTableForStd.action", "/courseTableForStd!courseTable.action", "/dataQuery.action")):
            return "course"
    return "unknown"


class ProbeNetworkFailure(ProbeError):
    """A bounded probe request failed; stage is a safe local category."""

    def __init__(self, stage, kind="other", step="unknown"):
        self.stage = stage if stage in ("login", "timetable") else "login"
        self.kind = kind if kind in NETWORK_KINDS else "other"
        self.step = step if step in NETWORK_STEPS else "unknown"
        super(ProbeNetworkFailure, self).__init__(self.stage)


class ProbeStageFailure(ProbeError):
    """An unexpected local failure in a known safe probe stage."""

    def __init__(self, stage):
        self.stage = stage if stage in ("login", "timetable") else "login"
        super(ProbeStageFailure, self).__init__(self.stage)


SAFETY_DIAGNOSTICS = {
    "origin": "目标协议、端口或地址认证信息不符合只读约束",
    "host": "\u76ee\u6807\u4e3b\u673a\u4e0d\u5728\u767d\u540d\u5355",
    "get_target": "GET \u76ee\u6807\u4e0d\u5728\u53ea\u8bfb\u767d\u540d\u5355",
    "method": "HTTP \u65b9\u6cd5\u4e0d\u5728\u53ea\u8bfb\u767d\u540d\u5355",
    "form_encoding": "\u8bf7\u6c42\u8868\u5355\u683c\u5f0f\u4e0d\u7b26\u5408\u53ea\u8bfb\u7ea6\u675f",
    "auth_form": "\u8ba4\u8bc1\u8868\u5355\u4e0d\u7b26\u5408\u5b89\u5168\u7ea6\u675f",
    "course_form": "\u8bfe\u8868\u67e5\u8be2\u8868\u5355\u4e0d\u7b26\u5408\u53ea\u8bfb\u7ea6\u675f",
    "semester_form": "\u5b66\u671f\u67e5\u8be2\u8868\u5355\u4e0d\u7b26\u5408\u53ea\u8bfb\u7ea6\u675f",
    "post_target": "POST \u76ee\u6807\u4e0d\u5c5e\u4e8e\u5df2\u6279\u51c6\u7684\u53ea\u8bfb\u6d41\u7a0b",
    "post_redirect": "\u62d2\u7edd\u8ddf\u968f\u4fdd\u7559 POST \u65b9\u6cd5\u7684\u91cd\u5b9a\u5411",
    "generic": "\u8bf7\u6c42\u4e0d\u7b26\u5408\u63a2\u9488\u5b89\u5168\u7ea6\u675f",
}


def _diagnostic_target(request, secrets):
    """Return display fields only; never retain the original URL in diagnostics."""
    method = request.method if request.method in ("GET", "POST", "HEAD", "PUT", "PATCH", "DELETE", "OPTIONS") else "<other-method>"
    try:
        target = urlsplit(request.url or "")
        host = target.hostname
    except (TypeError, ValueError):
        return method, "<unknown>", "<other-host>", "<redacted>"
    scheme = target.scheme if target.scheme in ("http", "https") else "<other-scheme>"
    if host not in ("authserver.snut.edu.cn", "jwgl.snut.edu.cn"):
        host = "<other-host>"
    path = _split_path_parameters(target.path)[0]
    segments = []
    for raw in path.split("/"):
        segment = unquote(raw)
        if (len(raw) > 40 or not re.fullmatch(r"[A-Za-z0-9._!~-]*", segment)
                or any(secret.casefold() in segment.casefold() for secret in secrets)
                or re.search(r"ticket|jsessionid|token", segment, re.I)
                or re.match(r"(?:ST|PT|TGT)-|eyJ[A-Za-z0-9_-]*\.", segment, re.I)
                or re.fullmatch(r"[A-Za-z0-9_~-]{24,}", segment)
                or re.fullmatch(r"[0-9]+", segment)):
            segment = "<redacted>"
        segments.append(segment)
    return method, scheme, host, "/".join(segments) or "/"


class ProbeSafetyError(ProbeError):
    """A request is outside the explicit read-only allowlist."""

    def __init__(self, reason="generic"):
        self.reason = reason if reason in SAFETY_DIAGNOSTICS else "generic"
        self.stage = None
        self.redirect_from = None
        self.blocked_target = None
        self.redirect_chain = ()
        super(ProbeSafetyError, self).__init__(self.reason)


class ProbeSession(requests.Session):
    """Label a redirect hop without keeping its Location or changing how it is sent."""

    def rebuild_method(self, prepared_request, response):
        super(ProbeSession, self).rebuild_method(prepared_request, response)
        # requests copies the PreparedRequest for each hop and calls this before send.
        prepared_request._probe_redirect_from = _network_step(response.request)
        hop = getattr(response.request, "_probe_diagnostic_hop", None)
        if hop is not None:
            chain = getattr(response.request, "_probe_redirect_chain", ())
            prepared_request._probe_redirect_chain = (chain + (hop,))[:MAX_DIAGNOSTIC_HOPS]


class ProbeConfig(object):
    """In-memory core_py configuration; cookie persistence is not used."""

    def __init__(self, username, password, raw_dir):
        self.auth_base = AUTH_BASE
        self.eams_base = EAMS_BASE
        self.sso_service_url = EAMS_BASE + "/ssoLogin.action"
        self.username = username
        self.password = password
        self.http_timeout = 60
        self.request_interval = MIN_REQUEST_INTERVAL
        self.debug_save_raw = False
        self.log_dir = Path(raw_dir)
        self.session_dir = Path(raw_dir)

    def ensure_dirs(self):
        self.log_dir.mkdir(parents=True, exist_ok=True)


class ProbeAdapter(ThrottledAdapter):
    """Enforce read-only routes, global spacing, request cap, and raw response storage."""

    _ALLOWED_GET_PATHS = {
        ("authserver.snut.edu.cn", "/authserver/login"),
        ("authserver.snut.edu.cn", "/authserver/getCaptcha.htl"),
        # The same exact path serves both the ticketed callback and the bare GET.
        ("jwgl.snut.edu.cn", "/eams/ssoLogin.action"),
        ("jwgl.snut.edu.cn", "/eams/homeExt.action"),
        ("jwgl.snut.edu.cn", "/eams/courseTableForStd.action"),
    }

    def __init__(self, raw_dir, secret_values=(), min_interval=MIN_REQUEST_INTERVAL,
                 max_requests=MAX_REQUESTS, allowed_hosts=None):
        self.raw_dir = Path(raw_dir)
        self.raw_dir.mkdir(parents=True, exist_ok=True)
        self.secret_values = tuple(value for value in secret_values if value)
        self.max_requests = min(MAX_REQUESTS, max(1, int(max_requests)))
        if allowed_hosts is None:
            allowed_hosts = ("authserver.snut.edu.cn", "jwgl.snut.edu.cn")
        self.allowed_hosts = {host.lower() for host in allowed_hosts}
        self.request_count = 0
        self._last_sent_target = None
        self.stopped = False
        self.probe_interval = max(MIN_REQUEST_INTERVAL, float(min_interval))
        self._last_probe_at = None
        self._probe_lock = threading.Lock()
        # Use monotonic global pacing and disable transport retries.
        super(ProbeAdapter, self).__init__(min_interval=0, max_retries=0)

    def send(self, request, **kwargs):
        try:
            self._assert_read_only(request)
        except ProbeSafetyError as exc:
            exc.redirect_from = getattr(request, "_probe_redirect_from", None)
            if exc.reason in ("get_target", "host", "origin"):
                exc.blocked_target = (self.request_count + 1,) + _diagnostic_target(request, self.secret_values)
                exc.redirect_chain = getattr(request, "_probe_redirect_chain", ())
            raise
        with self._probe_lock:
            if self.stopped:
                raise ProbeThrottle("probe stopped")
            if self.request_count >= self.max_requests:
                raise RequestLimitExceeded(
                    self.request_count, self.max_requests, self._last_sent_target
                )

            if self._last_probe_at is not None:
                elapsed = time.monotonic() - self._last_probe_at
                remaining = self.probe_interval - elapsed
                if remaining > 0:
                    time.sleep(remaining)

            # Redirect hops re-enter send and count as separate network requests.
            method, _, host, path = _diagnostic_target(request, self.secret_values)
            self._last_sent_target = (method, host, path)
            self.request_count += 1
            request_number = self.request_count
            try:
                response = super(ProbeAdapter, self).send(request, **kwargs)
                payload = response.content
                self._save_response(request, payload, request_number)
                if self._is_throttled(payload, response):
                    self.stopped = True
                    raise ProbeThrottle("server throttle")
                if (request.method or "").upper() == "POST" and response.status_code in (307, 308):
                    raise ProbeSafetyError("post_redirect")
                if response.status_code in (301, 302, 303, 307, 308):
                    request._probe_diagnostic_hop = (method, host, path, response.status_code)
                return response
            except requests.RequestException as exc:
                raise ProbeNetworkFailure("login", _network_kind(exc), _network_step(request)) from None
            finally:
                self._last_probe_at = time.monotonic()

    @staticmethod
    def _form_fields(request):
        body = request.body or ""
        if isinstance(body, bytes):
            body = body.decode("ascii", errors="strict")
        return {
            key: values[0]
            for key, values in parse_qs(
                body, keep_blank_values=True, strict_parsing=True
            ).items()
        }

    def _assert_read_only(self, request):
        try:
            target = urlsplit(request.url or "")
            host = (target.hostname or "").lower()
            port = target.port
        except (TypeError, ValueError):
            raise ProbeSafetyError("origin") from None
        path = target.path
        if host not in self.allowed_hosts:
            raise ProbeSafetyError("host")
        default_port = {"https": 443, "http": 80}.get(target.scheme)
        authority = host if port is None else "{}:{}".format(host, port)
        if (default_port is None or port not in (None, default_port)
                or (target.scheme == "http" and host != "jwgl.snut.edu.cn")
                or target.netloc.lower() != authority):
            raise ProbeSafetyError("origin")
        method = (request.method or "").upper()
        # The observed SSO chain stops here; the timetable is a separate request.
        if getattr(request, "_probe_redirect_from", None) == "eams_home":
            raise ProbeSafetyError("get_target")
        if method == "GET":
            route, *parameters = _split_path_parameters(path)
            # A parameter cannot hide another path segment after the allowlisted route.
            if (".." in route or "//" in route or "%" in route or "\\" in route
                    or (parameters and re.search(r"[/\\]|%2f|%5c|%25", parameters[0], re.I))):
                raise ProbeSafetyError("get_target")
            if (host, route) in self._ALLOWED_GET_PATHS:
                return
            raise ProbeSafetyError("get_target")
        if method != "POST":
            raise ProbeSafetyError("method")

        try:
            fields = self._form_fields(request)
        except (UnicodeDecodeError, ValueError):
            raise ProbeSafetyError("form_encoding") from None

        if host == "authserver.snut.edu.cn" and path == "/authserver/login":
            required = {
                "username", "password", "_eventId", "cllt", "dllt", "lt",
                "execution", "_encoded",
            }
            allowed_fields = (required, required | {"captcha"})
            if (set(fields) in allowed_fields and fields.get("username") and
                    fields.get("password") and fields.get("_eventId") == "submit" and
                    fields.get("cllt") == "userNameLogin" and
                    fields.get("dllt") == "generalLogin" and
                    fields.get("_encoded") == "false" and
                    ("captcha" not in fields or fields["captcha"].strip())):
                return
            raise ProbeSafetyError("auth_form")

        if host == "jwgl.snut.edu.cn" and path == "/eams/courseTableForStd!courseTable.action":
            expected = {"ignoreHead", "setting.kind", "startWeek", "semester.id", "ids"}
            if (set(fields) == expected and fields.get("ignoreHead") == "1" and
                    fields.get("setting.kind") == "std" and fields.get("startWeek") == "" and
                    fields.get("semester.id") and fields.get("ids", "").isdigit()):
                return
            raise ProbeSafetyError("course_form")

        if host == "jwgl.snut.edu.cn" and path == "/eams/dataQuery.action":
            if (set(fields) == {"tagId", "dataType", "empty"} and
                    re.fullmatch(r"semesterBar\d+Semester", fields.get("tagId", "")) and
                    fields.get("dataType") == "semesterCalendar" and
                    fields.get("empty") == "true"):
                return
            raise ProbeSafetyError("semester_form")

        raise ProbeSafetyError("post_target")

    @staticmethod
    def _is_throttled(payload, response):
        if response.status_code in (408, 420, 429):
            return True
        if THROTTLE_PHRASE in payload.decode("utf-8", errors="ignore"):
            return True
        try:
            return THROTTLE_PHRASE in response.text
        except (UnicodeError, requests.RequestException):
            return False

    def _save_response(self, request, payload, number):
        if any(marker in payload for marker in self._credential_markers()):
            return
        path = urlsplit(request.url).path
        if request.method == "GET":
            path = _split_path_parameters(path)[0]
        if path.endswith("/getCaptcha.htl"):
            # LoginClient.fetch_captcha writes the image to the documented path.
            return
        name, extension = self._response_kind(request.url)
        target = self.raw_dir / (name + extension)
        if target.exists():
            stem = "{}-{:02d}".format(name, number)
            target = self.raw_dir / (stem + extension)
            collision = 2
            while target.exists():
                target = self.raw_dir / ("{}-{}{}".format(stem, collision, extension))
                collision += 1
        target.write_bytes(payload)

    def _credential_markers(self):
        markers = set()
        for secret in self.secret_values:
            variants = {
                secret,
                requests.utils.quote(secret, safe=""),
                quote_plus(secret),
                requests.utils.requote_uri(secret),
                html.escape(secret, quote=True),
                base64.b64encode(secret.encode("utf-8")).decode("ascii"),
            }
            for variant in variants:
                for encoding in ("utf-8", "utf-16le", "utf-16be"):
                    markers.add(variant.encode(encoding))
        return markers

    @staticmethod
    def _response_kind(url):
        path = urlsplit(url).path
        if path.endswith("/courseTableForStd!courseTable.action"):
            return "timetable", ".js"
        if path.endswith("/courseTableForStd.action"):
            return "course_page", ".html"
        if path.endswith("/dataQuery.action"):
            return "semester", ".js"
        if path.endswith("/login"):
            return "login", ".html"
        if path.endswith("/getCaptcha.htl"):
            return "captcha", ".png"
        return "response", ".bin"


@contextlib.contextmanager
def _quiet_logging():
    previous = logging.root.manager.disable
    logging.disable(logging.CRITICAL + 1)
    try:
        yield
    finally:
        logging.disable(previous)


def _build_client(username, password, raw_dir):
    # Import authentication dependencies only when the probe is explicitly started.
    from core_py.auth import LoginClient

    config = ProbeConfig(username, password, raw_dir)
    client = LoginClient(config)
    default_session = client.session
    client.session = ProbeSession()
    client.session.headers.update(default_session.headers)
    default_session.close()
    adapter = ProbeAdapter(
        raw_dir,
        secret_values=(username, password),
        allowed_hosts=("authserver.snut.edu.cn", "jwgl.snut.edu.cn"),
    )
    client.session.mount("http://", adapter)
    client.session.mount("https://", adapter)
    client.session.trust_env = False
    client._probe_adapter = adapter
    return client


def _manual_captcha_login(client, raw_dir, captcha_error_type, prepared=False,
                          input_func=None):
    """Allow up to three explicit user-entered CAPTCHA attempts; never use OCR."""
    if input_func is None:
        input_func = getpass.getpass

    for attempt in range(1, 4):
        if not prepared or attempt > 1:
            client.prepare()
        prepared = False

        captcha_path = Path(raw_dir) / "captcha.png"
        client.fetch_captcha(save_path=captcha_path)
        print("验证码图片已保存：{}".format(captcha_path.resolve()))
        try:
            code = input_func("请输入验证码（第 {}/3 次，输入不回显）：".format(attempt))
        except (EOFError, KeyboardInterrupt):
            raise ProbeCaptchaRequired("manual captcha input stopped") from None

        # Empty input consumes one bounded attempt without sending another login POST.
        code = str(code).strip()
        if not code:
            continue
        try:
            client.submit(captcha=code)
            return
        except captcha_error_type:
            if attempt == 3:
                break

    raise ProbeCaptchaRequired("manual captcha attempts exhausted")


def _read_full_timetable(client):
    # Existing core function uses startWeek="" and omits project.id.
    return load_course_table(client)


def _find_latest_timetable(raw_dir, exclude=()):
    candidates = [path for path in Path(raw_dir).glob("timetable*.js") if path not in exclude]
    if not candidates:
        raise ProbeError("no saved timetable response")
    return max(candidates, key=lambda path: path.stat().st_mtime_ns)


_TEACHER_BLOCK_RE = re.compile(
    r"(?P<prefix>\bvar\s+teachers\s*=\s*\[)(?P<body>[\s\S]*?)(?P<suffix>\]\s*;)",
)
_TEACHER_ID_RE = re.compile(r"(\bid\s*:\s*)(?:\"[^\"]*\"|\d+)")
_TEACHER_NAME_RE = re.compile(r"(\bname\s*:\s*\")([^\"]*)(\")")
_ACTIVITY_CODE_RE = re.compile(
    r"(actTeacherName\.join\(\',\'\),\s*\")([^\"]*)(\")"
)
_ADD_INPUT_IDS_RE = re.compile(
    r"(addInput\(form,\s*\"ids\",\s*\")\d+(\")"
)
_PERSON_FIELD_RE = re.compile(
    r"(\b(?:name|displayName|fullName|personName|studentName|realName|userName|username|"
    r"stdName|teacherName|teachersName)\s*[:=]\s*\")([^\"]*)(\")",
)
_INTERNAL_ID_RE = re.compile(
    r"(\b(?:id|ids|userId|personId|recordId|teacherId|courseId|studentId|studentNo|studentNumber|stuNo|"
    r"stdId|activityId|taskId|projectId|semester\.id|project\.id)\s*[:=]\s*)"
    r"(\"[^\"]*\"|'[^']*'|\d+)"
)


def snapshot_text_from_string(source):
    table = parse_course_table(source)
    fields = ("name", "teachers", "room", "day", "units", "weeks")
    return {
        "unit_count": table.unit_count,
        "courses": [{field: getattr(item, field) for field in fields} for item in table.activities],
    }


def _preserved_timetable(value):
    return value["unit_count"], tuple(
        (course["name"], course["room"], course["day"], tuple(course["units"]), tuple(course["weeks"]))
        for course in value["courses"]
    )


def sanitize_timetable_source(source, secret_values=()):
    # If a server echoes credentials into a data field, redact them before saving fixtures.
    for secret in secret_values:
        if secret:
            markers = (
                secret,
                requests.utils.quote(secret, safe=""),
                quote_plus(secret),
                html.escape(secret, quote=True),
                base64.b64encode(secret.encode("utf-8")).decode("ascii"),
            )
            for marker in sorted(set(markers), key=len, reverse=True):
                source = source.replace(marker, "\u865a\u6784\u51ed\u636e")

    teacher_names = {}
    next_teacher = [0]
    next_id = [0]

    def teacher_block(match):
        body = match.group("body")

        def replace_id(id_match):
            next_id[0] += 1
            return id_match.group(1) + str(9000 + next_id[0])

        def replace_name(name_match):
            original = name_match.group(2)
            if not original:
                return name_match.group(0)
            if original not in teacher_names:
                next_teacher[0] += 1
                teacher_names[original] = "\u865a\u6784\u6559\u5e08{}".format(next_teacher[0])
            return name_match.group(1) + teacher_names[original] + name_match.group(3)

        body = _TEACHER_ID_RE.sub(replace_id, body)
        body = _TEACHER_NAME_RE.sub(replace_name, body)
        return match.group("prefix") + body + match.group("suffix")

    sanitized = _TEACHER_BLOCK_RE.sub(teacher_block, source)

    next_course = [0]

    def replace_activity_code(match):
        next_course[0] += 1
        return match.group(1) + "FAKE-COURSE-{:03d}".format(next_course[0]) + match.group(3)

    sanitized = _ACTIVITY_CODE_RE.sub(replace_activity_code, sanitized)

    next_student_id = [0]

    def replace_add_input_id(match):
        next_student_id[0] += 1
        return match.group(1) + str(990000 + next_student_id[0]) + match.group(2)

    sanitized = _ADD_INPUT_IDS_RE.sub(replace_add_input_id, sanitized)

    def replace_internal_id(match):
        next_id[0] += 1
        value = match.group(2)
        if value.startswith(("\"", "'")):
            quote = value[0]
            return match.group(1) + quote + "FAKE-ID-{:04d}".format(next_id[0]) + quote
        return match.group(1) + str(980000 + next_id[0])

    sanitized = _INTERNAL_ID_RE.sub(replace_internal_id, sanitized)
    personal_names = {}

    def replace_person_name(match):
        original = match.group(2)
        # Keep distinct teacher aliases distinct to avoid merging separate activities.
        if original in teacher_names.values() or not original:
            return match.group(0)
        if original not in personal_names:
            personal_names[original] = "\u865a\u6784\u59d3\u540d{}".format(len(personal_names) + 1)
        return match.group(1) + personal_names[original] + match.group(3)

    sanitized = _PERSON_FIELD_RE.sub(replace_person_name, sanitized)

    before = snapshot_text_from_string(source)
    after = snapshot_text_from_string(sanitized)
    if _preserved_timetable(before) != _preserved_timetable(after):
        raise ProbeError("sanitization changed timetable structure")
    return sanitized


def _write_golden(fixture_path, golden_path):
    value = snapshot_text(fixture_path.read_text(encoding="utf-8"))
    text = json.dumps(value, ensure_ascii=False, indent=2) + "\n"
    golden_path.parent.mkdir(parents=True, exist_ok=True)
    golden_path.write_text(text, encoding="utf-8")


def sanitize_saved_response(raw_dir=DEFAULT_RAW_DIR, fixture_path=DEFAULT_FIXTURE,
                            golden_path=DEFAULT_GOLDEN, secret_values=(), exclude=()):
    source_path = _find_latest_timetable(raw_dir, exclude)
    source = source_path.read_text(encoding="utf-8")
    sanitized = sanitize_timetable_source(source, secret_values=secret_values)
    fixture_path = Path(fixture_path)
    fixture_path.parent.mkdir(parents=True, exist_ok=True)
    fixture_path.write_text(sanitized, encoding="utf-8")
    golden_path = Path(golden_path)
    _write_golden(fixture_path, golden_path)
    return fixture_path, golden_path


def _field_differences(left, right, path=""):
    if isinstance(left, dict) and isinstance(right, dict):
        result = []
        missing = object()
        for key in sorted(set(left) | set(right)):
            child = "{}.{}".format(path, key) if path else str(key)
            if key not in left or key not in right:
                result.append((child, left.get(key, missing), right.get(key, missing)))
            else:
                result.extend(_field_differences(left[key], right[key], child))
        return result
    if isinstance(left, list) and isinstance(right, list):
        result = []
        missing = object()
        for index in range(max(len(left), len(right))):
            child = "{}[{}]".format(path, index)
            if index >= len(left) or index >= len(right):
                result.append((child, left[index] if index < len(left) else missing,
                               right[index] if index < len(right) else missing))
            else:
                result.extend(_field_differences(left[index], right[index], child))
        return result
    if left != right:
        return [(path or "<root>", left, right)]
    return []



def _node_snapshot(fixture_path):
    node_code = (
        "const fs=require('fs');"
        "const parse=require('./web/native/parse_timetable.js');"
        "const source=fs.readFileSync(process.argv[1],'utf8');"
        "process.stdout.write(JSON.stringify(parse(source)));"
    )
    environment = dict(os.environ)
    environment.pop("SNUT_USER", None)
    environment.pop("SNUT_PASS", None)
    completed = subprocess.run(
        ["node", "-e", node_code, str(fixture_path)],
        cwd=str(ROOT), env=environment, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, text=True, encoding="utf-8", check=False,
    )
    if completed.returncode != 0:
        raise ProbeError("node comparison failed")
    try:
        return json.loads(completed.stdout)
    except (TypeError, ValueError):
        raise ProbeError("node comparison output invalid") from None


def compare_sanitized_sample(fixture_path=DEFAULT_FIXTURE, emit=True):
    fixture_path = Path(fixture_path)
    if not fixture_path.is_file():
        if emit:
            print("\u8df3\u8fc7\u771f\u5b9e\u8bfe\u8868\u5bf9\u7167\uff1a\u5c1a\u65e0\u8131\u654f\u6837\u672c")
        return None
    python_value = snapshot_text(fixture_path.read_text(encoding="utf-8"))
    node_value = _node_snapshot(fixture_path)
    differences = _field_differences(python_value, node_value)
    if differences:
        if emit:
            print("Python/JS \u5bf9\u7167\u5b58\u5728\u5b57\u6bb5\u5dee\u5f02\uff1a")
            for path, _python_value, _js_value in differences:
                # ??????????????????????????????
                print("- " + path)
        return False
    if emit:
        print("Python/JS \u5bf9\u7167\u4e00\u81f4")
    return True


def run_probe(username, password, raw_dir=DEFAULT_RAW_DIR, fixture_path=DEFAULT_FIXTURE,
              golden_path=DEFAULT_GOLDEN):
    raw_dir = Path(raw_dir)
    raw_dir.mkdir(parents=True, exist_ok=True)
    client = None
    stage = "login"
    previous_samples = set(raw_dir.glob("timetable*.js"))
    try:
        with _quiet_logging():
            client = _build_client(username, password, raw_dir)
            from core_py.auth import CaptchaRequired as CoreCaptchaRequired

            client.prepare()
            if getattr(client, "_has_captcha", False):
                _manual_captcha_login(
                    client, raw_dir, CoreCaptchaRequired, prepared=True
                )
            else:
                try:
                    client.submit()
                except CoreCaptchaRequired:
                    # The server may demand a CAPTCHA only after the first submit.
                    _manual_captcha_login(
                        client, raw_dir, CoreCaptchaRequired, prepared=False
                    )
            stage = "timetable"
            _read_full_timetable(client)
    except (ProbeSafetyError, ProbeNetworkFailure) as exc:
        exc.stage = stage
        raise
    except ProbeError:
        raise
    except Exception as exc:
        try:
            from core_py.auth import AuthError as CoreAuthError
            from core_py.auth import CaptchaRequired as CoreCaptchaRequired
        except ImportError:
            CoreAuthError = type("CoreAuthError", (Exception,), {})
            CoreCaptchaRequired = type("CoreCaptchaRequired", (Exception,), {})

        if isinstance(exc, CoreCaptchaRequired):
            raise ProbeCaptchaRequired("captcha required") from None
        if isinstance(exc, CoreAuthError):
            raise ProbeAuthFailure("login failed") from None
        if isinstance(exc, CourseError):
            raise ProbeCourseFailure("course query failed") from None
        if isinstance(exc, requests.RequestException):
            raise ProbeNetworkFailure(stage, _network_kind(exc), _network_step(exc.request)) from None
        raise ProbeStageFailure(stage) from None
    finally:
        if client is not None:
            try:
                client.session.close()
            except Exception:
                pass

    try:
        sanitize_saved_response(
            raw_dir, fixture_path, golden_path, secret_values=(username, password),
            exclude=previous_samples,
        )
        return compare_sanitized_sample(fixture_path, emit=False)
    except Exception:
        raise ProbeStageFailure("timetable") from None


def _report_comparison(result):
    if result is True:
        print("课表 Python/JS 对照一致")
        return 0
    if result is False:
        print("课表 Python/JS 对照不一致；细节未输出")
        return 11
    print("课表 Python/JS 对照未完成；缺少可用样本")
    return 10


def _sanitize_only(args):
    try:
        sanitize_saved_response(
            args.raw_dir, args.fixture, args.golden,
            secret_values=(os.environ.get("SNUT_USER"), os.environ.get("SNUT_PASS")),
        )
        result = compare_sanitized_sample(args.fixture, emit=False)
        return _report_comparison(result)
    except Exception:
        print("\u8131\u654f\u5931\u8d25\uff1a\u672a\u627e\u5230\u53ef\u7528\u7684\u672c\u5730\u539f\u59cb\u8bfe\u8868\u54cd\u5e94")
        return 1


def _live_transport_is_allowed():
    """Reject unapproved cleartext bases before reading credentials."""
    try:
        return urlsplit(AUTH_BASE).scheme == "https" and (
            EAMS_BASE == ALLOWED_HTTP_EAMS_BASE or urlsplit(EAMS_BASE).scheme == "https"
        )
    except ValueError:
        return False


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sanitize-only", action="store_true",
                        help="\u53ea\u7528\u672c\u5730\u5df2\u4fdd\u5b58\u7684\u539f\u59cb\u54cd\u5e94\u751f\u6210\u8131\u654f\u6837\u672c")
    args = parser.parse_args(argv)

    if args.sanitize_only:
        return _sanitize_only(argparse.Namespace(
            raw_dir=DEFAULT_RAW_DIR, fixture=DEFAULT_FIXTURE, golden=DEFAULT_GOLDEN
        ))

    if not _live_transport_is_allowed():
        print("真实课表探针已停止：认证须用 HTTPS，教务明文入口不在许可范围；未读取凭据或发起请求")
        return 12

    username = os.environ.get("SNUT_USER")
    password = os.environ.get("SNUT_PASS")
    if not username or not password:
        print("\u7f3a\u5c11 SNUT_USER \u6216 SNUT_PASS")
        return 2

    try:
        result = run_probe(
            username, password,
            raw_dir=DEFAULT_RAW_DIR,
            fixture_path=DEFAULT_FIXTURE,
            golden_path=DEFAULT_GOLDEN,
        )
    except ProbeCaptchaRequired:
        print("需要验证码，已停止本轮")
        return 3
    except ProbeAuthFailure:
        print("认证阶段未通过；细节已隐藏，本轮已停止")
        return 6
    except ProbeNetworkFailure as exc:
        label = "课表读取" if exc.stage == "timetable" else "认证"
        print("{}阶段网络请求失败（{}：{}）；本轮已停止，未自动重试".format(
            label, NETWORK_STEPS[exc.step], NETWORK_KINDS[exc.kind]
        ))
        return 7
    except ProbeCourseFailure:
        print("课表读取阶段未完成；服务端响应或本地解析失败，细节已隐藏")
        return 8
    except ProbeSafetyError as exc:
        phase = "\u8bfe\u8868\u8bfb\u53d6" if exc.stage == "timetable" else "\u8ba4\u8bc1"
        detail = SAFETY_DIAGNOSTICS.get(exc.reason, SAFETY_DIAGNOSTICS["generic"])
        if exc.redirect_from is not None:
            source = NETWORK_STEPS.get(exc.redirect_from, NETWORK_STEPS["unknown"])
            detail = "{}返回的下一跳：{}".format(source, detail)
        print("{}\u9636\u6bb5\u5b89\u5168\u68c0\u67e5\u672a\u901a\u8fc7\uff1a{}\uff1b\u672c\u8f6e\u5df2\u505c\u6b62".format(phase, detail))
        if exc.blocked_target is not None:
            number, method, scheme, host, path = exc.blocked_target
            redirect = (exc.redirect_from if exc.redirect_from in NETWORK_STEPS
                        else "unknown" if exc.redirect_from is not None else "none")
            print("脱敏诊断：request={} method={} scheme={} host={} path={} redirect_from={}".format(
                number, method, scheme, host, path, redirect,
            ))
            for hop in exc.redirect_chain[:MAX_DIAGNOSTIC_HOPS]:
                print("脱敏重定向：method={} host={} path={} status={}".format(*hop))
        return 9
    except ProbeStageFailure as exc:
        label = "课表读取" if exc.stage == "timetable" else "认证"
        print("{}阶段本地处理失败；细节已隐藏，本轮已停止".format(label))
        return 10
    except ProbeThrottle:
        print("\u68c0\u6d4b\u5230\u9650\u6d41\uff0c\u5df2\u505c\u6b62\u672c\u8f6e")
        return 4
    except RequestLimitExceeded as exc:
        print("\u5df2\u8fbe\u5230\u8bf7\u6c42\u4e0a\u9650\uff0c\u5df2\u505c\u6b62\u672c\u8f6e")
        print("脱敏诊断：已发出请求数={}/{} 最后已发出请求 method={} host={} path={}".format(
            exc.request_count, exc.max_requests, *exc.last_target,
        ))
        return 5
    except (ProbeError, CourseError, requests.RequestException):
        print("\u63a2\u9488\u5931\u8d25")
        return 1
    except Exception:
        # Do not print unexpected exception details; they may contain credentials.
        print("\u63a2\u9488\u5931\u8d25")
        return 1

    return _report_comparison(result)


if __name__ == "__main__":
    raise SystemExit(main())
