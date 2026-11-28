"""Serve synthetic CAS and EAMS over TLS to one USB Android device only."""
import argparse
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "proto"))
from network_app_server import running, USB_AUTH_PORT, USB_EAMS_PORT

PACKAGE = "com.kege.snut.usbfixture"
CERTS = ROOT / "build/usb-fixture/certs"


def run_fixture(adb):
    def run(*args):
        subprocess.run([adb, "-d", *args], check=True, timeout=15)

    run("get-state")
    mapped = []
    try:
        with running(CERTS / "server.crt", CERTS / "server.key", usb=True) as fixture:
            for port in (USB_AUTH_PORT, USB_EAMS_PORT):
                endpoint = "tcp:" + str(port)
                run("reverse", "--no-rebind", endpoint, endpoint)
                mapped.append(endpoint)
            run("shell", "am", "start", "-n", PACKAGE + "/com.kege.snut.NetworkActivity")
            print("USB fixture ready. Commands: off (503), on, status, quit.", flush=True)
            state = fixture["state"]
            for line in sys.stdin:
                command = line.strip().lower()
                if command == "quit":
                    break
                if command in ("off", "on"):
                    state.offline = command == "off"
                if command in ("off", "on", "status"):
                    print(f"offline={state.offline}; timetable_queries={state.timetable_posts}", flush=True)
    finally:
        for endpoint in reversed(mapped):
            try:
                run("reverse", "--remove", endpoint)
            except (subprocess.SubprocessError, OSError):
                print(f"USB device unavailable; could not remove {endpoint}", file=sys.stderr)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adb", default="adb")
    run_fixture(parser.parse_args().adb)
