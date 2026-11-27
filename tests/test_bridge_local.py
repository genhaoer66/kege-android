"""Local-only checks for the T-80 bridge; no school host is contacted."""
import json
import io
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
from contextlib import redirect_stderr
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from unittest.mock import patch

from bridge.api import BridgeApi
from bridge.main import main as bridge_main
from bridge.config import BridgeConfig, ConfigurationError, validate_upstream_endpoints
from bridge.server import BridgeHttpServer, local_bridge_index
from bridge.storage import BridgeStorage, CredentialVault, StorageError, WindowsDPAPI
from core_py.auth import CaptchaRequired
from core_py.course import parse_course_table
from tests.mock_school.auth import CAPTCHA, PASSWORD, USER, serve_auth


ROOT = Path(__file__).resolve().parents[1]
AUTH_BASE = "https://authserver.snut.edu.cn/authserver"
EAMS_BASE = "http://jwgl.snut.edu.cn/eams"


class FakeProtector(object):
    @staticmethod
    def protect(value):
        return b"wrapped:" + bytes(byte ^ 0x5A for byte in value)

    @staticmethod
    def unprotect(value):
        if not value.startswith(b"wrapped:"):
            raise ValueError("bad envelope")
        return bytes(byte ^ 0x5A for byte in value[8:])


class FakeSession(object):
    def __init__(self):
        self.closed = False

    def close(self):
        self.closed = True


class FakeClient(object):
    def __init__(self, username, password, captcha_required=False):
        self.config = type("Config", (), {"username": username, "password": password})()
        self.session = FakeSession()
        self.captcha_required = captcha_required
        self.prepares = 0
        self.submissions = []

    def prepare(self):
        self.prepares += 1

    def submit(self, captcha=""):
        self.submissions.append(captcha)
        if self.captcha_required and captcha != CAPTCHA:
            raise CaptchaRequired("fixture only")

    def fetch_captcha(self):
        return b"\x89PNG\r\n\x1a\nfixture"


def bridge_config(data_dir, interval=0):
    return BridgeConfig(AUTH_BASE, EAMS_BASE, data_dir=data_dir,
                        request_interval=interval)


def parse_fixture(semester_id=None):
    text = (ROOT / "contract/fixtures/preview.js").read_text(encoding="utf-8")
    table = parse_course_table(text)
    table.semester_id = semester_id or "701"
    return table


