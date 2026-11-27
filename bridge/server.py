"""Local HTTP server for the shared Web client."""
import hmac
import os
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from .api import BridgeApi

ROOT = Path(__file__).resolve().parents[1]
STATIC_TYPES = {
    "/app.js": "application/javascript",
    "/style.css": "text/css",
    "/favicon.svg": "image/svg+xml",
    "/data/periods.js": "application/javascript",
    "/data/calendar_export.js": "application/javascript",
    "/data/periods.json": "application/json",
    "/data/timetable.js": "application/javascript",
    "/data/exams.js": "application/javascript",
    "/native/parse_html_table.js": "application/javascript",
    "/native/parse_exams.js": "application/javascript",
    "/native/local_bridge_client.js": "application/javascript",
}
MAX_BODY = 16 * 1024


def local_bridge_index():
    html = (ROOT / "web/index.html").read_text(encoding="utf-8")
    login = (ROOT / "web/native/network_login.html").read_text(encoding="utf-8")
    boot_marker = '<main id="boot"'
    app_marker = '<script defer src="/app.js"></script>'
    if boot_marker not in html or app_marker not in html:
        raise RuntimeError("local bridge web injection marker is missing")
    if os.name == "nt":
        remember = '<label class="remember-option"><input id="remember-credential" type="checkbox">在本机记住账号密码（仅 Windows DPAPI）</label>\n'
        login = login.replace('<div id="captcha-panel" hidden>', remember + '<div id="captcha-panel" hidden>', 1)
    else:
        notice = '<p class="captcha-note">当前系统不会保存账号密码；关闭桥服务后需重新登录。</p>\n'
        login = login.replace('<div id="captcha-panel" hidden>', notice + '<div id="captcha-panel" hidden>', 1)
    html = "\n".join(line for line in html.split("\n") if not any(marker in line for marker in (" data-grade-preview>", " data-profile-preview>", ' data-about-preview="offline"')))
    html = html.replace(boot_marker, login + "\n" + boot_marker, 1)
    scripts = '<script defer src="/native/local_bridge_client.js"></script>\n' + app_marker
    html = html.replace(app_marker, scripts, 1)
    html = html.replace("课格 · 离线样例", "课格 · 本地桥")
    html = html.replace('<p id="bar-update">离线样例</p>', '<p id="bar-update">本地桥接</p>')
    return html.encode("utf-8")


class BridgeHttpServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address, api, passcode, static_root=None):
        if not isinstance(passcode, str) or len(passcode) < 32:
            raise ValueError("bridge passcode must contain at least 192 bits")
        self.api = api
        self.passcode = passcode
        self.static_root = Path(static_root or ROOT)
        super(BridgeHttpServer, self).__init__(address, BridgeRequestHandler)


class BridgeRequestHandler(BaseHTTPRequestHandler):
    server_version = "KegeBridge"
    sys_version = ""

    def log_message(self, _format, *_args):
        # Do not log client IPs, query strings, headers, or user data.
        return

    def _headers(self, mime):
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")

    def _send(self, status, payload, mime="application/json; charset=utf-8"):
        data = payload if isinstance(payload, bytes) else json.dumps(
            payload, ensure_ascii=False, separators=(",", ":")
        ).encode("utf-8")
        self.send_response(status)
        self._headers(mime)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _authorized(self):
        value = self.headers.get("Authorization", "")
        prefix = "Bearer "
        candidate = value[len(prefix):] if value.startswith(prefix) else ""
        return bool(candidate) and hmac.compare_digest(candidate, self.server.passcode)

    def _api(self, method):
        if not self._authorized():
            self._send(403, {"code": "BRIDGE_AUTH_REQUIRED", "error": "本机桥访问口令无效或缺失"})
            return
        body = None
        if method == "POST":
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if self.headers.get("Content-Type", "").split(";", 1)[0].strip().lower() != "application/json":
                self._send(400, {"code": "BAD_REQUEST", "error": "请求必须使用 JSON"})
                return
            if length <= 0 or length > MAX_BODY:
                self._send(400, {"code": "BAD_REQUEST", "error": "请求内容长度无效"})
                return
            try:
                body = json.loads(self.rfile.read(length).decode("utf-8"))
            except (UnicodeDecodeError, ValueError):
                self._send(400, {"code": "BAD_REQUEST", "error": "请求 JSON 格式无效"})
                return
            if not isinstance(body, dict):
                self._send(400, {"code": "BAD_REQUEST", "error": "请求 JSON 必须是对象"})
                return
        result = self.server.api.handle(self.path, body, method)
        self._send(result["status"], result["body"])

    def do_GET(self):
        route = urlsplit(self.path).path
        if route.startswith("/api/"):
            self._api("GET")
            return
        if route in ("/", "/index.html"):
            self._send(200, local_bridge_index(), "text/html; charset=utf-8")
            return
        mime = STATIC_TYPES.get(route)
        if mime:
            path = self.server.static_root / "web" / route.lstrip("/")
            try:
                resolved = path.resolve(strict=True)
                base = (self.server.static_root / "web").resolve()
                if base not in resolved.parents or not resolved.is_file():
                    raise OSError("outside web root")
                self._send(200, resolved.read_bytes(), mime + "; charset=utf-8")
                return
            except OSError:
                pass
        self._send(404, {"code": "NOT_FOUND", "error": "资源不存在"})

    def do_POST(self):
        if urlsplit(self.path).path.startswith("/api/"):
            self._api("POST")
            return
        self._send(404, {"code": "NOT_FOUND", "error": "资源不存在"})

    def do_PUT(self):
        self._send(405, {"code": "METHOD_NOT_ALLOWED", "error": "本机桥不接受此方法"})

    def do_PATCH(self):
        self._send(405, {"code": "METHOD_NOT_ALLOWED", "error": "本机桥不接受此方法"})

    def do_DELETE(self):
        self._send(405, {"code": "METHOD_NOT_ALLOWED", "error": "本机桥不接受此方法"})

    def do_OPTIONS(self):
        self._send(405, {"code": "METHOD_NOT_ALLOWED", "error": "本机桥不开放跨域访问"})


__all__ = ["BridgeHttpServer", "BridgeRequestHandler", "local_bridge_index"]
