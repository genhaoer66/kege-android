"""用内存传输桩核对认证跳转改写，不解析或访问任何真实地址。"""
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from requests import Request
from requests.adapters import HTTPAdapter
from requests.exceptions import SSLError

from core_py.auth_http import HTTPClient, ThrottledAdapter


class AuthTransportTest(TestCase):
    def test_only_exact_auth_host_on_default_http_port_is_upgraded(self):
        adapter = ThrottledAdapter(min_interval=0, max_retries=0)
        self.addCleanup(adapter.close)
        cases = (
            ('http://auth.example.invalid/start?service=sample', 'https://auth.example.invalid/start?service=sample'),
            ('http://auth.example.invalid:80/start', 'https://auth.example.invalid/start'),
            ('https://auth.example.invalid/start', 'https://auth.example.invalid/start'),
            ('http://auth.example.invalid.other.invalid/start', 'http://auth.example.invalid.other.invalid/start'),
            ('http://auth.example.invalid:8080/start', 'http://auth.example.invalid:8080/start'),
            ('http://timetable.example.invalid/start', 'http://timetable.example.invalid/start'),
        )
        with patch.object(adapter, 'FORCE_HTTPS_HOST', 'auth.example.invalid'), patch.object(HTTPAdapter, 'send') as send:
            for url, expected in cases:
                with self.subTest(url=url):
                    request = Request('GET', url).prepare()
                    adapter.send(request)
                    self.assertEqual(send.call_args.args[0].url, expected)

    def test_tls_failure_does_not_trigger_unverified_retry(self):
        client = HTTPClient(SimpleNamespace(http_timeout=3))
        self.addCleanup(client.session.close)
        url = 'https://auth.example.invalid/start'
        with patch.object(client.session, 'request', side_effect=SSLError('fixture')) as request:
            with self.assertRaises(SSLError):
                client._request('GET', url)
            with self.assertRaisesRegex(ValueError, 'verification'):
                client._request('GET', url, verify=False)
            request.assert_called_once_with('GET', url, timeout=3, verify=True)
