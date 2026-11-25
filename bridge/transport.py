"""No-retry, rate-limited HTTP transport restricted to configured origins."""
import threading
import time
from urllib.parse import urlsplit, urlunsplit

import requests
from core_py.auth_http import ThrottledAdapter


class GuardedAdapter(ThrottledAdapter):
    _global_lock = threading.RLock()
    _global_last_at = 0.0

    def __init__(self, auth_base, eams_base, min_interval):
        super(GuardedAdapter, self).__init__(min_interval, max_retries=0)
        self._allowed = []
        for base in (auth_base, eams_base):
            parts = urlsplit(base)
            self._allowed.append((parts.scheme.lower(), parts.hostname.lower(),
                                  parts.port or (443 if parts.scheme.lower() == "https" else 80),
                                  parts.path.rstrip("/")))

    def send(self, request, **kwargs):
        target = urlsplit(request.url)
        auth_host = self._allowed[0][1]
        if (target.scheme.lower() == "http" and target.hostname and
                target.hostname.lower() == auth_host and target.port in (None, 80)):
            request.url = urlunsplit(("https", auth_host, target.path, target.query, target.fragment))
            target = urlsplit(request.url)
        scheme = target.scheme.lower()
        host = (target.hostname or "").lower()
        port = target.port or (443 if scheme == "https" else 80)
        path = target.path.rstrip("/")
        allowed = any(scheme == expected_scheme and host == expected_host and port == expected_port and
                      (path == prefix or path.startswith(prefix + "/"))
                      for expected_scheme, expected_host, expected_port, prefix in self._allowed)
        if not allowed:
            raise requests.exceptions.InvalidURL("upstream destination is outside configured origins")
        # One process-wide gap applies across concurrent sessions and both hosts.
        with self._global_lock:
            waited = time.monotonic() - type(self)._global_last_at
            if waited < self.min_interval:
                time.sleep(self.min_interval - waited)
            try:
                return super(GuardedAdapter, self).send(request, **kwargs)
            finally:
                type(self)._global_last_at = time.monotonic()
