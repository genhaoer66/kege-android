"""Local-only synthetic CAS/EAMS service for the Android network-shell test APK."""
from contextlib import contextmanager, ExitStack
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import ssl
from threading import Thread
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "contract/fixtures/preview.js"
# Valid 1x1 PNG, generated for this test fixture only.
CAPTCHA_PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
    "0000000b49444154789c636000020000050001a5f645400000000049454e44ae426082"
)


class LocalOnlyServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class FixtureState:
    def __init__(self, captcha_required):
        self.captcha_required = captcha_required
        self.expire_eams_once = False
        self.offline = False
        self.timetable_checks = 0
        self.credential_posts = 0
        self.silent_sso_checks = 0
        self.sso_accepts = 0
        self.timetable_posts = 0


def _send(handler, status, body=b"", content_type="text/html; charset=utf-8", headers=()):
    handler.send_response(status)
    handler.send_header("Connection", "close")
    handler.send_header("Cache-Control", "no-store")
    for name, value in headers:
        handler.send_header(name, value)
    handler.send_header("Content-Type", content_type)
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    if body:
        handler.wfile.write(body)


def _cookie(handler, name):
    cookies = SimpleCookie(handler.headers.get("Cookie", ""))
    return cookies[name].value if name in cookies else ""


def _login_page(captcha=False, message=""):
    challenge = '<div id="msg">{}</div>'.format(message) if message else ""
    captcha_image = '<img id="captchaImg" src="/authserver/getCaptcha.htl">' if captcha else '<img id="captchaImg">'
    return ("""
    <html><body><form>
      <input id="cllt" value="fidoLogin"><input id="cllt" value="smsLogin">
      <input id="cllt" value="userNameLogin"><input id="dllt" value="generalLogin">
      <input id="execution" value="fixture-execution">
      <input id="pwdEncryptSalt" value="fixture-salt-16x">
      <input id="lt" value="fixture-lt">
    </form>{message}{captcha}</body></html>
    """).format(message=challenge, captcha=captcha_image).encode("utf-8")


class LocalFixtureHandler(BaseHTTPRequestHandler):
    def log_message(self, _format, *_args):
        pass

    def do_GET(self):
        path = urlsplit(self.path).path
        if self.server.state.offline:
            _send(self, 503, b"fixture network unavailable", "text/plain; charset=utf-8")
            return
        if self.server.is_auth and path == "/authserver/login":
            service = parse_qs(urlsplit(self.path).query).get("service", [""])[0]
            if _cookie(self, "CASTGC") == "fixture-cas" and service == self.server.eams_service:
                self.server.state.silent_sso_checks += 1
                print("FIXTURE AUTH silent SSO", flush=True)
                location = service + ("&" if "?" in service else "?") + "ticket=fixture-ticket"
                _send(self, 302, b"", headers=(("Location", location),))
                return
            print("FIXTURE AUTH login page", flush=True)
            _send(self, 200, _login_page(captcha=self.server.captcha_required))
            return
        if self.server.is_auth and path == "/authserver/getCaptcha.htl":
            print("FIXTURE AUTH captcha image", flush=True)
            _send(self, 200, CAPTCHA_PNG, "image/png")
            return
        if not self.server.is_auth and path == "/eams/ssoLogin.action":
            print("FIXTURE EAMS SSO callback", flush=True)
            ticket = parse_qs(urlsplit(self.path).query).get("ticket", [""])[0]
            if ticket != "fixture-ticket":
                _send(self, 403, b"fixture ticket rejected", "text/plain; charset=utf-8")
                return
            self.server.state.sso_accepts += 1
            _send(self, 200, b"fixture session", "text/plain; charset=utf-8",
                  (("Set-Cookie", "EAMS=fixture-session; Path=/eams; HttpOnly"),))
            return
        if not self.server.is_auth and path == "/eams/courseTableForStd.action":
            self.server.state.timetable_checks += 1
            print("FIXTURE EAMS timetable page", flush=True)
            if self.server.state.expire_eams_once:
                self.server.state.expire_eams_once = False
                _send(self, 401, b"fixture EAMS session expired", "text/plain; charset=utf-8")
                return
            if _cookie(self, "EAMS") != "fixture-session":
                _send(self, 401, b"fixture session required", "text/plain; charset=utf-8")
                return
            _send(self, 200, b'<script>bg.form.addInput(form,"ids","701");</script>')
            return
        _send(self, 404, b"fixture route not found", "text/plain; charset=utf-8")

    def do_POST(self):
        if self.server.state.offline:
            _send(self, 503, b"fixture network unavailable", "text/plain; charset=utf-8")
            return
        if not self.server.is_auth or urlsplit(self.path).path != "/authserver/login":
            _send(self, 404, b"fixture route not found", "text/plain; charset=utf-8")
            return
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= 8192:
            _send(self, 400, b"invalid fixture request", "text/plain; charset=utf-8")
            return
        form = parse_qs(self.rfile.read(length).decode("utf-8"), keep_blank_values=True)
        service = parse_qs(urlsplit(self.path).query).get("service", [""])[0]
        valid = (form.get("username", [""])[0] == "fixture-user" and
                 form.get("password", [""])[0] not in ("", "fixture-password") and
                 form.get("cllt", [""])[0] == "userNameLogin" and
                 form.get("dllt", [""])[0] == "generalLogin" and
                 form.get("execution", [""])[0] == "fixture-execution" and
                 service == self.server.eams_service)
        if not valid:
            _send(self, 200, _login_page(self.server.captcha_required, "用户名或密码错误"))
            return
        self.server.state.credential_posts += 1
        print("FIXTURE AUTH credential login", flush=True)
        captcha = form.get("captcha", [""])[0]
        if self.server.captcha_required and captcha != "2468":
            _send(self, 200, _login_page(True, "验证码错误" if captcha else "请输入验证码"))
            return
        location = service + ("&" if "?" in service else "?") + "ticket=fixture-ticket"
        _send(self, 302, b"", headers=(
            ("Set-Cookie", "CASTGC=fixture-cas; Path=/; Secure; HttpOnly"),
            ("Location", location),
        ))

    def do_POST_eams(self):
        pass


