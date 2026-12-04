"""Network APK asset composition stays isolated from the offline preview."""
import os
import re
import shutil
import subprocess
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from build_network_apk import DIRECT_NATIVE, NATIVE_SOURCES, PREVIEW_ASSETS, build, network_index, t04_endpoints, vps_host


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

    def test_vps_page_has_password_and_sync_only_in_vps(self):
        html = network_index(vps=True)
        for marker in ('id="vps-login-form"', 'id="vps-settings-form"', 'id="vps-sync"'):
            self.assertIn(marker, html)
            for other in (network_index(), network_index(usb=True), network_index(t04=True)):
                self.assertNotIn(marker, other)
        self.assertNotIn('id="login-username"', html)
        self.assertNotIn('id="login-captcha"', html)
        self.assertNotIn("example.test", html)

    def test_vps_public_mode_native_contract(self):
        source = (ROOT / "android/network/src/com/kege/snut/NativeBridge.java").read_text(encoding="utf-8")
        branch = source.split("private void sendVps(", 1)[1].split("private void ", 1)[0]
        self.assertIn('VPS_PUBLIC_MODE = ":public:"', source)
        self.assertIn('VPS_TOKEN_TTL_MS = 30L * 24 * 60 * 60 * 1000', source)
        self.assertIn('issued == null || issued == JSONObject.NULL', branch)
        self.assertIn('!Boolean.TRUE.equals(reply.opt("ok")) || (!publicMode &&', branch)
        self.assertIn('!(issued instanceof String) || !((String) issued).matches("[A-Za-z0-9._~+/-]{1,4096}={0,2}")', branch)
        self.assertIn('throw new IOException("Invalid VPS login response")', branch)
        self.assertIn('result.put("status", 599)', branch)
        self.assertIn('vpsCredentials.save(Long.toString(System.currentTimeMillis() + VPS_TOKEN_TTL_MS),', branch)
        self.assertIn('publicMode ? VPS_PUBLIC_MODE : (String) issued', branch)
        self.assertIn('result.put("status", status)', branch)
        self.assertIn('Long.parseLong(token.username) <= System.currentTimeMillis()', branch)
        self.assertIn('} else if (!VPS_PUBLIC_MODE.equals(token.password)) {\n'
                      '                    connection.setRequestProperty("Authorization", "Bearer " + token.password);', branch)
        self.assertIn('if (snapshot && status == 401) vpsCredentials.clear()', branch)
        self.assertIn('new URL("https", vpsHost, 443, path)', branch)
        self.assertIn('target.openConnection(Proxy.NO_PROXY)', branch)
        self.assertIn('((String) supplied).length() > 1024', branch)
        self.assertNotIn('password.isEmpty()', branch)
        html = network_index(vps=True)
        for field in ('vps-login-password', 'vps-settings-password'):
            self.assertNotIn('required', html.split(f'id="{field}"', 1)[1].split('>', 1)[0])

    def test_vps_exam_route_uses_the_same_native_transport_boundary(self):
        source = (ROOT / "android/network/src/com/kege/snut/NativeBridge.java").read_text(encoding="utf-8")
        branch = source.split("private void sendVps(", 1)[1].split("private void ", 1)[0]
        self.assertIn('"GET".equals(method) && ("/api/timetable".equals(path) || "/api/exams".equals(path))', branch)
        self.assertIn('"POST".equals(method) && "/api/login".equals(path)', branch)
        self.assertIn('(!login && !snapshot) || vpsHost.isEmpty()', branch)
        self.assertIn('token = snapshot ? vpsCredentials.load()', branch)
        self.assertIn('"Authorization", "Bearer " + token.password', branch)
        self.assertIn('setInstanceFollowRedirects(false)', branch)
        self.assertIn('readBody(connection, status, VPS_MAX_BODY_BYTES)', branch)
        self.assertIn('VPS_MAX_BODY_BYTES = 2 * 1024 * 1024', source)
        self.assertIn("当前学期 · 来自 VPS 快照", network_index(vps=True))
        self.assertNotIn("虚构样例，非真实考试安排", network_index(vps=True))
        self.assertIn("虚构样例，非真实考试安排", network_index())

    def test_vps_reads_only_named_file_or_environment_and_requires_dns_host(self):
        with tempfile.TemporaryDirectory() as home, patch("pathlib.Path.home", return_value=Path(home)):
            with patch.dict(os.environ, {}, clear=True), self.assertRaisesRegex(SystemExit, "requires a DNS hostname"):
                build("vps")
            secrets = Path(home) / ".kege-secrets"
            secrets.mkdir()
            path = secrets / "vps.env"
            path.write_text("# Test fixture\nVPS_HOST=example.test\n", encoding="utf-8-sig")
            with patch.dict(os.environ, {}, clear=True):
                self.assertEqual(vps_host(), "example.test")
            with patch.dict(os.environ, {"KEGE_VPS_HOST": "EXAMPLE.TEST"}, clear=True), patch.object(
                Path, "read_text", side_effect=AssertionError("unexpected file read")
            ):
                self.assertEqual(vps_host(), "example.test")
            for invalid in ("https://example.test", "example.test:443", "example.test/api/", "user@" + "example.test",
                            "example.test#", "example.test?", "example.test,other.test", "example..test"):
                with self.subTest(invalid=invalid), patch.dict(os.environ, {"KEGE_VPS_HOST": invalid}, clear=True):
                    with self.assertRaisesRegex(SystemExit, "requires a DNS hostname"):
                        vps_host()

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


