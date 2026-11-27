"""Serve the same offline preview as Android, on loopback only."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
import json
import re

ROOT = Path(__file__).resolve().parents[1]
ROUTES = {
    "/": ("web/index.html", "text/html"),
    "/index.html": ("web/index.html", "text/html"),
    "/app.js": ("web/app.js", "application/javascript"),
    "/style.css": ("web/style.css", "text/css"),
    "/favicon.svg": ("web/favicon.svg", "image/svg+xml"),
    "/data/periods.js": ("web/data/periods.js", "application/javascript"),
    "/data/calendar_export.js": ("web/data/calendar_export.js", "application/javascript"),
    "/data/periods.json": ("web/data/periods.json", "application/json"),
    "/data/timetable.js": ("web/data/timetable.js", "application/javascript"),
    "/native/parse_html_table.js": ("web/native/parse_html_table.js", "application/javascript"),
    "/native/parse_exams.js": ("web/native/parse_exams.js", "application/javascript"),
    "/data/exams.js": ("web/data/exams.js", "application/javascript"),
    "/data/exams_preview.json": ("contract/fixtures/exams_preview.json", "application/json"),
    "/native/parse_grades.js": ("web/native/parse_grades.js", "application/javascript"),
    "/data/grades.js": ("web/data/grades.js", "application/javascript"),
    "/native/about_config.js": ("web/native/about_config.js", "application/javascript"),
    "/data/about_preview.js": ("web/data/about_preview.js", "application/javascript"),
    "/data/grades_preview.txt": ("contract/fixtures/grades_synthetic.html", "text/plain"),
    "/api/timetable": ("contract/golden/preview.json", "application/json"),
}


class PreviewHandler(BaseHTTPRequestHandler):
    def _json_response(self, status, value):
        data = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=UTF-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        route = urlsplit(self.path).path
        if route == "/api/semesters":
            self._json_response(200, {"semesters": [], "currentId": None})
            return
        if re.fullmatch(r"/api/(exams|grades|profile|plan|elect|evaluate|free_listen|exemption|todo)", route):
            self._json_response(501, {"code": "not_implemented", "error": "此接口当前未实现"})
            return
        resource = ROUTES.get(route)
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
