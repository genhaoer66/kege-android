"""Verify cookie, silent-SSO, and saved-credential recovery on an emulator using local fixtures only."""
import argparse
from pathlib import Path
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "proto"))
from network_app_server import running

PACKAGE = "com.kege.snut.network"
ACTIVITY = PACKAGE + "/com.kege.snut.NetworkActivity"
APK = ROOT / "dist/kege-network.apk"


def adb(serial, *args, timeout=20):
    result = subprocess.run(["adb", "-s", serial, *args], check=True, text=True,
                            encoding="utf-8", errors="replace", stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, timeout=timeout)
    return result.stdout.strip()


def tree(serial):
    remote = "/sdcard/kege-network-tree.xml"
    adb(serial, "shell", "uiautomator", "dump", remote, timeout=20)
    return ET.fromstring(adb(serial, "shell", "cat", remote))


def wait_text(serial, text, timeout=60):
    deadline = time.monotonic() + timeout
    last = ""
    while time.monotonic() < deadline:
        try:
            root = tree(serial)
            last = " ".join(node.attrib.get("text", "") for node in root.iter("node"))
            if text in last:
                return root
        except (subprocess.CalledProcessError, ET.ParseError):
            pass
        time.sleep(0.5)
    raise RuntimeError("Timed out waiting for UI text {!r}; observed {!r}".format(text, last[:500]))


def bounds(node):
    value = node.attrib.get("bounds", "")
    pieces = value.replace("][", ",").replace("[", "").replace("]", "").split(",")
    if len(pieces) != 4:
        raise RuntimeError("UI node has no usable bounds")
    return tuple(int(part) for part in pieces)


