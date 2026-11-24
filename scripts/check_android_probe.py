"""Run the isolated bridge probe against a specified Android emulator."""
import argparse
from pathlib import Path
import subprocess
import sys
import time
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from proto.android_probe_server import running

PACKAGE = "com.kege.snut.probe"


def adb(serial, *args):
    return subprocess.run(["adb", "-s", serial, *args], check=True, text=True,
                          encoding="utf-8", errors="replace", stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, timeout=20).stdout.strip()


def wait_for(serial, marker, deadline):
    dump = "/data/local/tmp/kege-probe.xml"
    while time.monotonic() < deadline:
        try:
            adb(serial, "shell", "uiautomator", "dump", dump)
            tree = ElementTree.fromstring(adb(serial, "shell", "cat", dump))
            text = " ".join(node.get("text", "") for node in tree.iter("node"))
            if marker in text:
                return text
        except (subprocess.CalledProcessError, ElementTree.ParseError):
            pass
        time.sleep(0.5)
    return ""


def start(serial, component, mode, **extras):
    command = ["shell", "am", "start", "-n", component]
    for name, value in extras.items():
        command.extend(["--es", name, str(value)])
    command.extend(["--es", "mode", mode])
    adb(serial, *command)


def run_probe(serial, ports):
    component = PACKAGE + "/.ProbeActivity"
    base = "http://10.0.2.2:{}/".format(ports["http"])
    adb(serial, "install", "-r", "dist/kege-network-probe.apk")
    adb(serial, "shell", "am", "force-stop", PACKAGE)
    start(serial, component, "set", baseUrl=base)
    if not wait_for(serial, "KEGE_PROBE_SET_DONE:", time.monotonic() + 20):
        raise SystemExit("probe set result was not observed")
    adb(serial, "shell", "am", "force-stop", PACKAGE)
    start(serial, component, "inspect", baseUrl=base)
    text = wait_for(serial, "KEGE_PROBE_DONE:", time.monotonic() + 20)
    expected = '"plain_probe": true, "secure_probe": false'
    if not text or expected not in text:
        raise SystemExit("unexpected HTTP Cookie result: " + text)

    adb(serial, "shell", "am", "force-stop", PACKAGE)
    start(serial, component, "tls", tlsPort=ports["https"])
    tls_text = wait_for(serial, "KEGE_TLS_DONE:", time.monotonic() + 20)
    expected_landing = '"landing":{"auth_fixture":false,"host_fixture":true,"scoped_fixture":false}'
    expected_secure = '"secure":{"auth_fixture":true,"host_fixture":true,"scoped_fixture":true}'
    if not tls_text or expected_landing not in tls_text or expected_secure not in tls_text:
        raise SystemExit("unexpected Android TLS redirect/Cookie result: " + tls_text)

    adb(serial, "shell", "am", "force-stop", PACKAGE)
    start(serial, component, "storage-set")
    if not wait_for(serial, "KEGE_STORAGE_SET_DONE", time.monotonic() + 15):
        raise SystemExit("storage write result was not observed")
    adb(serial, "shell", "am", "force-stop", PACKAGE)
    start(serial, component, "storage-inspect")
    stored = wait_for(serial, "KEGE_STORAGE_INSPECT_DONE:", time.monotonic() + 15)
    if "credentials=true,cookie=true,encrypted=true,snapshot=true,cleared=true" not in stored:
        raise SystemExit("persistent storage result was not observed: " + stored)
    print("PASS Android NativeBridge HTTP/TLS callback, redirect, Cookie policy and persistent storage probe")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("serial")
    args = parser.parse_args()
    if adb(args.serial, "shell", "getprop", "ro.kernel.qemu") != "1":
        raise SystemExit("emulator required")
    cert_dir = ROOT / "build/network-probe/certs"
    cert = cert_dir / "server.crt"
    key = cert_dir / "server.key"
    ca = cert_dir / "ca.crt"
    if not cert.is_file() or not key.is_file() or not ca.is_file():
        raise SystemExit("build the isolated network probe first")
    with running(str(cert), str(key)) as ports:
        run_probe(args.serial, ports)


if __name__ == "__main__":
    main()