"""Run the HTTPS/HTTP fixture against an independent host-side cookie jar."""
import argparse
from http.cookiejar import CookieJar
import json
from pathlib import Path
import ssl
import subprocess
import tempfile
from urllib.error import URLError
from urllib.request import build_opener, HTTPCookieProcessor, HTTPSHandler, ProxyHandler

from loopback import running


def get_json(opener, url):
    with opener.open(url, timeout=4) as response:
        assert response.status == 200, response.status
        return response.geturl(), json.load(response)


def rejects_certificate(opener, url):
    try:
        with opener.open(url, timeout=4):
            pass
    except URLError as error:
        if isinstance(error.reason, ssl.SSLCertVerificationError):
            return
        raise
    raise AssertionError("TLS certificate was unexpectedly accepted")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--openssl", default="openssl")
    options = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="kege-tls-") as temp:
        cert = Path(temp) / "cert.pem"
        key = Path(temp) / "local.pem"
        subprocess.run([options.openssl, "req", "-new", "-newkey", "rsa:2048", "-x509",
                        "-nodes", "-days", "1", "-subj", "/CN=localhost",
                        "-addext", "subjectAltName=DNS:localhost", "-keyout", str(key),
                        "-out", str(cert)], check=True, timeout=30, stdout=subprocess.DEVNULL)
        with running(str(cert), str(key)) as (secure, plain):
            raw = build_opener(ProxyHandler({}))
            rejects_certificate(raw, secure + "/verify")
            print("PASS unknown certificate rejected")
            context = ssl.create_default_context(cafile=str(cert))
            client = build_opener(ProxyHandler({}), HTTPSHandler(context=context), HTTPCookieProcessor(CookieJar()))
            rejects_certificate(client, secure.replace("localhost", "127.0.0.1") + "/verify")
            print("PASS mismatched TLS hostname rejected")
            none = dict(auth_fixture=False, scoped_fixture=False, host_fixture=False)
            assert get_json(client, secure + "/verify")[1] == none
            where, cookies = get_json(client, secure + "/start")
            assert (where, cookies) == (plain + "/landing", none), (where, cookies)
            print("PASS HTTPS redirect reaches HTTP without cross-host cookies")
            same_host = plain.replace("127.0.0.1", "localhost") + "/landing"
            assert get_json(client, same_host)[1] == dict(none, host_fixture=True)
            print("PASS Secure cookies omitted on HTTP even with the same hostname")
            assert get_json(client, secure + "/verify")[1] == dict(none, auth_fixture=True, host_fixture=True)
            assert get_json(client, secure + "/secure/verify")[1] == dict(
                none, auth_fixture=True, scoped_fixture=True, host_fixture=True
            )
            print("PASS HTTPS cookie reuse and path scoping")


if __name__ == "__main__":
    main()