def tap_node(serial, node):
    left, top, right, bottom = bounds(node)
    adb(serial, "shell", "input", "tap", str((left + right) // 2), str((top + bottom) // 2))


def start(serial, ports, **extras):
    command = ["shell", "am", "start", "-n", ACTIVITY,
        "--es", "authPort", str(ports["auth"]),
        "--es", "eamsPort", str(ports["eams"])]
    for name, value in extras.items():
        command.extend(["--es", name, str(value)])
    adb(serial, *command)


def clear_app(serial):
    adb(serial, "shell", "am", "force-stop", PACKAGE)
    adb(serial, "shell", "pm", "clear", PACKAGE)


def assert_course_visible(serial):
    wait_text(serial, "数据更新于", timeout=70)

def assert_stale_cache_visible(serial):
    wait_text(serial, "（离线缓存）", timeout=70)

def tap_text(serial, text):
    root = wait_text(serial, text, timeout=10)
    node = next(item for item in root.iter("node") if item.attrib.get("text") == text)
    tap_node(serial, node)


def submit_fixture_credentials(serial, ports):
    start(serial, ports)
    root = wait_text(serial, "本机模拟登录")
    fields = [node for node in root.iter("node") if node.attrib.get("class", "").endswith("EditText")]
    if len(fields) < 2:
        raise RuntimeError("Expected synthetic credential form fields")
    tap_node(serial, fields[0])
    adb(serial, "shell", "input", "text", "fixture-user")
    root = tree(serial)
    password_field = next(node for node in root.iter("node")
                          if node.attrib.get("resource-id") == "login-password")
    tap_node(serial, password_field)
    adb(serial, "shell", "input", "text", "fixturepass")
    adb(serial, "shell", "input", "keyevent", "4")
    root = wait_text(serial, "登录并读取课表", timeout=5)
    button = next(node for node in root.iter("node") if node.attrib.get("text") == "登录并读取课表")
    tap_node(serial, button)


def run_captcha(serial, cert, key):
    with running(cert, key, captcha_required=True) as fixture:
        clear_app(serial)
        submit_fixture_credentials(serial, fixture)
        root = wait_text(serial, "图形验证码", timeout=35)
        field = next(node for node in root.iter("node")
                     if node.attrib.get("resource-id") == "login-captcha")
        tap_node(serial, field)
        adb(serial, "shell", "input", "text", "2468")
        adb(serial, "shell", "input", "keyevent", "4")
        root = wait_text(serial, "提交验证码", timeout=5)
        button = next(node for node in root.iter("node") if node.attrib.get("text") == "提交验证码")
        tap_node(serial, button)
        assert_course_visible(serial)
        state = fixture["state"]
        if state.credential_posts != 2 or state.sso_accepts != 1 or state.timetable_posts != 1:
            raise RuntimeError("Mock CAPTCHA retry did not complete exactly once")
        print("PASS Android mock CAPTCHA: challenge shown, fixture answer submitted through UI, timetable loaded")
        adb(serial, "shell", "am", "force-stop", PACKAGE)
        clear_app(serial)


def run(serial):
    if not APK.is_file():
        raise SystemExit("Build dist/kege-network.apk first")
    cert_dir = ROOT / "build/network-app/certs"
    cert, key = cert_dir / "server.crt", cert_dir / "server.key"
    if not cert.is_file() or not key.is_file():
        raise SystemExit("Build the emulator-only fixture certificates first")
    if adb(serial, "shell", "getprop", "ro.kernel.qemu") != "1":
        raise SystemExit("Refusing to install the mock app on a physical device; emulator required")
    with running(cert, key) as fixture:
        adb(serial, "install", "-r", str(APK))
        clear_app(serial)
        submit_fixture_credentials(serial, fixture)
        assert_course_visible(serial)
        state = fixture["state"]
        if state.credential_posts != 1 or state.sso_accepts != 1 or state.timetable_posts < 1:
            raise RuntimeError("Initial mock login/timetable did not complete")
        baseline_logins = state.credential_posts
        baseline_timetable_posts = state.timetable_posts

        adb(serial, "shell", "am", "force-stop", PACKAGE)
        start(serial, fixture)
        assert_course_visible(serial)
        if state.credential_posts != baseline_logins or state.timetable_posts <= baseline_timetable_posts:
            raise RuntimeError("Cold restart did not reuse persisted Cookie state")
        after_cookie_posts = state.timetable_posts
        sso_before = state.silent_sso_checks

        state.expire_eams_once = True
        adb(serial, "shell", "am", "force-stop", PACKAGE)
        start(serial, fixture)
        assert_course_visible(serial)
        if state.silent_sso_checks != sso_before + 1:
            raise RuntimeError("Expired EAMS session did not use CAS silent SSO")
        if state.credential_posts != baseline_logins or state.timetable_posts <= after_cookie_posts:
            raise RuntimeError("Silent SSO did not recover without resubmitting credentials")
        after_sso_posts = state.timetable_posts

        adb(serial, "shell", "am", "force-stop", PACKAGE)
        start(serial, fixture, testClearCookies="1")
        assert_course_visible(serial)
        if state.credential_posts != baseline_logins + 1 or state.timetable_posts <= after_sso_posts:
            raise RuntimeError("Saved-credential recovery did not follow both session tiers")
        after_credential_posts = state.timetable_posts

        state.offline = True
        adb(serial, "shell", "am", "force-stop", PACKAGE)
        start(serial, fixture)
        assert_stale_cache_visible(serial)
        if state.timetable_posts != after_credential_posts:
            raise RuntimeError("Offline cache fallback unexpectedly queried timetable")

        state.offline = False
        tap_text(serial, "退出登录")
        tap_text(serial, "确认退出")
        wait_text(serial, "本机模拟登录", timeout=15)
        cleared_posts = state.credential_posts
        adb(serial, "shell", "am", "force-stop", PACKAGE)
        start(serial, fixture)
        root = wait_text(serial, "本机模拟登录", timeout=30)
        labels = [node.attrib.get("text", "") for node in root.iter("node")]
        if any("离线缓存" in value or "数据更新于" in value for value in labels):
            raise RuntimeError("Logout left a cached snapshot visible after restart")
        if state.credential_posts != cleared_posts:
            raise RuntimeError("Logout left credentials available for automatic login")
        print("PASS Android mock app: fresh login, Cookie reuse, CAS SSO, credential fallback, offline cache, logout clears Cookie/credentials/snapshot")
        print("Fixture counters: credential_posts={}, silent_sso_checks={}, sso_callbacks={}, timetable_checks={}, timetable_posts={}".format(
            state.credential_posts, state.silent_sso_checks, state.sso_accepts,
            state.timetable_checks, state.timetable_posts))
        adb(serial, "shell", "am", "force-stop", PACKAGE)
        clear_app(serial)
        print("Synthetic app data cleared from emulator.")
    run_captcha(serial, cert, key)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("serial")
    run(parser.parse_args().serial)
