"""Synthetic CAS CAPTCHA shapes, cross-checked with the JS parser."""
import json
from pathlib import Path
import subprocess
import unittest

from core_py.login_page import parse_login_page


class CaptchaSwitchTest(unittest.TestCase):
    def test_python_and_javascript_match_for_synthetic_forms(self):
        image = '<img id="captchaImg" alt height="40">'
        enabled = '<script>var needCaptcha = ""; var captchaSwitch = "1";</script>'
        cases = [
            (image + enabled, True),
            (image + '<script>captchaSwitch=1;</script>', True),
            (image + enabled.replace('"1"', '"0"'), False),
            (image + enabled.replace('"1"', '"10"'), None),
            (image + enabled + '<script>captchaSwitch=0;</script>', None),
            (image + enabled + enabled, None),
            (image, None),
            (enabled, False),
            (image + '<!-- ' + enabled + ' -->', None),
            (image + '<script>/* captchaSwitch=1; */ // captchaSwitch=0;</script>', None),
            (image + '<script>var text = "captchaSwitch=1;";</script>', None),
            (image.replace(' alt', ' src="fixture"') + enabled.replace('"1"', '"0"'), True),
        ]
        expected = [value for _, value in cases]
        pages = [html for html, _ in cases]
        self.assertEqual([parse_login_page(html)[1] for html in pages], expected)
        result = subprocess.check_output([
            'node', '-e', "const fs=require('node:fs'), {parseLoginPage}=require('./web/native/session');"
            "console.log(JSON.stringify(JSON.parse(fs.readFileSync(0,'utf8')).map(x=>parseLoginPage(x).hasCaptcha)));",
        ], input=json.dumps(pages), encoding='utf-8', cwd=Path(__file__).resolve().parents[1])
        self.assertEqual(json.loads(result), expected)
