"""只用合成数据验证可选真实课表探针的安全边界。"""
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import patch

import requests

from scripts import check_offline, real_probe


class RealProbeTransportGateTest(unittest.TestCase):
    def test_live_cli_stops_before_accessing_credentials_or_starting_probe(self):
        eams = real_probe.ALLOWED_HTTP_EAMS_BASE
        rejected = [(real_probe.AUTH_BASE.replace("https:", "http:"), eams)]
        rejected.extend((real_probe.AUTH_BASE, base) for base in (
            eams.replace("jwgl.", "authserver."), eams.replace("/eams", ":81/eams"),
            eams.replace("/eams", ":80/eams"), eams + "-other", eams + "/",
            eams.replace("//", "//fixture@"), eams + "?fixture", eams + "#fixture",
        ))
        for auth, base in rejected:
            with self.subTest(auth=auth, base=base), \
                    patch.multiple(real_probe, AUTH_BASE=auth, EAMS_BASE=base), \
                    patch.object(real_probe.os, "environ") as env, \
                    patch.object(real_probe, "run_probe") as probe, \
                    redirect_stdout(io.StringIO()):
                self.assertEqual(real_probe.main([]), 12)
            self.assertFalse({"SNUT_USER", "SNUT_PASS"} & {call.args[0] for call in env.get.call_args_list})
            probe.assert_not_called()

    def test_offline_mode_bypasses_live_gate(self):
        with patch.object(real_probe, "_sanitize_only", return_value=0) as sanitize, \
                patch.object(real_probe, "_live_transport_is_allowed") as live_gate:
            self.assertEqual(real_probe.main(["--sanitize-only"]), 0)
        sanitize.assert_called_once()
        live_gate.assert_not_called()

    def test_exact_http_eams_and_https_eams_are_allowed(self):
        for base in (real_probe.ALLOWED_HTTP_EAMS_BASE,
                     real_probe.ALLOWED_HTTP_EAMS_BASE.replace("http:", "https:")):
            with self.subTest(base=base), patch.object(real_probe, "EAMS_BASE", base):
                self.assertTrue(real_probe._live_transport_is_allowed())


