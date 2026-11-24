"""通过真实的回环 HTTP 验证两种客户端读取同一份合成课表。"""
import json
import os
from pathlib import Path
import subprocess
from types import SimpleNamespace
import unittest

import requests

from core_py.course import CourseError, fetch_course_table, fetch_ids_candidates
from mock_school.timetable import serve_timetable
from scripts.generate_golden import snapshot_text


ROOT = Path(__file__).resolve().parents[1]


class TimetableHttpTest(unittest.TestCase):
    def setUp(self):
        self.session = requests.Session()
        self.session.trust_env = False
        self.addCleanup(self.session.close)

    def client(self, base):
        return SimpleNamespace(config=SimpleNamespace(eams_base=base, http_timeout=3), session=self.session)

    def test_python_reads_synthetic_page_and_matches_golden(self):
        with serve_timetable() as base:
            page = self.session.get(base + '/courseTableForStd.action', timeout=3)
            page.raise_for_status()
            _, record = fetch_ids_candidates(page.text)[0]
            response = fetch_course_table(self.client(base), 'sample-term', record)
            golden = json.loads((ROOT / 'contract/golden/preview.json').read_text(encoding='utf-8'))
            self.assertEqual(snapshot_text(response), {key: golden[key] for key in ('unit_count', 'courses')})

    def test_incomplete_full_term_forms_are_rejected(self):
        form = {'ignoreHead': '1', 'setting.kind': 'std', 'semester.id': 'sample-term', 'ids': '701'}
        with serve_timetable() as base:
            path = base + '/courseTableForStd!courseTable.action'
            for invalid in (form, dict(form, startWeek='1'), dict(form, startWeek='', **{'project.id': '9'})):
                with self.subTest(form=invalid):
                    response = self.session.post(path, data=invalid, timeout=3)
                    self.assertEqual(response.status_code, 400)
                    self.assertEqual(response.text, 'expected full-term fixture form')

    def test_python_rejects_wrong_record_and_throttle(self):
        with serve_timetable() as base, self.assertRaisesRegex(CourseError, '没有权限'):
            fetch_course_table(self.client(base), 'sample-term', '702')
        with serve_timetable(throttled=True) as base, self.assertRaisesRegex(CourseError, '过快点击'):
            fetch_course_table(self.client(base), 'sample-term', '701')

    def test_node_reads_synthetic_page_and_matches_golden(self):
        with serve_timetable() as base:
            subprocess.run(['node', '--test', 'tests/timetable_http.test.js'], cwd=str(ROOT),
                           env=dict(os.environ, KEGE_MOCK_BASE=base), timeout=20, check=True)
