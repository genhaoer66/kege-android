"""Verify that the offline preview cold-starts in airplane mode on an emulator."""
import argparse
import re
import subprocess
import time
from uuid import uuid4
from xml.etree import ElementTree

PACKAGE = "com.kege.snut"
EXPECTED = {"\u4eca\u5929 2 \u95e8\u8bfe", "\u79bb\u7ebf\u6837\u4f8b", "\u865a\u6784\u8bfe\u8868 \u00b7 \u975e\u5b9e\u9645\u6392\u8bfe"}
COURSES = {"\u5de5\u7a0b\u5236\u56fe", "\u6750\u6599\u529b\u5b66"}


def check(serial):
    if not re.fullmatch(r"emulator-\d+", serial):
        raise SystemExit("Pass the serial of an Android emulator, not a physical device")

    def adb(*args):
        result = subprocess.run(["adb", "-s", serial, *args], check=True, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, encoding="utf-8", errors="replace", timeout=20)
        return result.stdout.strip()

    if adb("shell", "getprop", "ro.kernel.qemu") != "1":
        raise SystemExit("Device does not identify itself as an emulator")
    sdk = int(adb("shell", "getprop", "ro.build.version.sdk"))
    if sdk < 29:
        raise SystemExit("Preview requires API 29 or later")
    if not adb("shell", "pm", "path", PACKAGE).startswith("package:"):
        raise SystemExit("Install the preview APK on the emulator first")

    def airplane_mode():
        return adb("shell", "settings", "get", "global", "airplane_mode_on")

    original = airplane_mode()
    if original not in ("0", "1"):
        raise SystemExit("Unknown emulator airplane-mode state")

    # WebView may publish its accessibility tree a few seconds after Activity startup.
    dump = "/data/local/tmp/kege-{}.xml".format(uuid4().hex)
    try:
        adb("shell", "cmd", "connectivity", "airplane-mode", "enable")
        if airplane_mode() != "1":
            raise RuntimeError("Airplane mode did not enable")
        adb("shell", "am", "force-stop", PACKAGE)
        launch = adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")
        if "Status: ok" not in launch:
            raise RuntimeError("Preview did not launch: " + launch)
        deadline = time.monotonic() + 30
        last_error = None
        while time.monotonic() < deadline:
            adb("shell", "rm", "-f", dump)
            try:
                adb("shell", "uiautomator", "dump", dump)
                tree = ElementTree.fromstring(adb("shell", "cat", dump))
            except (subprocess.CalledProcessError, ElementTree.ParseError) as error:
                last_error = error
                time.sleep(0.5)
                continue
            nodes = [item for item in tree.iter("node") if item.get("package") == PACKAGE]
            labels = {item.get("text") for item in nodes}
            buttons = [item.get("text", "") + item.get("content-desc", "") for item in nodes
                       if item.get("class") == "android.widget.Button"]
            if EXPECTED <= labels and all(any(course in button for button in buttons) for course in COURSES):
                if airplane_mode() != "1":
                    raise RuntimeError("Airplane mode changed during the check")
                print("PASS API {} airplane-mode cold launch: preview labels and two sample courses".format(sdk))
                break
            time.sleep(0.5)
        else:
            raise RuntimeError("Preview labels were not observed in the accessibility tree") from last_error
    finally:
        try:
            adb("shell", "cmd", "connectivity", "airplane-mode", "enable" if original == "1" else "disable")
            if airplane_mode() != original:
                raise RuntimeError("Unable to restore airplane-mode state")
        finally:
            adb("shell", "rm", "-f", dump)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("serial", help="explicit emulator serial from adb devices")
    check(parser.parse_args().serial)
