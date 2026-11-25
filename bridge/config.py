"""Explicit, fail-closed configuration for the local bridge."""
import os
from pathlib import Path
from urllib.parse import urlsplit


class ConfigurationError(ValueError):
    pass


def default_data_dir():
    if os.name == "nt":
        root = os.environ.get("LOCALAPPDATA")
        base = Path(root) if root else Path.home() / "AppData" / "Local"
    else:
        root = os.environ.get("XDG_DATA_HOME")
        base = Path(root) if root else Path.home() / ".local" / "share"
    return base / "Kege" / "bridge"


def _clean_base(value, name):
    if not isinstance(value, str) or not value or value != value.strip():
        raise ConfigurationError("{} must be configured explicitly".format(name))
    try:
        parsed = urlsplit(value)
        _ = parsed.port
    except ValueError as exc:
        raise ConfigurationError("{} is not a valid base URL".format(name)) from exc
    if (parsed.username or parsed.password or parsed.query or parsed.fragment or
            not parsed.hostname or parsed.path.rstrip("/") != parsed.path):
        raise ConfigurationError("{} is not a valid base URL".format(name))
    return value.rstrip("/"), parsed


def validate_upstream_endpoints(auth_base, eams_base, allow_loopback=False):
    """Validate project origins; loopback is opt-in for fixture tests only."""
    auth, auth_url = _clean_base(auth_base, "KEGE_BRIDGE_AUTH_BASE")
    eams, eams_url = _clean_base(eams_base, "KEGE_BRIDGE_EAMS_BASE")
    auth_ok = (auth_url.scheme == "https" and auth_url.hostname.lower() == "authserver.snut.edu.cn" and
               auth_url.port in (None, 443) and auth_url.path == "/authserver")
    eams_ok = (eams_url.scheme == "http" and eams_url.hostname.lower() == "jwgl.snut.edu.cn" and
               eams_url.port in (None, 80) and eams_url.path == "/eams")
    if allow_loopback:
        auth_ok = auth_ok or (auth_url.scheme == "http" and auth_url.hostname in ("127.0.0.1", "::1") and
                              auth_url.port not in (None, 80) and auth_url.path == "/authserver")
        eams_ok = eams_ok or (eams_url.scheme == "http" and eams_url.hostname in ("127.0.0.1", "localhost", "::1") and
                              eams_url.port not in (None, 80) and eams_url.path == "/eams")
    if not auth_ok:
        raise ConfigurationError("认证地址必须是计划书指定的 HTTPS 地址")
    if not eams_ok:
        raise ConfigurationError("教务地址必须是计划书指定的 HTTP 地址")
    return auth, eams


class BridgeConfig(object):
    def __init__(self, auth_base, eams_base, data_dir=None, request_interval=3.0,
                 http_timeout=60, allow_loopback=False):
        self.auth_base, self.eams_base = validate_upstream_endpoints(auth_base, eams_base, allow_loopback)
        self.data_dir = Path(data_dir) if data_dir is not None else default_data_dir()
        self.request_interval = (max(3.0, float(request_interval)) if not allow_loopback else
                                max(0.0, float(request_interval)))
        self.http_timeout = int(http_timeout)
        self.sso_service_url = self.eams_base + "/ssoLogin.action"

    @classmethod
    def from_environment(cls, data_dir=None):
        auth_base, eams_base = validate_upstream_endpoints(
            os.environ.get("KEGE_BRIDGE_AUTH_BASE", ""),
            os.environ.get("KEGE_BRIDGE_EAMS_BASE", ""),
        )
        return cls(auth_base, eams_base, data_dir=data_dir)