class RealProbeTest(unittest.TestCase):
    def prepared_request(self, path="/courseTableForStd.action", method="GET", data=None):
        url = "https://jwgl.snut.edu.cn/eams" + path
        return requests.Request(method, url, data=data).prepare()

    @staticmethod
    def response(request, body=b"fixture response"):
        response = requests.Response()
        response.status_code = 200
        response.url = request.url
        response.request = request
        response._content = body
        return response

    def test_cli_uses_private_artifacts_and_reports_only_confirmed_comparison(self):
        for compared, expected, message in (
            (True, 0, "对照一致"), (False, 11, "对照不一致"), (None, 10, "对照未完成"),
        ):
            with self.subTest(compared=compared), \
                    patch.dict(os.environ, {"SNUT_USER": "fixture-user", "SNUT_PASS": "fixture-pass"}), \
                    patch.object(real_probe, "run_probe", return_value=compared) as probe, \
                    redirect_stdout(io.StringIO()) as output:
                self.assertEqual(real_probe.main([]), expected)
                self.assertIn(message, output.getvalue())
                kwargs = probe.call_args[1]
                for key in ("raw_dir", "fixture_path", "golden_path"):
                    self.assertEqual(kwargs[key].relative_to(real_probe.ROOT).parts[:2], ("samples", "private"))

    def test_live_comparison_never_reuses_an_earlier_response(self):
        with tempfile.TemporaryDirectory() as temp:
            raw = Path(temp)
            (raw / "timetable.js").write_text("fixture from an earlier run", encoding="utf-8")
            with patch.object(real_probe, "_build_client") as build, \
                    patch.object(real_probe, "_read_full_timetable"), \
                    patch.object(real_probe, "compare_sanitized_sample") as compare:
                build.return_value._has_captcha = False
                with self.assertRaises(real_probe.ProbeStageFailure) as failure:
                    real_probe.run_probe("fixture-user", "fixture-pass", raw,
                                         raw / "output.js", raw / "output.json")
            self.assertEqual(failure.exception.stage, "timetable")
            self.assertFalse((raw / "output.js").exists())
            compare.assert_not_called()

    def test_sanitize_only_does_not_start_network_probe(self):
        with patch.object(real_probe, "run_probe") as probe, \
                patch.object(real_probe, "sanitize_saved_response") as sanitize, \
                patch.object(real_probe, "compare_sanitized_sample", return_value=False) as compare, \
                redirect_stdout(io.StringIO()) as output:
            self.assertEqual(real_probe.main(["--sanitize-only"]), 11)
            self.assertIn("对照不一致", output.getvalue())
        probe.assert_not_called()
        sanitize.assert_called_once()
        compare.assert_called_once_with(real_probe.DEFAULT_FIXTURE, emit=False)

    def test_main_never_prints_environment_credentials_or_exception_text(self):
        username = "unit-test-user-secret"
        password = "test-" + "probe-password-marker"
        output = io.StringIO()
        errors = io.StringIO()
        with patch.dict(os.environ, {"SNUT_USER": username, "SNUT_PASS": password}), \
                patch.object(real_probe, "run_probe", side_effect=RuntimeError(password)), \
                redirect_stdout(output), redirect_stderr(errors):
            result = real_probe.main([])
        self.assertEqual(result, 1)
        self.assertIn("探针失败", output.getvalue())
        self.assertNotIn(username, output.getvalue() + errors.getvalue())
        self.assertNotIn(password, output.getvalue() + errors.getvalue())

    def test_main_labels_auth_failure_without_server_details(self):
        username = "auth-test-user-marker"
        password = "fixture-auth-test-password-marker"
        output = io.StringIO()
        with patch.dict(os.environ, {"SNUT_USER": username, "SNUT_PASS": password}), \
                patch.object(real_probe, "run_probe",
                             side_effect=real_probe.ProbeAuthFailure("server-private-detail")), \
                redirect_stdout(output):
            result = real_probe.main([])
        self.assertEqual(result, 6)
        self.assertIn("认证阶段未通过", output.getvalue())
        self.assertNotIn("server-private-detail", output.getvalue())
        self.assertNotIn(username, output.getvalue())
        self.assertNotIn(password, output.getvalue())

    def test_main_reports_safe_failure_stage_without_exception_details(self):
        username = "stage-test-user-marker"
        password = "fixture-stage-test-password-marker"
        output = io.StringIO()
        with patch.dict(os.environ, {"SNUT_USER": username, "SNUT_PASS": password}), \
                patch.object(real_probe, "run_probe",
                             side_effect=real_probe.ProbeNetworkFailure("timetable")), \
                redirect_stdout(output):
            result = real_probe.main([])
        self.assertEqual(result, 7)
        self.assertIn("课表读取阶段网络请求失败", output.getvalue())
        self.assertNotIn(username, output.getvalue())
        self.assertNotIn(password, output.getvalue())

    def test_network_diagnostic_identifies_transport_and_redirect_hop_without_echo(self):
        form = {"username": "fixture-name", "password": "fixture-pass", "_eventId": "submit",
                "cllt": "userNameLogin", "dllt": "generalLogin", "lt": "fixture-lt",
                "execution": "fixture-execution", "_encoded": "false", "captcha": "fixture-code"}
        for method, url, body, error, step, kind in (
            ("POST", real_probe.AUTH_BASE + "/login", form,
             requests.exceptions.SSLError, "提交认证表单", "TLS 连接失败"),
            ("GET", real_probe.EAMS_BASE + "/ssoLogin.action?ticket=fixture-ticket", None,
             requests.exceptions.ConnectTimeout, "教务会话跳转", "请求超时"),
            ("GET", real_probe.EAMS_BASE + "/courseTableForStd.action", None,
             requests.exceptions.ConnectionError, "请求课表数据", "连接失败或中断"),
        ):
            with self.subTest(method=method, step=step), tempfile.TemporaryDirectory() as temp:
                request = requests.Request(method, url, data=body).prepare()
                adapter = real_probe.ProbeAdapter(temp)
                with patch("requests.adapters.HTTPAdapter.send", side_effect=error("fixture-sensitive-detail")) as send:
                    with self.assertRaises(real_probe.ProbeNetworkFailure) as failure:
                        adapter.send(request)
                    send.assert_called_once()
                self.assertEqual(list(Path(temp).iterdir()), [])
                with patch.dict(os.environ, {"SNUT_USER": "fixture-name", "SNUT_PASS": "fixture-pass"}), \
                        patch.object(real_probe, "run_probe", side_effect=failure.exception), \
                        redirect_stdout(io.StringIO()) as output:
                    self.assertEqual(real_probe.main([]), 7)
                self.assertIn(step + "：" + kind, output.getvalue())
                for private in (url, "fixture-", "Traceback"):
                    self.assertNotIn(private, output.getvalue())

    def test_main_reports_safe_boundary_reason_without_route_or_exception_text(self):
        output = io.StringIO()
        with patch.dict(os.environ, {"SNUT_USER": "synthetic-user", "SNUT_PASS": "synthetic-pass"}), \
                patch.object(real_probe, "run_probe",
                             side_effect=real_probe.ProbeSafetyError("post_redirect")), \
                redirect_stdout(output):
            result = real_probe.main([])
        self.assertEqual(result, 9)
        self.assertIn(real_probe.SAFETY_DIAGNOSTICS["post_redirect"], output.getvalue())
        self.assertNotIn("post_redirect", output.getvalue())
        self.assertNotIn("synthetic-pass", output.getvalue())

    def test_main_reports_timetable_stage_for_boundary_failure(self):
        error = real_probe.ProbeSafetyError("course_form")
        error.stage = "timetable"
        output = io.StringIO()
        with patch.dict(os.environ, {"SNUT_USER": "synthetic-user", "SNUT_PASS": "synthetic-pass"}), \
                patch.object(real_probe, "run_probe", side_effect=error), \
                redirect_stdout(output):
            result = real_probe.main([])
        self.assertEqual(result, 9)
        self.assertIn("\u8bfe\u8868\u8bfb\u53d6\u9636\u6bb5", output.getvalue())
        self.assertIn(real_probe.SAFETY_DIAGNOSTICS["course_form"], output.getvalue())


    def test_run_probe_attaches_only_safe_stage_to_boundary_failure(self):
        class FakeSession:
            def close(self):
                pass

        class FakeClient:
            def __init__(self, fail_in_login):
                self.session = FakeSession()
                self._has_captcha = False
                self.fail_in_login = fail_in_login

            def prepare(self):
                if self.fail_in_login:
                    raise real_probe.ProbeSafetyError("auth_form")

            def submit(self):
                pass

        for expected_stage in ("login", "timetable"):
            with self.subTest(stage=expected_stage), tempfile.TemporaryDirectory() as temp:
                client = FakeClient(expected_stage == "login")
                patch_read = patch.object(
                    real_probe, "_read_full_timetable",
                    side_effect=real_probe.ProbeSafetyError("course_form"),
                ) if expected_stage == "timetable" else patch.object(
                    real_probe, "_read_full_timetable", return_value=None,
                )
                with patch.object(real_probe, "_build_client", return_value=client), patch_read:
                    with self.assertRaises(real_probe.ProbeSafetyError) as caught:
                        real_probe.run_probe(
                            "synthetic-user", "synthetic-pass",
                            raw_dir=Path(temp) / "raw",
                            fixture_path=Path(temp) / "fixture.js",
                            golden_path=Path(temp) / "golden.json",
                        )
                self.assertEqual(caught.exception.stage, expected_stage)


    def test_probe_rejects_nondefault_ports_and_url_userinfo_before_transport(self):
        originals = [real_probe.AUTH_BASE + "/login", real_probe.EAMS_BASE + "/ssoLogin.action"]
        with tempfile.TemporaryDirectory() as temp:
            adapter = real_probe.ProbeAdapter(temp)
            with patch("requests.adapters.HTTPAdapter.send") as send:
                for url in originals:
                    scheme, rest = url.split("://")
                    host, path = rest.split("/", 1)
                    for authority in (host + ":8443", "fixture-name@" + host,
                                      "fixture-name:fixture-password@" + host):
                        with self.subTest(scheme=scheme, authority=authority):
                            request = requests.Request("GET", scheme + "://" + authority + "/" + path).prepare()
                            with self.assertRaises(real_probe.ProbeSafetyError) as caught:
                                adapter.send(request)
                            self.assertEqual(caught.exception.reason, "origin")
                send.assert_not_called()
            self.assertEqual(adapter.request_count, 0)
            for url in originals:
                default = ":443/" if url.startswith("https:") else ":80/"
                scheme, rest = url.split("://")
                for candidate in (url, scheme + "://" + rest.replace("/", default, 1)):
                    adapter._assert_read_only(requests.Request("GET", candidate).prepare())

    def test_get_servlet_path_parameters_preserve_exact_allowlist(self):
        cases = (
            ("/ssoLogin.action;jsessionid=FIXTURE", True),
            ("/homeExt.action;jsessionid=FIXTURE", True),
            ("/ssoLogin.action%3bjsessionid=FIXTURE", True),
            ("/homeExt.action%3Bjsessionid=FIXTURE", True),
            ("/other.action;jsessionid=FIXTURE", False),
            ("/ssoLogin.action/..;x=1", False),
            ("//ssoLogin.action;jsessionid=FIXTURE", False),
            ("/ssoLogin.action%2f", False),
            ("/ssoLogin.action%252f;jsessionid=FIXTURE", False),
            ("/ssoLogin.action;jsessionid=FIXTURE/other.action", False),
        )
        for path, allowed in cases:
            with self.subTest(path=path), tempfile.TemporaryDirectory() as temp:
                request = self.prepared_request(path)
                adapter = real_probe.ProbeAdapter(temp)
                response = self.response(request)
                response.status_code = 302
                with patch("requests.adapters.HTTPAdapter.send", return_value=response) as transport:
                    if allowed:
                        self.assertIs(adapter.send(request), response)
                        transport.assert_called_once_with(request)
                        expected_path = "/eams" + path.split(".action", 1)[0] + ".action"
                        self.assertEqual(request._probe_diagnostic_hop,
                                         ("GET", "jwgl.snut.edu.cn", expected_path, 302))
                        self.assertEqual([p.name for p in Path(temp).iterdir()], ["response.bin"])
                    else:
                        with self.assertRaises(real_probe.ProbeSafetyError) as caught:
                            adapter.send(request)
                        self.assertEqual(caught.exception.reason, "get_target")
                        self.assertNotIn("FIXTURE", str(caught.exception.blocked_target))
                        transport.assert_not_called()

    def test_unallowlisted_get_is_classified_before_network_send(self):
        with tempfile.TemporaryDirectory() as temp:
            adapter = real_probe.ProbeAdapter(temp, min_interval=0)
            request = requests.Request(
                "GET", "https://jwgl.snut.edu.cn/eams/unlisted.action"
            ).prepare()
            with patch("requests.adapters.HTTPAdapter.send") as send:
                with self.assertRaises(real_probe.ProbeSafetyError) as caught:
                    adapter.send(request)
                send.assert_not_called()
            self.assertEqual(caught.exception.reason, "get_target")
            self.assertEqual(adapter.request_count, 0)


    def test_synthetic_auth_redirect_reports_the_immediate_source_without_sending_blocked_get(self):
        login = real_probe.AUTH_BASE + "/login"
        callback = real_probe.EAMS_BASE + "/ssoLogin.action?ticket=fixture-ticket"
        blocked = real_probe.EAMS_BASE + "/unlisted/opaque%3Dsecret/" + "x" * 41 + "/fixture-user/ST-short-fragment;jsessionid=hidden?opaque=fixture-private#hidden-fragment"
        form = {
            "username": "fixture-user", "password": "fixture-pass", "_eventId": "submit",
            "cllt": "userNameLogin", "dllt": "generalLogin", "lt": "fixture-lt",
            "execution": "fixture-execution", "_encoded": "false", "captcha": "fixture-code",
        }
        for via_callback, expected_source in ((False, "login_post"), (True, "handoff")):
            with self.subTest(via_callback=via_callback), tempfile.TemporaryDirectory() as temp:
                client = real_probe._build_client(form["username"], form["password"], Path(temp))
                sent = []

                def transport(_adapter, request, **_kwargs):
                    sent.append((request.method, request.url))
                    response = self.response(request)
                    response.status_code = 302
                    response._content_consumed = True
                    response.headers["Location"] = callback if via_callback and request.url == login else blocked
                    return response

                output = io.StringIO()
                with client.session, patch("requests.adapters.HTTPAdapter.send", autospec=True,
                                           side_effect=transport), patch.object(real_probe.time, "sleep"), \
                        patch.dict(os.environ, {"SNUT_USER": form["username"], "SNUT_PASS": form["password"]}), \
                        patch.object(real_probe, "run_probe", side_effect=lambda *_, **__: client.session.post(login, data=form)), \
                        redirect_stdout(output):
                    self.assertEqual(real_probe.main([]), 9)
                    with self.assertRaises(real_probe.ProbeSafetyError) as direct:
                        client.session.get(blocked)
                    self.assertIsNone(direct.exception.redirect_from)

                expected = [("POST", login)] + ([("GET", callback)] if via_callback else [])
                self.assertEqual(sent, expected)
                self.assertEqual(client._probe_adapter.request_count, len(expected))
                self.assertIn(real_probe.NETWORK_STEPS[expected_source] + "返回的下一跳", output.getvalue())
                self.assertIn(real_probe.SAFETY_DIAGNOSTICS["get_target"], output.getvalue())
                self.assertIn(
                    f"request={len(expected) + 1} method=GET scheme=http host=jwgl.snut.edu.cn "
                    f"path=/eams/unlisted/<redacted>/<redacted>/<redacted>/<redacted> redirect_from={expected_source}",
                    output.getvalue(),
                )
                self.assertEqual(
                    [line.split("：", 1)[1] for line in output.getvalue().splitlines()
                     if line.startswith("脱敏重定向：")],
                    ["method=POST host=authserver.snut.edu.cn path=/authserver/login status=302"]
                    + (["method=GET host=jwgl.snut.edu.cn path=/eams/ssoLogin.action status=302"]
                       if via_callback else []),
                )
                for private in ("fixture-", "https://", "ticket=", "opaque=", "jsessionid", "hidden", "secret", "ST-short-fragment", "x" * 41, "Traceback"):
                    self.assertNotIn(private, output.getvalue())

    def test_direct_host_and_origin_rejections_report_only_safe_target(self):
        for url, host in (
            ("https://private.example/unlisted?ticket=hidden#hidden", "<other-host>"),
            ("https://private-user" + chr(64) + "jwgl.snut.edu.cn:444/unlisted;ticket=hidden", "jwgl.snut.edu.cn"),
        ):
            with self.subTest(host=host), tempfile.TemporaryDirectory() as temp:
                client = real_probe._build_client("fixture-user", "fixture-pass", Path(temp))
                with client.session, patch("requests.adapters.HTTPAdapter.send") as transport, \
                        patch.dict(os.environ, {"SNUT_USER": "fixture-user", "SNUT_PASS": "fixture-pass"}), \
                        patch.object(real_probe, "run_probe", side_effect=lambda *_, **__: client.session.get(url)), \
                        redirect_stdout(io.StringIO()) as output:
                    self.assertEqual(real_probe.main([]), 9)
                transport.assert_not_called()
                self.assertEqual(client._probe_adapter.request_count, 0)
                self.assertIn(f"request=1 method=GET scheme=https host={host} path=/unlisted redirect_from=none",
                              output.getvalue())
                for private in ("private.example", "private-user", "444", "ticket", "hidden", "脱敏重定向"):
                    self.assertNotIn(private, output.getvalue())

    def test_cli_manual_captcha_allows_two_callback_hops_but_blocks_third(self):
        from urllib.parse import parse_qs, urlsplit
        from mock_school.auth import _login_page

        login = real_probe.AUTH_BASE + "/login"
        captcha = real_probe.AUTH_BASE + "/getCaptcha.htl"
        callback = real_probe.EAMS_BASE + "/ssoLogin.action?ticket=fixture-ticket"
        bare_callback = real_probe.EAMS_BASE + "/ssoLogin.action"
        parameterized_callback = bare_callback + ";jsessionid=FIXTURE"
        home = real_probe.EAMS_BASE + "/homeExt.action%3Bjsessionid=FIXTURE"
        blocked = real_probe.EAMS_BASE + "/courseTableForStd.action;jsessionid=FIXTURE"
        image = b"fixture-image"
        username, password, code = "fixture-user", "fixture-password", "fixture-code"
        sent = []
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)

            def transport(_adapter, request, **kwargs):
                index = len(sent)
                url = request.url.split("?", 1)[0]
                sent.append((request.method, url))
                self.assertTrue(kwargs["verify"])
                if index == 0:
                    return self.response(request, _login_page(captcha=True))
                if index == 1:
                    return self.response(request, image)
                if index == 2:
                    form = parse_qs(request.body)
                    self.assertEqual(form["captcha"], [code])
                    self.assertNotIn(password, request.body)
                    self.assertEqual(parse_qs(urlsplit(request.url).query)["service"],
                                     [real_probe.EAMS_BASE + "/ssoLogin.action"])
                elif index not in (3, 4, 5):
                    self.fail("blocked request reached transport")
                response = self.response(request)
                response.status_code = 302
                response._content_consumed = True
                response.headers["Location"] = {2: callback, 3: parameterized_callback, 4: home, 5: blocked}[index]
                return response

            def enter_captcha(_prompt):
                self.assertEqual((root / "raw/captcha.png").read_bytes(), image)
                return code

            with patch("requests.adapters.HTTPAdapter.send", autospec=True, side_effect=transport), \
                    patch.dict(os.environ, {"SNUT_USER": username, "SNUT_PASS": password}), \
                    patch.object(real_probe, "DEFAULT_RAW_DIR", root / "raw"), \
                    patch.object(real_probe, "DEFAULT_FIXTURE", root / "comparison/fixture.js"), \
                    patch.object(real_probe, "DEFAULT_GOLDEN", root / "comparison/golden.json"), \
                    patch.object(real_probe.time, "sleep"), \
                    patch.object(real_probe.getpass, "getpass", side_effect=enter_captcha) as manual, \
                    patch.object(real_probe, "_read_full_timetable") as timetable, \
                    redirect_stdout(io.StringIO()) as output:
                self.assertEqual(real_probe.main([]), 9)
            manual.assert_called_once()
            timetable.assert_not_called()
            self.assertFalse((root / "comparison").exists())
        self.assertEqual(sent, [("GET", login), ("GET", captcha), ("POST", login),
                                ("GET", bare_callback), ("GET", parameterized_callback), ("GET", home)])
        self.assertIn(real_probe.NETWORK_STEPS["eams_home"] + "返回的下一跳", output.getvalue())
        self.assertIn(real_probe.SAFETY_DIAGNOSTICS["get_target"], output.getvalue())
        self.assertIn("path=/eams/ssoLogin.action status=302", output.getvalue())
        self.assertIn("path=/eams/homeExt.action status=302", output.getvalue())
        self.assertIn("path=/eams/courseTableForStd.action redirect_from=eams_home", output.getvalue())
        for private in (username, password, code, "fixture-ticket", "fixture-private", "FIXTURE", "jsessionid", "https://", "Traceback"):
            self.assertNotIn(private, output.getvalue())

    def test_adapter_enforces_three_second_gap(self):
        with tempfile.TemporaryDirectory() as temp:
            adapter = real_probe.ProbeAdapter(temp, min_interval=3, max_requests=8)
            clock = [100.0]
            sleeps = []
            sends = []

            def sleep(seconds):
                sleeps.append(seconds)
                clock[0] += seconds

            def send(_adapter, request, **_kwargs):
                sends.append(clock[0])
                return self.response(request)

            with patch.object(real_probe.time, "monotonic", side_effect=lambda: clock[0]), \
                    patch.object(real_probe.time, "sleep", side_effect=sleep), \
                    patch("requests.adapters.HTTPAdapter.send", new=send):
                adapter.send(self.prepared_request())
                adapter.send(self.prepared_request())

            self.assertEqual(sleeps, [3.0])
            self.assertEqual(sends, [100.0, 103.0])
            self.assertEqual(adapter.request_count, 2)
            self.assertTrue((Path(temp) / "course_page.html").is_file())
            self.assertTrue((Path(temp) / "course_page-02.html").is_file())

    def test_adapter_stops_immediately_on_throttle_and_does_not_retry(self):
        with tempfile.TemporaryDirectory() as temp:
            adapter = real_probe.ProbeAdapter(temp, min_interval=0, max_requests=8)
            calls = []

            def send(_adapter, request, **_kwargs):
                calls.append(request.url)
                return self.response(request, "请不要过快点击".encode("utf-8"))

            with patch("requests.adapters.HTTPAdapter.send", new=send):
                with self.assertRaises(real_probe.ProbeThrottle):
                    adapter.send(self.prepared_request())
                with self.assertRaises(real_probe.ProbeThrottle):
                    adapter.send(self.prepared_request())

            self.assertEqual(len(calls), 1)
            self.assertEqual(adapter.request_count, 1)
            self.assertTrue(adapter.stopped)

    def test_cli_enforces_request_cap_and_reports_last_sent_target(self):
        with tempfile.TemporaryDirectory() as temp:
            adapter = real_probe.ProbeAdapter(temp, secret_values=("fixture-user",), max_requests=99)
            self.assertEqual(real_probe.MAX_REQUESTS, 16)
            self.assertEqual(adapter.max_requests, 16)
            last = self.prepared_request(
                "/ssoLogin.action;jsessionid=fixture-session?ticket=fixture-ticket&user=fixture-user"
            )
            last.headers["Cookie"] = "session=fixture-cookie"

            def probe(*args, **kwargs):
                for _ in range(15):
                    adapter.send(self.prepared_request())
                adapter.send(last)
                adapter.send(self.prepared_request())

            with patch.dict(os.environ, {"SNUT_USER": "fixture-user", "SNUT_PASS": "fixture-pass"}), \
                    patch.object(real_probe, "run_probe", side_effect=probe), \
                    patch.object(real_probe.time, "sleep"), \
                    patch.object(adapter, "_save_response"), \
                    patch("requests.adapters.HTTPAdapter.send", side_effect=self.response) as send, \
                    redirect_stdout(io.StringIO()) as output:
                self.assertEqual(real_probe.main([]), 5)
            self.assertEqual(send.call_count, 16)
            self.assertEqual(adapter.request_count, 16)
            self.assertIs(send.call_args.args[0], last)
            self.assertEqual(output.getvalue().splitlines(), [
                "已达到请求上限，已停止本轮",
                "脱敏诊断：已发出请求数=16/16 最后已发出请求 method=GET "
                "host=jwgl.snut.edu.cn path=/eams/ssoLogin.action",
            ])

    def test_redirect_diagnostics_collect_and_print_at_most_eight_hops(self):
        request = self.prepared_request()
        hops = [("GET", "jwgl.snut.edu.cn", "/hop-{}".format(i), 302) for i in range(10)]
        with real_probe.ProbeSession() as session:
            for hop in hops:
                request._probe_diagnostic_hop = hop
                response = self.response(request)
                response.status_code = 302
                request = self.prepared_request()
                session.rebuild_method(request, response)
        self.assertEqual(request._probe_redirect_chain, tuple(hops[:8]))

        error = real_probe.ProbeSafetyError("get_target")
        error.blocked_target = (11, "GET", "https", "jwgl.snut.edu.cn", "/blocked")
        error.redirect_chain = tuple(hops)
        with patch.dict(os.environ, {"SNUT_USER": "fixture-user", "SNUT_PASS": "fixture-pass"}), \
                patch.object(real_probe, "run_probe", side_effect=error), \
                redirect_stdout(io.StringIO()) as output:
            self.assertEqual(real_probe.main([]), 9)
        self.assertEqual(
            [line for line in output.getvalue().splitlines() if line.startswith("脱敏重定向：")],
            ["脱敏重定向：method={} host={} path={} status={}".format(*hop) for hop in hops[:8]],
        )

    def test_adapter_rejects_non_read_post(self):
        with tempfile.TemporaryDirectory() as temp:
            adapter = real_probe.ProbeAdapter(temp, min_interval=0)
            request = self.prepared_request("/elect.action", "POST", {"elect": "yes"})
            with patch("requests.adapters.HTTPAdapter.send") as send:
                with self.assertRaises(real_probe.ProbeSafetyError):
                    adapter.send(request)
                send.assert_not_called()
            self.assertEqual(adapter.request_count, 0)

    def test_http_auth_and_non_get_callback_routes_never_reach_transport(self):
        with tempfile.TemporaryDirectory() as temp:
            adapter = real_probe.ProbeAdapter(temp)
            with patch("requests.adapters.HTTPAdapter.send") as send:
                for method, url in (
                    ("GET", real_probe.AUTH_BASE.replace("https:", "http:") + "/login"),
                    ("POST", real_probe.EAMS_BASE + "/ssoLogin.action"),
                    ("POST", real_probe.EAMS_BASE + "/homeExt.action"),
                    ("GET", real_probe.EAMS_BASE + "/homeExt.action/extra"),
                ):
                    with self.subTest(method=method, url=url), self.assertRaises(real_probe.ProbeSafetyError):
                        adapter.send(requests.Request(method, url).prepare())
                send.assert_not_called()
            self.assertEqual(adapter.request_count, 0)

    def test_course_post_requires_full_term_form_without_project_id(self):
        with tempfile.TemporaryDirectory() as temp:
            adapter = real_probe.ProbeAdapter(temp, min_interval=0)
            form = {
                "ignoreHead": "1", "setting.kind": "std", "startWeek": "",
                "semester.id": "321", "ids": "12345",
            }
            adapter._assert_read_only(self.prepared_request(
                "/courseTableForStd!courseTable.action", "POST", form
            ))
            for delimiter in (";", "%3B"):
                with self.subTest(delimiter=delimiter):
                    request = self.prepared_request(
                        "/courseTableForStd!courseTable.action" + delimiter + "jsessionid=FIXTURE", "POST", form
                    )
                    with patch("requests.adapters.HTTPAdapter.send") as transport:
                        with self.assertRaises(real_probe.ProbeSafetyError) as caught:
                            adapter.send(request)
                        self.assertEqual(caught.exception.reason, "post_target")
                        transport.assert_not_called()
            for bad_form in (
                dict(form, startWeek="1"),
                dict(form, **{"project.id": "999"}),
            ):
                with self.subTest(form=bad_form), self.assertRaises(real_probe.ProbeSafetyError):
                    adapter._assert_read_only(self.prepared_request(
                        "/courseTableForStd!courseTable.action", "POST", bad_form
                    ))

    def test_auth_post_accepts_only_a_nonempty_manual_captcha_field(self):
        with tempfile.TemporaryDirectory() as temp:
            adapter = real_probe.ProbeAdapter(temp, min_interval=0)
            form = {
                "username": "mock-user", "password": "mock-encrypted",
                "_eventId": "submit", "cllt": "userNameLogin",
                "dllt": "generalLogin", "lt": "mock-lt",
                "execution": "mock-execution", "_encoded": "false",
            }
            def auth_request(fields):
                return requests.Request(
                    "POST", "https://authserver.snut.edu.cn/authserver/login",
                    data=fields,
                ).prepare()

            adapter._assert_read_only(auth_request(dict(form, captcha="mock-code")))
            with self.assertRaises(real_probe.ProbeSafetyError):
                adapter._assert_read_only(auth_request(dict(form, captcha="")))
            with self.assertRaises(real_probe.ProbeSafetyError):
                adapter._assert_read_only(auth_request(dict(form, extra="x")))

    def test_adapter_does_not_follow_post_preserving_redirects(self):
        with tempfile.TemporaryDirectory() as temp:
            adapter = real_probe.ProbeAdapter(temp, min_interval=0)
            request = requests.Request(
                "POST", "https://authserver.snut.edu.cn/authserver/login",
                data={"username": "mock-user", "password": "mock-pass", "_eventId": "submit",
                      "cllt": "userNameLogin", "dllt": "generalLogin", "lt": "mock-lt",
                      "execution": "mock-execution", "_encoded": "false"},
            ).prepare()
            response = self.response(request)
            response.status_code = 307
            response.headers["Location"] = request.url
            with patch("requests.adapters.HTTPAdapter.send", return_value=response) as send:
                with self.assertRaises(real_probe.ProbeSafetyError) as caught:
                    adapter.send(request)
                send.assert_called_once()
            self.assertEqual(caught.exception.reason, "post_redirect")

    def test_adapter_does_not_save_responses_that_echo_a_credential(self):
        with tempfile.TemporaryDirectory() as temp:
            adapter = real_probe.ProbeAdapter(temp, secret_values=("fixture-secret",), min_interval=0)
            request = self.prepared_request()
            with patch("requests.adapters.HTTPAdapter.send", new=lambda _adapter, req, **_kwargs:
                       self.response(req, b"fixture-secret echoed by the server")):
                adapter.send(request)
            self.assertEqual(list(Path(temp).iterdir()), [])

    def test_manual_captcha_retries_at_most_three_times_and_never_logs_codes(self):
        from core_py.auth import CaptchaRequired

        class FakeClient:
            def __init__(self):
                self._has_captcha = True
                self.prepare_calls = 0
                self.captcha_calls = []
                self.codes = []
                self.closed = False
                self.session = self

            def prepare(self):
                self.prepare_calls += 1
                self._has_captcha = True

            def fetch_captcha(self, save_path=None):
                self.captcha_calls.append(Path(save_path))
                Path(save_path).write_bytes(b"synthetic captcha image")
                return b"synthetic captcha image"

            def submit(self, captcha=""):
                self.codes.append(captcha)
                if len(self.codes) < 3:
                    raise CaptchaRequired("synthetic rejected captcha")

            def close(self):
                self.closed = True


        client = FakeClient()
        output = io.StringIO()
        codes = ["mock-one", "mock-two", "mock-three"]
        with tempfile.TemporaryDirectory() as temp, \
                patch.dict(os.environ, {"SNUT_USER": "mock-user", "SNUT_PASS": "mock-pass"}), \
                patch.object(real_probe, "DEFAULT_RAW_DIR", Path(temp)), \
                patch.object(real_probe, "_build_client", return_value=client), \
                patch.object(real_probe, "_read_full_timetable"), \
                patch.object(real_probe, "sanitize_saved_response"), \
                patch.object(real_probe, "compare_sanitized_sample", return_value=True), \
                patch("getpass.getpass", side_effect=codes), \
                redirect_stdout(output):
            result = real_probe.main([])
            captcha_file_exists = (Path(temp) / "captcha.png").is_file()

        self.assertEqual(result, 0)
        self.assertEqual(client.codes, codes)
        self.assertEqual(client.prepare_calls, 3)
        self.assertEqual(len(client.captcha_calls), 3)
        self.assertTrue(captcha_file_exists)
        self.assertTrue(client.closed)
        for code in codes:
            self.assertNotIn(code, output.getvalue())

    def test_manual_captcha_stops_after_three_rejections(self):
        from core_py.auth import CaptchaRequired

        class FakeClient:
            _has_captcha = True

            def __init__(self):
                self.prepare_calls = 0
                self.submit_calls = 0
                self.session = self

            def prepare(self):
                self.prepare_calls += 1
                self._has_captcha = True

            def fetch_captcha(self, save_path=None):
                Path(save_path).write_bytes(b"synthetic captcha image")

            def submit(self, captcha=""):
                self.submit_calls += 1
                raise CaptchaRequired("synthetic rejection")

            def close(self):
                pass

        client = FakeClient()
        output = io.StringIO()
        with tempfile.TemporaryDirectory() as temp, \
                patch.dict(os.environ, {"SNUT_USER": "mock-user", "SNUT_PASS": "mock-pass"}), \
                patch.object(real_probe, "DEFAULT_RAW_DIR", Path(temp)), \
                patch.object(real_probe, "_build_client", return_value=client), \
                patch("getpass.getpass", side_effect=["mock-a", "mock-b", "mock-c"]), \
                redirect_stdout(output):
            result = real_probe.main([])

        self.assertEqual(result, 3)
        self.assertIn("需要验证码", output.getvalue())
        self.assertEqual(client.submit_calls, 3)
        self.assertEqual(client.prepare_calls, 3)

    def test_captcha_response_is_not_saved_twice_by_adapter(self):
        with tempfile.TemporaryDirectory() as temp:
            adapter = real_probe.ProbeAdapter(temp, min_interval=0)
            request = requests.Request(
                "GET", "https://authserver.snut.edu.cn/authserver/getCaptcha.htl"
            ).prepare()
            adapter._save_response(request, b"synthetic image", 1)
            self.assertEqual(list(Path(temp).iterdir()), [])

    def test_captcha_image_get_is_explicitly_allowlisted(self):
        with tempfile.TemporaryDirectory() as temp:
            adapter = real_probe.ProbeAdapter(temp, min_interval=0)
            request = requests.Request(
                "GET", "https://authserver.snut.edu.cn/authserver/getCaptcha.htl"
            ).prepare()
            adapter._assert_read_only(request)
            self.assertEqual(
                adapter._response_kind(request.url), ("captcha", ".png")
            )

    def test_sanitizer_keeps_timetable_structure_and_removes_identity_fields(self):
        source = '''var unitCount = 3;
var teachers = [{id:42,name:"真实教师姓名"}];
var studentName: "真实学生姓名", studentId: 123456;
var activity = new TaskActivity(actTeacherId.join(','), actTeacherName.join(','),
 "private-course-id", "保留课程名"+periodInfo+"(A)", "", "教学楼 A101", "01010");
index = 1*unitCount+2;
bg.form.addInput(form,"ids","123456");
'''
        sanitized = real_probe.sanitize_timetable_source(source)
        self.assertNotIn("真实教师姓名", sanitized)
        self.assertNotIn("真实学生姓名", sanitized)
        self.assertNotIn("123456", sanitized)
        self.assertNotIn("private-course-id", sanitized)
        self.assertIn("保留课程名", sanitized)
        self.assertIn("教学楼 A101", sanitized)
        parsed = real_probe.snapshot_text_from_string(sanitized)
        self.assertEqual(parsed["unit_count"], 3)
        self.assertEqual(parsed["courses"][0]["name"], "保留课程名")
        self.assertEqual(parsed["courses"][0]["room"], "教学楼 A101")
        self.assertEqual(parsed["courses"][0]["units"], [2])
        self.assertEqual(parsed["courses"][0]["weeks"], [1, 3])

    def test_sanitized_sample_matches_python_and_js_on_local_data(self):
        raw = '''var unitCount = 3;
var teachers = [{id:42,name:"Mock teacher"}];
var activity = new TaskActivity(actTeacherId.join(','), actTeacherName.join(','),
 "mock-course-id", "Mock course"+periodInfo+"(A)", "", "Mock room", "01010");
index = 1*unitCount+2;
var sessionToken = "mock-secret";
'''
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            raw_dir = root / "raw"
            raw_dir.mkdir()
            (raw_dir / "timetable.js").write_text(raw, encoding="utf-8")
            fixture = root / "real_sanitized.js"
            golden = root / "real_sanitized.json"
            real_probe.sanitize_saved_response(
                raw_dir, fixture, golden, secret_values=("mock-secret",)
            )
            self.assertTrue(golden.is_file())
            self.assertTrue(real_probe.compare_sanitized_sample(fixture, emit=False))
            self.assertNotIn("Mock teacher", fixture.read_text(encoding="utf-8"))
            fixture_text = fixture.read_text(encoding="utf-8")
            self.assertNotIn("mock-course-id", fixture_text)
            self.assertNotIn("mock-secret", fixture_text)

    def test_comparison_reports_field_path_without_values(self):
        fixture = real_probe.ROOT / "contract" / "fixtures" / "preview.js"
        python_value = real_probe.snapshot_text(fixture.read_text(encoding="utf-8"))
        js_value = json.loads(json.dumps(python_value))
        js_value["courses"][0]["weeks"][0] = 999
        output = io.StringIO()
        with patch.object(real_probe, "_node_snapshot", return_value=js_value), \
                redirect_stdout(output):
            result = real_probe.compare_sanitized_sample(fixture, emit=True)
        self.assertFalse(result)
        self.assertIn("courses[0].weeks[0]", output.getvalue())
        self.assertNotIn("999", output.getvalue())

    def test_offline_check_skips_when_real_sample_is_missing(self):
        output = io.StringIO()
        with tempfile.TemporaryDirectory() as temp, \
                patch.object(check_offline, "ROOT", Path(temp)), redirect_stdout(output):
            check_offline._check_saved_real_sample()
        self.assertTrue(output.getvalue().strip())

    def test_private_real_sample_directory_is_git_ignored(self):
        ignore = (real_probe.ROOT / ".gitignore").read_text(encoding="utf-8")
        self.assertIn("/samples/private/", ignore.splitlines())


if __name__ == "__main__":
    unittest.main()
