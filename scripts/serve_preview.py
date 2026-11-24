"""Serve the same offline preview as Android, on loopback only."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
ROUTES = {
    "/": ("web/index.html", "text/html"),
    "/index.html": ("web/index.html", "text/html"),
    "/app.js": ("web/app.js", "application/javascript"),
    "/style.css": ("web/style.css", "text/css"),
    "/favicon.svg": ("web/favicon.svg", "image/svg+xml"),
    "/data/periods.js": ("web/data/periods.js", "application/javascript"),
    "/data/periods.json": ("web/data/periods.json", "application/json"),
    "/api/timetable": ("contract/golden/preview.json", "application/json"),
}


class PreviewHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        resource = ROUTES.get(urlsplit(self.path).path)
        if resource is None:
            self.send_error(404)
            return
        path, mime = resource
        data = (ROOT / path).read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mime + "; charset=UTF-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), PreviewHandler) as server:
        print("http://127.0.0.1:{}/".format(server.server_port), flush=True)
        server.serve_forever()