class DirectBuildTests(unittest.TestCase):
    def test_direct_only_assets_and_transport(self):
        html = (ROOT / "web/native/direct_login.html").read_text(encoding="utf-8-sig")
        for name in DIRECT_NATIVE:
            self.assertIn(f'/native/{name}', html)
        self.assertIn("connect-src 'none'", html)
        self.assertIn('id="sync-exams"', html)
        self.assertIn('/data/exams.js', html)
        for element in ("sync-grades", "grade-picker", "grade-terms", "exam-picker", "exam-terms"):
            self.assertIn(f'id="{element}"', html)
        self.assertIn('/data/grades.js', html)
        for fragment in ("/api/grades", "vps_login", "t04_login"):
            self.assertNotIn(fragment, html)
        for name in ("direct_session.js", "direct_app.js"):
            for host in ("authserver.snut.edu.cn", "jwgl.snut.edu.cn"):
                self.assertNotIn(host, (ROOT / "web/native" / name).read_text(encoding="utf-8"))
        manifest = ET.parse(ROOT / "android/direct_app/AndroidManifest.xml").getroot()
        self.assertEqual(manifest.get("package"), "com.kege")
        bridge = (ROOT / "android/direct_app/src/com/kege/snut/DirectNativeBridge.java").read_text(encoding="utf-8")
        for clause in ("DirectPolicy.validate(method, uri, body)", "openConnection(Proxy.NO_PROXY)",
                       "setInstanceFollowRedirects(false)", "MAX_REQUESTS = 16", "BODY_LIMIT = 2 * 1024 * 1024",
                       "elapsedRealtime() + MIN_REQUEST_INTERVAL_MS", "retainedEams",
                       "beginExamRound()", "beginGradeRound()",
                       "DirectPolicy.GRADE_ENTRY", "DirectPolicy.EXAM_ENTRY", "DirectPolicy.DATA_QUERY",
                       '"X-Requested-With", "XMLHttpRequest"',
                       "DirectPolicy.permitsRound(method, route, body, examRound, gradeRound)",
                       'setRequestProperty("Content-Type", "application/x-www-form-urlencoded")'):
            self.assertIn(clause, bridge)

    def test_direct_bridge_cooldown_is_per_host_and_persists_across_rounds(self):
        bridge = (ROOT / "android/direct_app/src/com/kege/snut/DirectNativeBridge.java").read_text(encoding="utf-8")
        self.assertNotRegex(bridge, r"\bnextRequest\b")
        self.assertRegex(bridge, r"\bprivate long nextAuth;")
        self.assertRegex(bridge, r"\bprivate long nextEams;")
        self.assertRegex(bridge, r"\bMIN_REQUEST_INTERVAL_MS\s*=\s*900;")
        self.assertRegex(bridge, r"\bMAX_REQUESTS\s*=\s*16;")
        self.assertRegex(
            bridge,
            r'boolean auth = "https"\.equals\(uri\.getScheme\(\)\);\s*'
            r'long delay = \(auth \? nextAuth : nextEams\) - SystemClock\.elapsedRealtime\(\);\s*'
            r'if \(delay > 0\) Thread\.sleep\(delay\);',
        )
        self.assertNotIn('"Connection", "close"', bridge)
        self.assertRegex(
            bridge,
            r'finally \{\s*connection\.disconnect\(\);\s*'
            r'boolean ssoRedirect = !auth && "/eams/ssoLogin\.action"\.equals\(route\) && \(status == 301 \|\| status == 302 \|\| status == 303\);\s*'
            r'if \(!ssoRedirect\) \{\s*'
            r'long next = SystemClock\.elapsedRealtime\(\) \+ MIN_REQUEST_INTERVAL_MS;\s*'
            r'if \(auth\) nextAuth = next;\s*else nextEams = next;\s*'
            r'\}',
        )
        # Neither timer is reset when a round starts or ends.
        self.assertEqual(re.findall(r"\b(nextAuth|nextEams)\s*=\s*([^;]+);", bridge),
                         [("nextAuth", "next"), ("nextEams", "next")])

    def test_built_direct_apk_boundary_if_present(self):
        apk = ROOT / "dist/kege.apk"
        if not apk.is_file():
            self.skipTest("direct APK not built")
        with zipfile.ZipFile(apk) as archive:
            names = set(archive.namelist())
            self.assertEqual({name for name in names if name.startswith("assets/")},
                             {"assets/index.html", "assets/style.css", "assets/direct.css",
                              "assets/app.js", "assets/data/periods.js",
                              "assets/data/calendar_export.js", "assets/data/exams.js", "assets/data/grades.js",
                              "assets/data/timetable.js"} |
                             {"assets/native/" + name for name in DIRECT_NATIVE})
            self.assertFalse(any("network_ca" in name or name.startswith("res/raw/") for name in names))
            self.assertNotIn(b"com/kege/snut/NetworkActivity", archive.read("classes.dex"))
            html = archive.read("assets/index.html")
            for component in (b'id="direct-form"', b'id="username"', b'id="password"',
                              b'id="captcha"', b'id="captcha-image"', b'id="refresh-captcha"'):
                self.assertIn(component, html)
            self.assertIn(b"session.prefetch", archive.read("assets/native/direct_app.js"))
            self.assertIn(b"globalThis.KegeBundledPeriods =", archive.read("assets/data/periods.js"))
            self.assertIn(b"com/kege/snut/CalendarShareProvider", archive.read("classes.dex"))
            self.assertLess(html.index(b'/native/direct_api.js'), html.index(b'/app.js'))
        sdk = os.environ.get("ANDROID_HOME")
        if sdk:
            aapt = Path(sdk) / "build-tools/34.0.0" / ("aapt2.exe" if os.name == "nt" else "aapt2")
            if aapt.is_file():
                result = subprocess.check_output([str(aapt), "dump", "permissions", str(apk)], text=True)
                self.assertEqual(sorted(result.splitlines()), [
                    "package: com.kege",
                    "uses-permission: name='android.permission.INTERNET'",
                    "uses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'",
                ])

    def test_native_route_and_form_policy_executes_without_network(self):
        jdk = os.environ.get("JAVA_HOME")
        suffix = ".exe" if os.name == "nt" else ""
        def command(name):
            return str(Path(jdk) / "bin" / (name + suffix)) if jdk else shutil.which(name)
        if not all(tool and Path(tool).is_file() for tool in (command("java"), command("javac"))):
            self.skipTest("JDK not available")
        with tempfile.TemporaryDirectory() as directory:
            source = ROOT / "android/direct_app/src/com/kege/snut/DirectPolicy.java"
            harness = ROOT / "tests/fixtures/DirectPolicyTest.java"
            subprocess.run([command("javac"), "--release", "8", "-d", directory, str(source), str(source.with_name("DirectFailure.java")), str(harness)], check=True)
            subprocess.run([command("java"), "-cp", directory, "com.kege.snut.DirectPolicyTest"], check=True)

    def test_direct_cookie_jar_executes_without_network(self):
        jdk = os.environ.get("JAVA_HOME")
        suffix = ".exe" if os.name == "nt" else ""
        def command(name):
            return str(Path(jdk) / "bin" / (name + suffix)) if jdk else shutil.which(name)
        if not all(tool and Path(tool).is_file() for tool in (command("java"), command("javac"))):
            self.skipTest("JDK not available")
        with tempfile.TemporaryDirectory() as directory:
            source = ROOT / "android/direct_app/src/com/kege/snut/DirectCookieJar.java"
            harness = ROOT / "tests/fixtures/DirectCookieJarTest.java"
            subprocess.run([command("javac"), "--release", "8", "-d", directory, str(source), str(harness)], check=True)
            subprocess.run([command("java"), "-cp", directory, "com.kege.snut.DirectCookieJarTest"], check=True)

    def test_direct_bridge_cookie_jars_stay_physically_isolated(self):
        bridge = (ROOT / "android/direct_app/src/com/kege/snut/DirectNativeBridge.java").read_text(encoding="utf-8")
        for clause in (
            'new DirectCookieJar(\n            "authserver.snut.edu.cn",\n            true,\n            AUTH_COOKIE_TTL_MS,\n            new DirectCookieVault(context, "kege_direct_auth_cookies", "kege.direct.auth.cookies.v1")',
            'new DirectCookieJar(\n            "jwgl.snut.edu.cn",\n            false,\n            EAMS_COOKIE_TTL_MS,\n            new DirectCookieVault(context, "kege_direct_eams_cookies", "kege.direct.eams.cookies.v1")',
            'new CookieManager(authStore, CookiePolicy.ACCEPT_ORIGINAL_SERVER)',
            'new CookieManager(eamsStore, CookiePolicy.ACCEPT_ORIGINAL_SERVER)',
            'clearSession()',
            'beginResumeRound()',
            'setPersistSession(boolean persist)',
        ):
            self.assertIn(clause, bridge)
        self.assertNotIn("getCookie", bridge)
        self.assertNotIn("Set-Cookie", bridge)

    def test_direct_dual_stack_executes_without_network(self):
        dual_stack = (ROOT / "android/direct_app/src/com/kege/snut/DirectDualStack.java").read_text(encoding="utf-8")
        self.assertIn("HttpsURLConnection.getDefaultHostnameVerifier()", dual_stack)
        self.assertIn("defaultVerifier.verify(originalHost, session)", dual_stack)
        self.assertIn("SNIHostName(originalHost)", dual_stack)
        jdk = os.environ.get("JAVA_HOME")
        suffix = ".exe" if os.name == "nt" else ""
        def command(name):
            return str(Path(jdk) / "bin" / (name + suffix)) if jdk else shutil.which(name)
        if not all(tool and Path(tool).is_file() for tool in (command("java"), command("javac"))):
            self.skipTest("JDK not available")
        with tempfile.TemporaryDirectory() as directory:
            source = ROOT / "android/direct_app/src/com/kege/snut/DirectDualStack.java"
            harness = ROOT / "tests/fixtures/DirectDualStackTest.java"
            subprocess.run([command("javac"), "--release", "8", "-d", directory, str(source), str(harness)], check=True)
            subprocess.run([command("java"), "-cp", directory, "com.kege.snut.DirectDualStackTest"], check=True)


if __name__ == "__main__":
    unittest.main()
