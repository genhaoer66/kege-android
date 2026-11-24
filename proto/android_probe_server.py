"""Synthetic HTTP/HTTPS fixture for the isolated Android bridge probe."""
from contextlib import contextmanager, ExitStack
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from http.cookies import SimpleCookie
import ssl
from threading import Thread
from threading import Event


class ProbeHandler(BaseHTTPRequestHandler):
    def log_message(self, _format, *_args):
        pass

    def do_GET(self):
        if self.server.is_tls and self.path == "/secure/set-scoped":
            body = b"scoped"
            self.send_response(200)
            self.send_header("Set-Cookie", "scoped_fixture=demo; Path=/secure; Secure; HttpOnly")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if self.server.is_tls and self.path == "/start":
            self.send_response(302)
            self.send_header("Set-Cookie", "auth_fixture=demo; Path=/; Secure; HttpOnly")
            self.send_header("Set-Cookie", "scoped_fixture=demo; Path=/secure; Secure; HttpOnly")
            self.send_header("Set-Cookie", "host_fixture=demo; Path=/; HttpOnly")
            self.send_header("Location", "http://10.0.2.2:{}/landing".format(self.server.plain_port))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if self.path == "/landing" or (self.server.is_tls and self.path in ("/verify", "/secure/verify")):
            cookies = SimpleCookie(self.headers.get("Cookie", ""))
            result = {name: name in cookies for name in ("auth_fixture", "host_fixture", "scoped_fixture")}
            body = json.dumps(result, sort_keys=True).encode("ascii")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if not self.server.is_tls and self.path == "/set":
            body = b"set"
            self.send_response(200)
            self.send_header("Set-Cookie", "plain_probe=plain; Path=/")
            self.send_header("Set-Cookie", "secure_probe=secure; Path=/; Secure")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if not self.server.is_tls and self.path == "/inspect":
            cookies = SimpleCookie(self.headers.get("Cookie", ""))
            result = {name: name in cookies for name in ("plain_probe", "secure_probe")}
            body = json.dumps(result, sort_keys=True).encode("ascii")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_error(404)


@contextmanager
def running(cert, key, tls_port=0, plain_port=0):
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(cert, key)
    with ExitStack() as cleanup:
        # The Android emulator maps 10.0.2.2 to the host loopback; do not expose
        # this cookie fixture to the LAN.
        plain = cleanup.enter_context(ThreadingHTTPServer(("127.0.0.1", plain_port), ProbeHandler))
        secure = cleanup.enter_context(ThreadingHTTPServer(("127.0.0.1", tls_port), ProbeHandler))
        secure.socket = context.wrap_socket(secure.socket, server_side=True)
        for server, is_tls in ((plain, False), (secure, True)):
            server.is_tls = is_tls
            server.plain_port = plain.server_port
            worker = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
            worker.start()
            cleanup.callback(worker.join)
            cleanup.callback(server.shutdown)
        yield {"http": plain.server_port, "https": secure.server_port}


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cert")
    parser.add_argument("key")
    parser.add_argument("--tls-port", type=int, default=0)
    parser.add_argument("--plain-port", type=int, default=0)
    arguments = parser.parse_args()
    with running(arguments.cert, arguments.key, arguments.tls_port, arguments.plain_port) as ports:
        print("TLS port: {}  HTTP port: {}".format(ports["https"], ports["http"]), flush=True)
        try:
            Event().wait()
        except KeyboardInterrupt:
            pass