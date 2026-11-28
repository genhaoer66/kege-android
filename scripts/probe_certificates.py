"""Create short-lived, synthetic certificates for the emulator-only TLS fixture."""
from pathlib import Path
import subprocess


def run(openssl, *args):
    subprocess.run([str(openssl), *[str(arg) for arg in args]], check=True, timeout=40,
                   stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def create_certificates(destination, openssl="openssl", *, host="10.0.2.2"):
    if host not in ("10.0.2.2", "127.0.0.1"):
        raise ValueError("fixture TLS certificates are local only")
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    ca_key = destination / "ca.key"
    ca_cert = destination / "ca.crt"
    server_key = destination / "server.key"
    server_csr = destination / "server.csr"
    server_cert = destination / "server.crt"
    extensions = destination / "server.ext"
    extensions.write_text(
        "basicConstraints=critical,CA:FALSE\n"
        "keyUsage=critical,digitalSignature,keyEncipherment\n"
        "extendedKeyUsage=serverAuth\n"
        f"subjectAltName=IP:{host}\n"
        "subjectKeyIdentifier=hash\n"
        "authorityKeyIdentifier=keyid,issuer\n",
        encoding="ascii",
    )
    run(openssl, "req", "-x509", "-newkey", "rsa:2048", "-sha256", "-nodes", "-days", "30",
        "-subj", "/CN=Kege-Android-Probe-CA", "-addext", "basicConstraints=critical,CA:TRUE",
        "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-addext", "subjectKeyIdentifier=hash",
        "-keyout", ca_key, "-out", ca_cert)
    run(openssl, "req", "-new", "-newkey", "rsa:2048", "-sha256", "-nodes",
        "-subj", f"/CN={host}", "-addext", f"subjectAltName=IP:{host}",
        "-keyout", server_key, "-out", server_csr)
    run(openssl, "x509", "-req", "-in", server_csr, "-CA", ca_cert, "-CAkey", ca_key,
        "-CAcreateserial", "-out", server_cert, "-days", "30", "-sha256", "-extfile", extensions)
    run(openssl, "verify", "-CAfile", ca_cert, "-verify_ip", host, server_cert)
    return ca_cert, server_cert, server_key