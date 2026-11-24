"""在回环 CAS/EAMS 上验证三层会话所依赖的完整登录片段。"""
import base64
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

from core_py.auth import AuthError, CaptchaRequired, LoginClient
from mock_school.auth import CAPTCHA, PASSWORD, USER, serve_auth


class CaptchaSolver:
    available = True
    unavailable_reason = "fixture solver"

    def solve(self, image):
        self.image = image
        return CAPTCHA


def config(auth_base, eams_base, root, user=USER, password=PASSWORD):
    return SimpleNamespace(
        auth_base=auth_base, eams_base=eams_base, username=user, password=password,
        sso_service_url=eams_base + "/ssoLogin.action", http_timeout=3, request_interval=0,
        debug_save_raw=False, log_dir=root / "logs", session_dir=root / "session",
    )


class AuthMockTest(unittest.TestCase):
    def test_password_login_reaches_eams_and_saves_domain_cookie(self):
        with TemporaryDirectory() as temp, serve_auth() as (auth_base, eams_base):
            root = Path(temp)
            client = LoginClient(config(auth_base, eams_base, root))
            self.addCleanup(client.session.close)
            params = client.prepare()
            self.assertEqual(params["cllt"], "userNameLogin")
            client.submit()
            self.assertTrue(client.is_logged_in())
            client.save_session()
            text = (root / "session/cookies.json").read_text(encoding="utf-8")
            self.assertIn('"domain": "localhost.local"', text)
            self.assertIn('"CASTGC"', text)
            self.assertNotIn(PASSWORD, text)
            password_field = client.session.cookies.get("EAMS")
            self.assertEqual(password_field, "fixture-session")

    def test_captcha_requires_a_user_supplied_code_and_then_succeeds(self):
        with TemporaryDirectory() as temp, serve_auth(captcha_required=True) as (auth_base, eams_base):
            root = Path(temp)
            client = LoginClient(config(auth_base, eams_base, root))
            self.addCleanup(client.session.close)
            client.prepare()
            with self.assertRaises(CaptchaRequired):
                client.submit()
            solver = CaptchaSolver()
            client.login_with_captcha(solver)
            self.assertEqual(solver.image, b"\x89PNG\r\nfixture-captcha")
            self.assertTrue(client.is_logged_in())

    def test_wrong_user_fails_without_saving_credentials(self):
        with TemporaryDirectory() as temp, serve_auth() as (auth_base, eams_base):
            root = Path(temp)
            client = LoginClient(config(auth_base, eams_base, root, user="wrong-user"))
            self.addCleanup(client.session.close)
            with self.assertRaises(AuthError):
                client.login()
            self.assertFalse((root / "session/cookies.json").exists())

    def test_encrypted_password_is_not_plaintext_or_empty(self):
        with TemporaryDirectory() as temp, serve_auth() as (auth_base, eams_base):
            client = LoginClient(config(auth_base, eams_base, Path(temp)))
            self.addCleanup(client.session.close)
            client.prepare()
            captured = {}
            original = client.session.request

            def request(*args, **kwargs):
                if args and args[0] == "POST":
                    captured.update(kwargs["data"])
                return original(*args, **kwargs)

            client.session.request = request
            client.submit()
            value = captured["password"]
            self.assertNotEqual(value, PASSWORD)
            self.assertTrue(base64.b64decode(value, validate=True))

