"""Synthetic redirect and cookie endpoints, bound to IPv4 loopback only."""
import argparse
from contextlib import contextmanager, ExitStack
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import ssl
from threading import Thread


class FixtureHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        port = self.server.plain_port
        if self.server.tls and self.path == "/start":
            self.send_response(302)
            self.send_header("Set-Cookie", "auth_fixture=demo; Path=/; Secure; HttpOnly")
            self.send_header("Set-Cookie", "scoped_fixture=demo; Path=/secure; Secure; HttpOnly")
            self.send_header("Set-Cookie", "host_fixture=demo; Path=/; HttpOnly")
            self.send_header("Location", "http://127.0.0.1:{}/landing".format(port))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", "0")
            self.end_headers()
        elif (self.server.tls and self.path in ("/verify", "/secure/verify")) or (
            not self.server.tls and self.path == "/landing"
        ):
            cookies = SimpleCookie(self.headers.get("Cookie", ""))
            observed = {
                name: name in cookies for name in ("auth_fixture", "scoped_fixture", "host_fixture")
            }
            body = json.dumps(observed, sort_keys=True).encode("ascii")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_error(404)

    def log_message(self, _format, *_args):
        pass


@contextmanager
def running(cert, key, tls_port=0, plain_port=0):
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.load_cert_chain(cert, key)
    with ExitStack() as cleanup:
        plain = cleanup.enter_context(ThreadingHTTPServer(("127.0.0.1", plain_port), FixtureHandler))
        secure = cleanup.enter_context(ThreadingHTTPServer(("127.0.0.1", tls_port), FixtureHandler))
        secure.socket = context.wrap_socket(secure.socket, server_side=True)
        for server, tls in ((plain, False), (secure, True)):
            server.tls = tls
            server.plain_port = plain.server_port
            worker = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
            worker.start()
            cleanup.callback(worker.join)
            cleanup.callback(server.shutdown)
        yield (
            "https://localhost:{}".format(secure.server_port),
            "http://127.0.0.1:{}".format(plain.server_port),
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cert", help="local test certificate PEM")
    parser.add_argument("key", help="local test key PEM")
    parser.add_argument("--tls-port", type=int, default=8767)
    parser.add_argument("--plain-port", type=int, default=8768)
    arguments = parser.parse_args()
    from threading import Event
    with running(arguments.cert, arguments.key, arguments.tls_port, arguments.plain_port) as origins:
        print("TLS: {}  HTTP: {}".format(*origins), flush=True)
        try:
            Event().wait()
        except KeyboardInterrupt:
            pass
