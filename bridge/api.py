"""T-80 local HTTP bridge implementing the existing application API."""
import base64
from datetime import datetime, timedelta, timezone
import json
import logging
from pathlib import Path
import re
import secrets
import threading
from urllib.parse import parse_qs, urlsplit

import requests

from core_py.auth import AuthError, CaptchaRequired, LoginClient
from core_py.course import CourseError, CoursePayloadError, load_course_table
from .storage import BridgeStorage, CredentialVault, StorageError
from .transport import GuardedAdapter


logger = logging.getLogger("kege.bridge")
KNOWN_UNIMPLEMENTED = re.compile(
    r"^/api/(exams|grades|profile|plan|elect|evaluate|free_listen|exemption|todo)$"
)


def _response(status, body):
    return {"status": status, "body": body}


def _failure(status, code, message):
    return _response(status, {"code": code, "error": message})


def _school_now():
    # SNUT timetable dates follow China Standard Time (UTC+08:00).
    return datetime.now(timezone(timedelta(hours=8)))


def _week_of(date_value, start_value):
    if not start_value:
        return None
    try:
        start = datetime.strptime(start_value, "%Y-%m-%d").date()
    except (TypeError, ValueError):
        return None
    day = date_value.date() if isinstance(date_value, datetime) else date_value
    if start.weekday() != 0 or day < start:
        return None
    return (day - start).days // 7 + 1


def _captcha_data_url(image):
    if image.startswith(b"\x89PNG\r\n\x1a\n"):
        mime = "image/png"
    elif image.startswith(b"\xff\xd8\xff"):
        mime = "image/jpeg"
    elif image.startswith((b"GIF87a", b"GIF89a")):
        mime = "image/gif"
    else:
        raise AuthError("验证码图片格式无效")
    return "data:{};base64,{}".format(mime, base64.b64encode(image).decode("ascii"))


class _SchoolConfig(object):
    def __init__(self, bridge_config, username, password):
        self.auth_base = bridge_config.auth_base
        self.eams_base = bridge_config.eams_base
        self.sso_service_url = bridge_config.sso_service_url
        self.username = username
        self.password = password
        self.http_timeout = bridge_config.http_timeout
        self.request_interval = bridge_config.request_interval
        self.debug_save_raw = False
        # LoginClient's malformed-page diagnostic is deliberately disabled.
        self.log_dir = Path(".") / ".kege-bridge-no-logs"
        self.session_dir = Path(".") / ".kege-bridge-no-session-files"

    def ensure_dirs(self):
        raise OSError("bridge diagnostics are disabled")