class EamsHandler(LocalFixtureHandler):
    def do_GET(self):
        return super().do_GET()

    def do_POST(self):
        if self.server.state.offline:
            _send(self, 503, b"fixture network unavailable", "text/plain; charset=utf-8")
            return
        if self.server.is_auth or urlsplit(self.path).path != "/eams/courseTableForStd!courseTable.action":
            _send(self, 404, b"fixture route not found", "text/plain; charset=utf-8")
            return
        self.server.state.timetable_posts += 1
        print("FIXTURE EAMS timetable query", flush=True)
        if _cookie(self, "EAMS") != "fixture-session":
            _send(self, 401, b"fixture session required", "text/plain; charset=utf-8")
            return
        length = int(self.headers.get("Content-Length", "0"))
        form = parse_qs(self.rfile.read(length).decode("utf-8"), keep_blank_values=True)
        expected = {"ignoreHead": "1", "setting.kind": "std", "startWeek": "",
                    "semester.id": "fixture-term", "ids": "701"}
        if any(form.get(key, [None])[0] != value for key, value in expected.items()):
            _send(self, 400, b"unexpected fixture query", "text/plain; charset=utf-8")
            return
        _send(self, 200, FIXTURE.read_bytes(), "application/javascript; charset=utf-8")


USB_AUTH_PORT = 19443
USB_EAMS_PORT = 19080


@contextmanager
def running(cert, key, captcha_required=False, *, usb=False):
    tls_context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls_context.minimum_version = ssl.TLSVersion.TLSv1_2
    tls_context.load_cert_chain(str(cert), str(key))
    with ExitStack() as cleanup:
        state = FixtureState(captcha_required)
        auth = cleanup.enter_context(LocalOnlyServer(("127.0.0.1", USB_AUTH_PORT if usb else 0), LocalFixtureHandler))
        eams = cleanup.enter_context(LocalOnlyServer(("127.0.0.1", USB_EAMS_PORT if usb else 0), EamsHandler))
        auth.eams_service = "{}:{}/eams/ssoLogin.action".format(
            "https://127.0.0.1" if usb else "http://10.0.2.2", eams.server_port)
        auth.is_auth = True
        auth.captcha_required = captcha_required
        auth.state = state
        eams.is_auth = False
        eams.captcha_required = captcha_required
        eams.state = state
        auth.socket = tls_context.wrap_socket(auth.socket, server_side=True)
        if usb:
            eams.socket = tls_context.wrap_socket(eams.socket, server_side=True)
        workers = []
        for server in (auth, eams):
            worker = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
            worker.start()
            workers.append(worker)
            cleanup.callback(worker.join)
            cleanup.callback(server.shutdown)
        yield {"auth": auth.server_port, "eams": eams.server_port, "state": state}


def main():
    import argparse
    from threading import Event
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cert")
    parser.add_argument("key")
    parser.add_argument("--captcha", action="store_true")
    args = parser.parse_args()
    with running(args.cert, args.key, args.captcha) as ports:
        print("LOCAL FIXTURE ONLY — auth TLS port: {}  EAMS HTTP port: {}".format(ports["auth"], ports["eams"]), flush=True)
        Event().wait()


if __name__ == "__main__":
    main()