class BridgeTest(unittest.TestCase):
    def test_cli_exits_before_network_when_endpoints_are_missing(self):
        with patch.dict(os.environ, {}, clear=True), redirect_stderr(io.StringIO()) as error:
            self.assertEqual(bridge_main([]), 2)
        self.assertIn("KEGE_BRIDGE_AUTH_BASE", error.getvalue())

    def test_endpoints_are_explicit_and_restricted(self):
        self.assertEqual(validate_upstream_endpoints(AUTH_BASE, EAMS_BASE), (AUTH_BASE, EAMS_BASE))
        cases = (
            ("http://authserver.snut.edu.cn/authserver", EAMS_BASE),
            ("https://authserver.snut.edu.cn.evil.invalid/authserver", EAMS_BASE),
            (AUTH_BASE, "https://jwgl.snut.edu.cn/eams"),
            (AUTH_BASE, "http://jwgl.snut.edu.cn.eams.evil.invalid/eams"),
            (AUTH_BASE + "/", EAMS_BASE),
            (AUTH_BASE + "?token=x", EAMS_BASE),
        )
        for auth, eams in cases:
            with self.subTest(auth=auth, eams=eams), self.assertRaises(ConfigurationError):
                validate_upstream_endpoints(auth, eams)
        with self.assertRaises(ConfigurationError):
            validate_upstream_endpoints("", EAMS_BASE)

    @unittest.skipUnless(os.name == "nt", "Windows DPAPI runtime test")
    def test_windows_vault_round_trip_with_synthetic_credentials(self):
        with TemporaryDirectory() as temp:
            vault = CredentialVault(temp)
            self.assertTrue(vault.save(USER, PASSWORD))
            self.assertNotIn(PASSWORD.encode(), vault.path.read_bytes())
            self.assertEqual(vault.load(), {"username": USER, "password": PASSWORD})
            vault.clear()
            self.assertFalse(vault.path.exists())

    @unittest.skipUnless(os.name == "nt", "Windows DPAPI runtime test")
    def test_windows_dpapi_round_trip_with_synthetic_data(self):
        plaintext = b"kege bridge local test vector"
        encrypted = WindowsDPAPI.protect(plaintext)
        self.assertNotEqual(encrypted, plaintext)
        self.assertEqual(WindowsDPAPI.unprotect(encrypted), plaintext)

    def test_non_windows_vault_never_persists_credentials(self):
        with TemporaryDirectory() as temp:
            vault = CredentialVault(temp, protector=FakeProtector, platform="posix")
            self.assertFalse(vault.save(USER, PASSWORD))
            self.assertIsNone(vault.load())
            self.assertFalse(vault.path.exists())

    def test_vault_uses_envelope_and_logout_deletes_it(self):
        with TemporaryDirectory() as temp:
            vault = CredentialVault(temp, protector=FakeProtector, platform="nt")
            self.assertTrue(vault.save(USER, PASSWORD))
            raw = vault.path.read_bytes()
            self.assertNotIn(PASSWORD.encode(), raw)
            self.assertEqual(vault.load(), {"username": USER, "password": PASSWORD})
            vault.clear()
            self.assertFalse(vault.path.exists())

    def test_storage_is_atomic_and_semester_names_are_hashed(self):
        with TemporaryDirectory() as temp:
            store = BridgeStorage(temp)
            snapshot = {"semesterId": "sample-701", "courses": []}
            store.save_snapshot(snapshot)
            self.assertEqual(store.load_snapshots(), {"sample-701": snapshot})
            path = store.snapshots_dir / store.snapshot_filename("sample-701")
            self.assertNotIn("sample-701", path.name)
            settings = {"campus": "north"}
            store.save_settings(settings)
            self.assertEqual(store.load_settings(), settings)
            if os.name != "nt":
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)

    def test_login_timetable_settings_cache_and_logout(self):
        with TemporaryDirectory() as temp:
            created = []

            def factory(username, password):
                client = FakeClient(username, password)
                created.append(client)
                return client

            api = BridgeApi(bridge_config(temp), data_dir=temp,
                            vault=CredentialVault(temp, platform="posix"), client_factory=factory)
            with patch("bridge.api.load_course_table", side_effect=lambda client, semester: parse_fixture(semester)):
                login = api.handle("/api/login", {"username": USER, "password": PASSWORD}, "POST")
                self.assertEqual(login["status"], 200)
                self.assertTrue(login["body"]["authenticated"])
                self.assertEqual(login["body"]["credentialStorage"], "memory_only")
                self.assertEqual(created[0].config.password, "")
                result = api.handle("/api/timetable", None, "GET")
                self.assertEqual(result["status"], 200)
                self.assertEqual(result["body"]["semesterId"], "701")
                self.assertTrue(result["body"]["courses"])
                semesters = api.handle("/api/semesters", None, "GET")
                self.assertEqual(semesters["body"]["currentId"], "701")
                self.assertEqual(api.handle("/api/timetable?semesterId=701&cached=1", None, "GET")["status"], 200)
                changed = api.handle("/api/settings", {"campus": "north", "semesterStarts": {"701": "2026-11-23"}}, "POST")
                self.assertEqual(changed["status"], 200)
                self.assertEqual(api.handle("/api/settings", None, "GET")["body"]["campus"], "north")
                self.assertEqual(api.handle("/api/settings", {"refreshIntervalHours": 5}, "POST")["status"], 400)
                self.assertEqual(api.handle("/api/exams", None, "GET")["status"], 501)
                self.assertEqual(api.handle("/api/submit", {}, "POST")["status"], 404)
                logout = api.handle("/api/logout", {}, "POST")
                self.assertEqual(logout, {"status": 200, "body": {"ok": True}})
                self.assertFalse(api._snapshots)
                self.assertFalse(api.storage.settings_path.exists())

    def test_login_and_timetable_use_only_local_fixtures(self):
        candidates = ROOT / "contract/fixtures"
        bodies = [
            b"<html><input name='username'></html>",
            b"<html><h1>fixture error page</h1></html>",
            (candidates / "empty.js").read_bytes(),
            b"var unitCount = 10; var activity = new TaskActivity('unrecognized fields');",
            b"var unitCount = 0;" + (candidates / "preview.js").read_bytes(),
        ]
        upstream_body = bodies[0]
        with TemporaryDirectory() as temp, serve_auth(timetable_fixture=True,
                timetable_body=lambda: upstream_body) as (auth_base, eams_base):
            config = BridgeConfig(auth_base, eams_base, data_dir=temp,
                                  request_interval=0, allow_loopback=True)
            api = BridgeApi(config, data_dir=temp,
                            vault=CredentialVault(temp, platform="posix"))
            login = api.handle("/api/login", {"username": USER, "password": PASSWORD}, "POST")
            self.assertEqual(login["status"], 200)
            self.assertTrue(login["body"]["authenticated"])
            with patch.object(api.storage, "save_snapshot", wraps=api.storage.save_snapshot) as save:
                for upstream_body in bodies:
                    result = api.handle("/api/timetable", None, "GET")
                    self.assertEqual(result["status"], 502)
                    self.assertEqual(result["body"]["code"], "INVALID_UPSTREAM_DATA")
                    self.assertNotIn("courses", result["body"])
                save.assert_not_called()
                upstream_body = (candidates / "preview.js").read_bytes()
                result = api.handle("/api/timetable", None, "GET")
                self.assertEqual(result["status"], 200)
                self.assertEqual(result["body"]["semesterId"], "701")
                self.assertTrue(result["body"]["courses"])
                upstream_body = bodies[1]
                stale = api.handle("/api/timetable", None, "GET")
                self.assertEqual(stale, {"status": 200, "body": dict(result["body"], stale=True)})
                save.assert_called_once_with(result["body"])
            api.handle("/api/logout", {}, "POST")

    def test_manual_captcha_is_bounded_and_password_not_persisted(self):
        with TemporaryDirectory() as temp:
            created = []

            def factory(username, password):
                client = FakeClient(username, password, captcha_required=True)
                created.append(client)
                return client

            vault = CredentialVault(temp, protector=FakeProtector, platform="nt")
            api = BridgeApi(bridge_config(temp), data_dir=temp, vault=vault, client_factory=factory)
            challenge = api.handle("/api/login", {"username": USER, "password": PASSWORD, "remember": True}, "POST")
            self.assertEqual(challenge["status"], 200)
            self.assertTrue(challenge["body"]["needCaptcha"])
            self.assertTrue(challenge["body"]["imageDataUrl"].startswith("data:image/png;base64,"))
            wrong = challenge["body"]["challengeId"]
            for _ in range(2):
                reply = api.handle("/api/login", {"challengeId": wrong, "captcha": "wrong"}, "POST")
                self.assertTrue(reply["body"]["needCaptcha"])
                wrong = reply["body"]["challengeId"]
            accepted = api.handle("/api/login", {"challengeId": wrong, "captcha": CAPTCHA}, "POST")
            self.assertEqual(accepted["status"], 200)
            self.assertTrue(accepted["body"]["authenticated"])
            self.assertTrue(accepted["body"]["credentialsSaved"])
            self.assertEqual(vault.load(), {"username": USER, "password": PASSWORD})
            expired = api.handle("/api/login", {"challengeId": wrong, "captcha": CAPTCHA}, "POST")
            self.assertEqual(expired["body"]["code"], "CAPTCHA_EXPIRED")

    def test_saved_credential_restore_returns_login_challenge_not_a_snapshot(self):
        with TemporaryDirectory() as temp:
            vault = CredentialVault(temp, protector=FakeProtector, platform="nt")
            vault.save(USER, PASSWORD)
            api = BridgeApi(bridge_config(temp), data_dir=temp, vault=vault,
                            client_factory=lambda user, password: FakeClient(user, password, True))
            response = api.handle("/api/timetable", None, "GET")
            self.assertEqual(response["status"], 401)
            self.assertEqual(response["body"]["code"], "AUTH_REQUIRED")
            self.assertTrue(response["body"]["needCaptcha"])
            self.assertTrue(response["body"]["challengeId"])
            self.assertTrue(response["body"]["imageDataUrl"].startswith("data:image/png;base64,"))
            self.assertNotIn("courses", response["body"])

    def test_captcha_stops_after_three_bad_codes(self):
        with TemporaryDirectory() as temp:
            api = BridgeApi(bridge_config(temp), data_dir=temp,
                            vault=CredentialVault(temp, platform="posix"),
                            client_factory=lambda user, password: FakeClient(user, password, True))
            response = api.handle("/api/login", {"username": USER, "password": PASSWORD}, "POST")
            for attempt in range(3):
                response = api.handle("/api/login", {"challengeId": response["body"]["challengeId"],
                                                       "captcha": "bad"}, "POST")
            self.assertEqual(response["status"], 409)
            self.assertEqual(response["body"]["code"], "CAPTCHA_LIMIT")

    def test_http_requires_bearer_and_has_no_access_log_data(self):
        with TemporaryDirectory() as temp:
            api = BridgeApi(bridge_config(temp), data_dir=temp,
                            vault=CredentialVault(temp, platform="posix"),
                            client_factory=lambda user, password: FakeClient(user, password))
            token = "z" * 48
            server = BridgeHttpServer(("127.0.0.1", 0), api, token)
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            self.addCleanup(worker.join)
            self.addCleanup(server.server_close)
            self.addCleanup(server.shutdown)
            base = "http://127.0.0.1:{}".format(server.server_port)
            for headers in ({}, {"Authorization": "Bearer wrong"}):
                with self.subTest(headers=headers), self.assertRaises(HTTPError) as denied:
                    urlopen(Request(base + "/api/health", headers=headers), timeout=3)
                self.assertEqual(denied.exception.code, 403)
                self.assertEqual(json.load(denied.exception)["code"], "BRIDGE_AUTH_REQUIRED")
            with urlopen(Request(base + "/api/health", headers={"Authorization": "Bearer " + token}), timeout=3) as ok:
                self.assertEqual(json.load(ok), {"ok": True, "mode": "local"})
                self.assertNotIn("Access-Control-Allow-Origin", ok.headers)
            with self.assertRaises(HTTPError) as unavailable:
                urlopen(Request(base + "/api/grades", headers={"Authorization": "Bearer " + token}), timeout=3)
            with unavailable.exception as response:
                self.assertEqual(response.code, 501)
                self.assertEqual(json.load(response)["code"], "not_implemented")
            for path in ("/native/grade_query_mock.js", "/native/about_config.js", "/data/about_preview.js"):
                with self.subTest(path=path), self.assertRaises(HTTPError) as hidden:
                    urlopen(base + path, timeout=3)
                self.assertEqual(hidden.exception.code, 404)
                hidden.exception.close()
            with self.assertRaises(HTTPError) as options:
                urlopen(Request(base + "/api/login", method="OPTIONS"), timeout=3)
            self.assertEqual(options.exception.code, 405)

    def test_calendar_export_script_is_served_as_static_javascript(self):
        from bridge.server import STATIC_TYPES
        self.assertEqual(STATIC_TYPES.get("/data/calendar_export.js"), "application/javascript")

    def test_web_entry_injects_one_shared_frontend_and_does_not_store_token(self):
        html = local_bridge_index().decode("utf-8")
        self.assertIn("local_bridge_client.js", html)
        self.assertNotIn("data-about-preview", html)
        self.assertNotIn('src="/native/parse_grades.js"', html)
        self.assertNotIn('src="/data/grades.js"', html)
        self.assertIn("id=\"remember-credential\"", html) if os.name == "nt" else self.assertNotIn("id=\"remember-credential\"", html)
        self.assertIn("id=\"login\"", html)
        self.assertIn('connect-src \'self\'', html)


if __name__ == "__main__":
    unittest.main()