class BridgeApi(object):
    """Thread-safe API facade. Network access occurs only on an API request."""

    def __init__(self, config, data_dir=None, vault=None, client_factory=None, clock=None):
        self.config = config
        # The reused parser/auth modules contain debug calls with one-time CAS
        # fields, record IDs, and redirect URLs; keep those loggers disabled here.
        for logger_name in ("core_py.auth", "core_py.auth_http", "core_py.course", "urllib3", "requests"):
            logging.getLogger(logger_name).disabled = True
        self.storage = BridgeStorage(data_dir or config.data_dir)
        self.vault = vault or CredentialVault(data_dir or config.data_dir)
        self.client_factory = client_factory or self._new_client
        self.clock = clock or _school_now
        self._lock = threading.RLock()
        self._client = None
        self._authenticated = False
        self._restore_attempted = False
        self._pending = None
        self._snapshots = self.storage.load_snapshots()
        self._settings = self.storage.load_settings()

    def _new_client(self, username, password):
        school_config = _SchoolConfig(self.config, username, password)
        client = LoginClient(school_config)
        client.session.trust_env = False
        adapter = GuardedAdapter(self.config.auth_base, self.config.eams_base,
                                 self.config.request_interval)
        # One shared adapter enforces a single minimum interval across HTTP/HTTPS.
        client.session.mount("http://", adapter)
        client.session.mount("https://", adapter)
        # Session cookies are memory-only; credentials use DPAPI separately.
        client.save_session = lambda: None
        client.load_session = lambda: False
        return client

    def _known_semesters(self):
        items = []
        for semester_id, snapshot in self._snapshots.items():
            label = snapshot.get("semesterLabel") or snapshot.get("semester_label") or semester_id
            items.append({"id": semester_id, "label": str(label)})
        return sorted(items, key=lambda item: item["id"])

    def _settings_value(self):
        base = {"backgroundRefresh": False, "refreshIntervalHours": 6,
                "campus": "south", "semesterStarts": {}, "selectedSemesterId": None}
        value = self._settings if isinstance(self._settings, dict) else {}
        result = dict(base)
        result.update(value)
        if result.get("campus") not in ("south", "north"):
            result["campus"] = "south"
        if not isinstance(result.get("semesterStarts"), dict):
            result["semesterStarts"] = {}
        if not isinstance(result.get("selectedSemesterId"), str):
            result["selectedSemesterId"] = None
        if not isinstance(result.get("backgroundRefresh"), bool):
            result["backgroundRefresh"] = False
        if (not isinstance(result.get("refreshIntervalHours"), int) or
                result["refreshIntervalHours"] < 6):
            result["refreshIntervalHours"] = 6
        return result

    def _read_cached(self, semester_id):
        snapshot = self._snapshots.get(semester_id) if semester_id else None
        return _response(200, dict(snapshot, stale=True)) if snapshot else None

    def _map_exception(self, error):
        text = str(error).lower()
        if "过快点击" in str(error):
            return _failure(429, "RATE_LIMITED", "上游请求被限流；本轮已停止，请稍后重试")
        if isinstance(error, StorageError):
            return _failure(500, "LOCAL_IO", "本机数据读写失败")
        if isinstance(error, requests.Timeout):
            return _failure(504, "UPSTREAM_TIMEOUT", "上游只读请求超时，未保存新课表")
        if isinstance(error, CoursePayloadError):
            return _failure(502, "INVALID_UPSTREAM_DATA", "无法确认教务课表响应，未更新课表")
        if isinstance(error, (AuthError, CourseError, requests.RequestException)):
            return _failure(502, "UPSTREAM_FAILED", "上游只读请求失败，未保存新课表")
        return _failure(500, "LOCAL_IO", "本机请求处理失败")

    def _new_challenge(self, client, username, password, attempts=0, remember=False):
        try:
            image = client.fetch_captcha()
            image_url = _captcha_data_url(image)
        except Exception as error:
            self._discard_client(client)
            self._pending = None
            return self._map_exception(error)
        challenge_id = secrets.token_urlsafe(18)
        self._pending = {
            "client": client, "username": username, "password": password,
            "challengeId": challenge_id, "expires": self.clock().timestamp() + 300,
            "attempts": attempts, "remember": bool(remember),
        }
        return _response(200, {
            "needCaptcha": True, "challengeId": challenge_id,
            "imageDataUrl": image_url,
        })

    def _start_login(self, username, password, remember=False):
        if (not isinstance(username, str) or not username.strip() or
                not isinstance(password, str) or not password or
                not isinstance(remember, bool)):
            return _failure(400, "BAD_REQUEST", "请填写账号和密码及有效的本机保存选项")
        username = username.strip()
        self._restore_attempted = True
        self._discard_pending()
        try:
            # Explicit login replaces any previously remembered account.
            self.vault.clear()
        except StorageError:
            return _failure(500, "LOCAL_IO", "本机凭据清理失败，未开始登录")
        client = self.client_factory(username, password)
        remember = bool(remember)
        self._pending = {"client": client, "username": username,
                         "password": password, "attempts": 0, "remember": remember}
        try:
            client.prepare()
            client.submit()
        except CaptchaRequired:
            return self._new_challenge(client, username, password, remember=remember)
        except AuthError:
            self._discard_pending()
            return _failure(401, "AUTH_REJECTED", "登录未通过，请检查输入或稍后重试")
        except Exception as error:
            self._discard_pending()
            return self._map_exception(error)
        return self._login_succeeded(client, username, password, remember=remember)

    def _submit_captcha(self, challenge_id, captcha):
        pending = self._pending
        if not pending or pending.get("challengeId") != challenge_id:
            return _failure(409, "CAPTCHA_EXPIRED", "验证码挑战已失效，请重新登录")
        if pending["expires"] < self.clock().timestamp():
            self._discard_pending()
            return _failure(409, "CAPTCHA_EXPIRED", "验证码挑战已过期，请重新登录")
        if not isinstance(captcha, str) or not captcha.strip():
            return _failure(400, "BAD_REQUEST", "请输入图形验证码")
        attempts = int(pending.get("attempts", 0)) + 1
        if attempts > 3:
            self._discard_pending()
            return _failure(409, "CAPTCHA_LIMIT", "验证码尝试次数已达上限，请重新登录")
        client = pending["client"]
        username, password = pending["username"], pending["password"]
        remember = pending.get("remember", False)
        try:
            # CAS login parameters and salt are single-use; refresh on each attempt.
            client.prepare()
            client.submit(captcha.strip())
        except CaptchaRequired:
            if attempts >= 3:
                self._discard_pending()
                return _failure(409, "CAPTCHA_LIMIT", "验证码连续失败，请重新登录")
            return self._new_challenge(client, username, password, attempts=attempts, remember=remember)
        except AuthError:
            self._discard_pending()
            return _failure(401, "AUTH_REJECTED", "登录未通过，请重新登录")
        except Exception as error:
            self._discard_pending()
            return self._map_exception(error)
        return self._login_succeeded(client, username, password, remember=remember)

    def _login_succeeded(self, client, username, password, remember=False):
        self._client = client
        self._authenticated = True
        self._restore_attempted = True
        self._pending = None
        try:
            saved = self.vault.save(username, password) if remember else False
        except Exception:
            saved = False
        # The live requests session has the authenticated cookies; discard its copy
        # of the password after protected storage has had its one opportunity.
        client.config.password = ""
        client.config.username = ""
        return _response(200, {"needCaptcha": False, "authenticated": True,
                               "credentialsSaved": bool(saved),
                               "credentialStorage": "dpapi" if saved else "memory_only"})

    def _discard_pending(self):
        if self._pending:
            client = self._pending.get("client")
            if client is not None and client is not self._client:
                try:
                    client.session.close()
                except Exception:
                    pass
        self._pending = None

    def _restore_saved(self):
        if self._restore_attempted:
            return None
        self._restore_attempted = True
        try:
            credentials = self.vault.load()
        except StorageError:
            return _failure(500, "LOCAL_IO", "本机加密凭据无法读取")
        if not credentials:
            return None
        client = self.client_factory(credentials["username"], credentials["password"])
        try:
            client.prepare()
            client.submit()
        except CaptchaRequired:
            return self._new_challenge(client, credentials["username"], credentials["password"])
        except AuthError:
            self._discard_client(client)
            return None
        except Exception as error:
            self._discard_client(client)
            return self._map_exception(error)
        self._client = client
        self._authenticated = True
        client.config.password = ""
        client.config.username = ""
        return None

    @staticmethod
    def _discard_client(client):
        try:
            client.session.close()
        except Exception:
            pass

    def _fetch_snapshot(self, semester_id=None):
        if not self._authenticated or self._client is None:
            restored = self._restore_saved()
            if restored is not None:
                if restored.get("status") == 200 and restored.get("body", {}).get("needCaptcha"):
                    challenge = restored["body"]
                    result = _failure(401, "AUTH_REQUIRED", "\u8bf7\u8f93\u5165\u56fe\u5f62\u9a8c\u8bc1\u7801\u4ee5\u7ee7\u7eed\u767b\u5f55")
                    result["body"].update(needCaptcha=True, challengeId=challenge["challengeId"],
                                        imageDataUrl=challenge["imageDataUrl"])
                    return result
                return restored
        if not self._authenticated or self._client is None:
            cached = self._read_cached(semester_id)
            return cached or _failure(401, "AUTH_REQUIRED", "请先登录")
        if semester_id:
            cached = self._read_cached(semester_id)
            if cached:
                return cached
        try:
            table = load_course_table(self._client, semester_id)
            if not table.semester_id:
                return _failure(502, "INVALID_UPSTREAM_DATA", "未能确认当前学期，未保存课表")
            now = self.clock()
            settings = self._settings_value()
            start = settings["semesterStarts"].get(str(table.semester_id))
            snapshot = {
                "demo": False,
                "semesterId": str(table.semester_id),
                "semester_start": start,
                "current_week": _week_of(now.date(), start),
                "server_today": now.date().isoformat(),
                "updatedAt": now.isoformat(),
                "updated_at": now.isoformat(),
                "updated_ts": int(now.timestamp()),
                "stale": False,
                "unit_count": int(table.unit_count),
                "courses": [{
                    "name": activity.name,
                    "teachers": activity.teachers,
                    "room": activity.room,
                    "day": int(activity.day),
                    "units": list(activity.units),
                    "weeks": list(activity.weeks),
                } for activity in table.activities],
            }
            self.storage.save_snapshot(snapshot)
            self._snapshots[str(table.semester_id)] = snapshot
            return _response(200, snapshot)
        except Exception as error:
            failure = self._map_exception(error)
            if failure["status"] == 429:
                return failure
            cached = self._read_cached(semester_id or self._current_semester())
            return cached or failure

    def _current_semester(self):
        settings = self._settings_value()
        selected = settings.get("selectedSemesterId")
        if selected and selected in self._snapshots:
            return selected
        if self._snapshots:
            return max(self._snapshots, key=lambda key: self._snapshots[key].get("updatedAt", ""))
        return None

    def _get_settings(self):
        return self._settings_value()

    def _set_settings(self, body):
        current = self._settings_value()
        next_value = dict(current)
        known = {item["id"] for item in self._known_semesters()}
        if "backgroundRefresh" in body:
            if not isinstance(body["backgroundRefresh"], bool):
                return _failure(400, "BAD_REQUEST", "后台查询设置无效")
            next_value["backgroundRefresh"] = body["backgroundRefresh"]
        if "refreshIntervalHours" in body:
            value = body["refreshIntervalHours"]
            if not isinstance(value, int) or isinstance(value, bool) or value < 6:
                return _failure(400, "BAD_REQUEST", "刷新间隔不得短于 6 小时")
            next_value["refreshIntervalHours"] = value
        if "campus" in body:
            if body["campus"] not in ("south", "north"):
                return _failure(400, "BAD_REQUEST", "校区设置无效")
            next_value["campus"] = body["campus"]
        if "selectedSemesterId" in body:
            selected = body["selectedSemesterId"]
            if selected is not None and (not isinstance(selected, str) or selected not in known):
                return _failure(400, "BAD_REQUEST", "只能切换到本机已有课表的学期")
            next_value["selectedSemesterId"] = selected
        if "semesterStarts" in body:
            entries = body["semesterStarts"]
            if not isinstance(entries, dict):
                return _failure(400, "BAD_REQUEST", "学期起始日设置无效")
            checked = {}
            for semester, value in entries.items():
                if semester not in known:
                    return _failure(400, "BAD_REQUEST", "学期起始日只能对应本机已有学期")
                if value is not None:
                    try:
                        parsed = datetime.strptime(value, "%Y-%m-%d").date()
                    except (TypeError, ValueError):
                        return _failure(400, "BAD_REQUEST", "学期起始日必须为 YYYY-MM-DD")
                    if parsed.isoformat() != value or parsed.weekday() != 0:
                        return _failure(400, "BAD_REQUEST", "学期起始日必须为周一")
                checked[semester] = value
            next_value["semesterStarts"] = checked
        allowed = {"backgroundRefresh", "refreshIntervalHours", "campus",
                   "semesterStarts", "selectedSemesterId"}
        if not set(body).intersection(allowed):
            return _failure(400, "BAD_REQUEST", "至少需要一个设置项")
        self.storage.save_settings(next_value)
        self._settings = next_value
        return _response(200, next_value)

    def _route(self, path, body, method):
        parsed = urlsplit(path)
        route = parsed.path
        query = parse_qs(parsed.query, keep_blank_values=True)
        if route == "/api/health" and method == "GET":
            return _response(200, {"ok": True, "mode": "local"})
        if route == "/api/login" and method == "POST":
            if isinstance(body.get("challengeId"), str):
                return self._submit_captcha(body["challengeId"], body.get("captcha"))
            return self._start_login(body.get("username"), body.get("password"), body.get("remember", False))
        if route == "/api/logout" and method == "POST":
            self._discard_pending()
            if self._client is not None:
                self._discard_client(self._client)
            self._client = None
            self._authenticated = False
            self._restore_attempted = True
            try:
                self.vault.clear()
                self.storage.clear()
            except StorageError:
                return _failure(500, "LOCAL_IO", "本机会话清理失败")
            self._snapshots.clear()
            self._settings = {}
            return _response(200, {"ok": True})
        if route == "/api/semesters" and method == "GET":
            semesters = self._known_semesters()
            selected = self._settings_value().get("selectedSemesterId")
            current = selected if selected and any(item["id"] == selected for item in semesters) else None
            if current is None and semesters:
                current = self._current_semester()
            return _response(200, {"semesters": semesters, "currentId": current})
        if route == "/api/timetable" and method == "GET":
            requested = query.get("semesterId", [None])[0]
            cached_only = query.get("cached", [None])[0] == "1"
            if cached_only or requested:
                return self._read_cached(requested) or _failure(404, "NO_SNAPSHOT", "本机没有该学期的已同步课表")
            selected = self._settings_value().get("selectedSemesterId")
            if selected and selected in self._snapshots:
                return self._read_cached(selected)
            return self._fetch_snapshot()
        if route == "/api/settings" and method == "GET":
            return _response(200, self._get_settings())
        if route == "/api/settings" and method == "POST":
            return self._set_settings(body)
        if KNOWN_UNIMPLEMENTED.fullmatch(route):
            return _failure(501, "not_implemented", "此接口当前未实现")
        return _failure(404, "NOT_FOUND", "接口不存在")

    def handle(self, path, body=None, method=None):
        request_method = (method or ("GET" if body is None else "POST")).upper()
        request_body = body if isinstance(body, dict) else {}
        try:
            with self._lock:
                return self._route(path, request_body, request_method)
        except StorageError:
            return _failure(500, "LOCAL_IO", "本机数据读写失败")
        except Exception as error:
            # Never surface upstream HTML, URLs, credentials, or exception text.
            logger.warning("Local bridge request failed (%s)", type(error).__name__)
            return _failure(500, "LOCAL_IO", "本机请求处理失败")


__all__ = ["BridgeApi"]
