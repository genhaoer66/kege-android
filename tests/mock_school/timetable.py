"""仅在测试机回环地址上提供虚构课表，不读取或代理任何外部请求。"""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import parse_qs


FIXTURE = Path(__file__).resolve().parents[2] / 'contract/fixtures/preview.js'
PAGE = '/mock/courseTableForStd.action'
QUERY = '/mock/courseTableForStd!courseTable.action'
PAGE_HTML = b'<script>bg.form.addInput(form,"ids","701"); bg.form.addInput(form,"ids","702");</script>'
EXPECTED_FORM = {
    'ignoreHead': ['1'], 'setting.kind': ['std'], 'startWeek': [''],
    'semester.id': ['sample-term'], 'ids': ['701'],
}


class TimetableHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def reply(self, status, payload, mime='text/plain'):
        self.send_response(status)
        self.send_header('Content-Type', mime + '; charset=utf-8')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.path == PAGE:
            self.reply(200, PAGE_HTML, 'text/html')
        else:
            self.reply(404, b'fixture route not found')

    def do_POST(self):
        if self.path != QUERY:
            self.reply(404, b'fixture route not found')
            return
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 4096:
                raise ValueError('invalid body length')
            form = parse_qs(self.rfile.read(length).decode('ascii'), keep_blank_values=True, strict_parsing=True)
        except ValueError:
            self.reply(400, b'invalid fixture request')
            return
        if form.get('ids') != EXPECTED_FORM['ids']:
            self.reply(200, '没有权限'.encode('utf-8'))
        elif form != EXPECTED_FORM:
            self.reply(400, b'expected full-term fixture form')
        elif self.server.throttled:
            self.reply(200, '请不要过快点击'.encode('utf-8'))
        else:
            self.reply(200, FIXTURE.read_bytes(), 'application/javascript')


@contextmanager
def serve_timetable(throttled=False):
    with ThreadingHTTPServer(('127.0.0.1', 0), TimetableHandler) as server:
        server.throttled = throttled
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield 'http://127.0.0.1:{}/mock'.format(server.server_port)
        finally:
            server.shutdown()
            worker.join()
