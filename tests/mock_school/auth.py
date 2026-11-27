"""只绑定 127.0.0.1 的 CAS/EAMS 合成服务，禁止外部请求和真实凭据。"""
from contextlib import contextmanager, ExitStack
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit, urlunsplit


USER = "fixture-user"
PASSWORD = "fixture-password"
CAPTCHA = "2468"
SALT = "fixture-salt-16x"
CAPTCHA_PNG = b"\x89PNG\r\nfixture-captcha"


class FixtureServer(ThreadingHTTPServer):
    # requests 会保持连接；测试退出时不应因空闲的 handler 线程阻塞进程。
    daemon_threads = True


def _cookie(handler, name):
    parsed = SimpleCookie(handler.headers.get("Cookie", ""))
    return parsed.get(name).value if parsed.get(name) else ""


def _redirect(service, ticket):
    parts = urlsplit(service)
    query = parse_qs(parts.query, keep_blank_values=True)
    query["ticket"] = [ticket]
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query, doseq=True), ""))


def _send(handler, status, body=b"", content_type="text/html; charset=utf-8", headers=()):
    handler.send_response(status)
    handler.send_header("Connection", "close")
    for name, value in headers:
        handler.send_header(name, value)
    handler.send_header("Content-Type", content_type)
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    if body:
        handler.wfile.write(body)


def _login_page(error="", captcha=False):
    error_html = '<div id="msg">{}</div>'.format(error) if error else ""
    captcha_html = '<img id="captchaImg" src="/authserver/getCaptcha.htl">' if captcha else '<img id="captchaImg">'
    return ("""
    <form><input id="cllt" value="fidoLogin"></form>
    <form><input id="cllt" value="smsLogin"></form>
    <form><input id="cllt" value="userNameLogin">
      <input id="dllt" value="generalLogin"><input id="execution" value="fixture-execution">
      <input id="pwdEncryptSalt" value="{salt}"><input id="lt" value="fixture-lt"></form>
    <form><input id="cllt" value="qrLogin"></form>
    {error}{captcha}
    """).format(salt=SALT, error=error_html, captcha=captcha_html).encode("utf-8")


class AuthHandler(BaseHTTPRequestHandler):
    def log_message(self, _format, *_args):
        pass

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/authserver/login":
            service = parse_qs(urlsplit(self.path).query).get("service", [""])[0]
            if _cookie(self, "CASTGC") == "fixture-cas" and service:
                _send(self, 302, headers=(("Location", _redirect(service, "fixture-ticket")),))
                return
            _send(self, 200, _login_page(captcha=self.server.state.captcha_required))
            return
        if path == "/authserver/getCaptcha.htl":
            _send(self, 200, CAPTCHA_PNG, "image/png")
            return
        _send(self, 404, b"fixture auth route not found", "text/plain; charset=utf-8")

    def do_POST(self):
        if urlsplit(self.path).path != "/authserver/login":
            _send(self, 404, b"fixture auth route not found", "text/plain; charset=utf-8")
            return
        length = int(self.headers.get("Content-Length", "0"))
        form = parse_qs(self.rfile.read(length).decode("utf-8"), keep_blank_values=True)
        service = parse_qs(urlsplit(self.path).query).get("service", [""])[0]
        required = {"username": USER, "cllt": "userNameLogin", "dllt": "generalLogin",
                    "execution": "fixture-execution"}
        if any(form.get(key, [""])[0] != value for key, value in required.items()):
            _send(self, 200, _login_page("用户名或密码错误", captcha=self.server.state.captcha_required))
            return
        if not form.get("password", [""])[0]:
            _send(self, 200, _login_page("密码错误", captcha=self.server.state.captcha_required))
            return
        if self.server.state.captcha_required and form.get("captcha", [""])[0] != CAPTCHA:
            _send(self, 200, _login_page("验证码错误", captcha=True))
            return
        headers = (("Set-Cookie", "CASTGC=fixture-cas; Path=/; HttpOnly"),
                   ("Location", _redirect(service, "fixture-ticket")))
        _send(self, 302, headers=headers)


class EamsHandler(BaseHTTPRequestHandler):
    def log_message(self, _format, *_args):
        pass

    def do_GET(self):
        path = urlsplit(self.path).path
        ticket = parse_qs(urlsplit(self.path).query).get("ticket", [""])[0]
        if path == "/eams/ssoLogin.action" and (ticket == "fixture-ticket" or _cookie(self, "EAMS") == "fixture-session"):
            _send(self, 200, b"fixture eams session", "text/plain; charset=utf-8",
                  (("Set-Cookie", "EAMS=fixture-session; Path=/eams; HttpOnly"),))
            return
        if path == "/eams/courseTableForStd.action" and _cookie(self, "EAMS") == "fixture-session":
            if self.server.state.timetable_fixture:
                page = (b'<script>var semesters:{y0:[{id:701,schoolYear:"2026-2027",name:"1"}]}; '
                        b'bg.form.addInput(form,"ids","701");</script>')
            else:
                page = b'<script>bg.form.addInput(form,"ids","701");</script>'
            _send(self, 200, page)
            return
        _send(self, 302, headers=(("Location", self.server.auth_login_url),))

    def do_POST(self):
        if (not self.server.state.timetable_fixture or
                urlsplit(self.path).path != "/eams/courseTableForStd!courseTable.action" or
                _cookie(self, "EAMS") != "fixture-session"):
            _send(self, 404, b"fixture route not found", "text/plain; charset=utf-8")
            return
        length = int(self.headers.get("Content-Length", "0"))
        form = parse_qs(self.rfile.read(length).decode("ascii"), keep_blank_values=True)
        expected = {"ignoreHead": ["1"], "setting.kind": ["std"], "startWeek": [""],
                    "semester.id": ["701"], "ids": ["701"]}
        if form != expected:
            _send(self, 400, b"unexpected fixture request", "text/plain; charset=utf-8")
            return
        fixture = Path(__file__).resolve().parents[2] / "contract" / "fixtures" / "preview.js"
        body = self.server.state.timetable_body
        _send(self, 200, fixture.read_bytes() if body is None else body(), "application/javascript; charset=utf-8")


@contextmanager
def serve_auth(captcha_required=False, timetable_fixture=False, timetable_body=None):
    state = type("State", (), {"captcha_required": captcha_required,
                                "timetable_fixture": timetable_fixture})()
    state.timetable_body = timetable_body
    with ExitStack() as cleanup:
        # 两个地址都走本机回环，但主机名不同，保留生产代码按主机名
        # 区分 authserver 与 EAMS 的语义；localhost 不依赖外部 DNS。
        auth = cleanup.enter_context(FixtureServer(("127.0.0.1", 0), AuthHandler))
        eams = cleanup.enter_context(FixtureServer(("127.0.0.1", 0), EamsHandler))
        auth.state = state
        eams.state = state
        eams.auth_login_url = "http://127.0.0.1:{}/authserver/login".format(auth.server_port)
        workers = []
        for server in (auth, eams):
            worker = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
            worker.start()
            workers.append(worker)
            cleanup.callback(worker.join)
            cleanup.callback(server.shutdown)
        auth_base = "http://127.0.0.1:{}/authserver".format(auth.server_port)
        eams_base = "http://localhost:{}/eams".format(eams.server_port)
        yield auth_base, eams_base
