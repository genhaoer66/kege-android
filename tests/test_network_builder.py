"""Network APK asset composition stays isolated from the offline preview."""
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from build_network_apk import NATIVE_SOURCES, PREVIEW_ASSETS, build, network_index, t04_endpoints


class NetworkBuilderTests(unittest.TestCase):
    def test_network_index_injects_modules_and_uses_network_label(self):
        html = network_index()
        self.assertNotIn("离线样例", html)
        self.assertIn("课格 · 本机网络联调", html)
        self.assertIn('id="bar-update">本机联调</p>', html)
        self.assertIn('id="login-captcha"', html)
        self.assertNotIn('id="login"', (ROOT / "web/index.html").read_text(encoding="utf-8"))
        self.assertNotIn('id="login-captcha"', (ROOT / "web/index.html").read_text(encoding="utf-8"))
        positions = [html.index('/native/' + name) for name in NATIVE_SOURCES]
        self.assertEqual(positions, sorted(positions))
        self.assertLess(html.index("/native/bootstrap.js"), html.index('src="/app.js"'))
        self.assertIn("data/periods.js", PREVIEW_ASSETS)
        self.assertIn("data/calendar_export.js", PREVIEW_ASSETS)
        self.assertIn('src="/data/calendar_export.js"', html)
        self.assertIn("data/periods.json", PREVIEW_ASSETS)
        self.assertIn("data/timetable.js", PREVIEW_ASSETS)
        self.assertIn("data/exams.js", PREVIEW_ASSETS)
        self.assertIn("native/parse_html_table.js", PREVIEW_ASSETS)
        self.assertIn("native/parse_exams.js", PREVIEW_ASSETS)
        self.assertNotIn("native/about_config.js", PREVIEW_ASSETS)
        self.assertNotIn("data/about_preview.js", PREVIEW_ASSETS)
        self.assertNotIn("about_config.js", NATIVE_SOURCES)
        self.assertNotIn('data-about-preview', html)
        self.assertNotIn('id="about-preview"', html)
        self.assertNotIn("native/parse_grades.js", PREVIEW_ASSETS)
        self.assertNotIn("data/grades.js", PREVIEW_ASSETS)
        self.assertNotIn("data/grades_preview.txt", PREVIEW_ASSETS)
        self.assertNotIn('src="/native/parse_grades.js"', html)
        self.assertNotIn('src="/data/grades.js"', html)
        self.assertNotIn("data/exams_preview.json", PREVIEW_ASSETS)
        self.assertNotIn("exam_query_mock.js", NATIVE_SOURCES)
        self.assertNotIn("native/exam_query_mock.js", PREVIEW_ASSETS)
        self.assertNotIn("exam_query_mock", html)
        self.assertIn('src="/data/periods.js"', html)
        self.assertIn('src="/data/timetable.js"', html)

    def test_usb_fixture_uses_its_own_sync_button_and_no_editable_credentials(self):
        usb, mock, probe = network_index(usb=True), network_index(), network_index(t04=True)
        for field in ("username", "password"):
            self.assertIn(f'id="login-{field}" type="hidden"', usb)
            self.assertNotIn(f'for="login-{field}"', usb)
        self.assertIn('id="usb-fixture-sync"', usb)
        self.assertNotIn('id="usb-fixture-sync"', mock)
        self.assertNotIn('id="usb-fixture-sync"', probe)

    def test_t04_build_rejects_http_before_toolchain_access(self):
        with patch.dict(os.environ, {
            "KEGE_T04_AUTH_BASE": "https://authserver.snut.edu.cn/authserver",
            "KEGE_T04_EAMS_BASE": "http://jwgl.snut.edu.cn/eams",
        }, clear=True):
            with self.assertRaisesRegex(SystemExit, "HTTP is not supported"):
                build("t04")

    def test_t04_endpoint_validation_is_exact_and_local(self):
        auth = "https://authserver.snut.edu.cn/authserver"
        eams = "https://jwgl.snut.edu.cn/eams"
        key_auth, key_eams = "KEGE_T04_AUTH_BASE", "KEGE_T04_EAMS_BASE"
        with patch.dict(os.environ, {key_auth: auth, key_eams: eams}, clear=True):
            self.assertEqual(t04_endpoints(), (auth, eams))
        for key, target in [(key_auth, auth), (key_eams, eams)]:
            for invalid in [target + "?", target + "#", target.replace(".cn/", ".cn:444/"),
                            target.replace("://", "://fixture@")]:
                with self.subTest(key=key), patch.dict(os.environ, {
                    key_auth: auth, key_eams: eams, **{key: invalid},
                }, clear=True), self.assertRaises(SystemExit):
                    t04_endpoints()

    def test_t04_page_explains_manual_test_and_does_not_autosubmit(self):
        html = network_index(t04=True)
        self.assertIn("T-04 手动验证", html)
        self.assertIn("不会保存账号密码", html)
        self.assertIn("临时 Cookie 已清理", html)
        self.assertIn('id="login-form"', html)
        self.assertNotIn('src="/app.js"', html)
        self.assertNotIn('id="app"', html)
        self.assertNotIn("本机网络联调", html)
        manifest = (ROOT / "android/t04_app/AndroidManifest.xml").read_text(encoding="utf-8")
        security = (ROOT / "android/t04_app/network_security_config.xml.template").read_text(encoding="utf-8")
        self.assertIn('package="com.kege.snut.t04test"', manifest)
        self.assertNotIn("domain-config", security)
        self.assertIn('cleartextTrafficPermitted="false"', security)
        bootstrap = (ROOT / "web/native/bootstrap.js").read_text(encoding="utf-8")
        self.assertIn('query.get("probeOnly") === "1"', bootstrap)
        self.assertIn('probeOnly ? {}', bootstrap)
        self.assertIn('window.KegeAppReload === "function"', bootstrap)
        self.assertTrue(bootstrap.endswith('  if (probeOnly) showLogin();\n}());\n'))


if __name__ == "__main__":
    unittest.main()
