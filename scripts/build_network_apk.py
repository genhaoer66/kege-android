"""Build isolated local-mock and user-operated T-04 Android APK variants."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

from probe_certificates import create_certificates

ROOT = Path(__file__).resolve().parents[1]
MOCK_APP = ROOT / "android/network_app"
T04_APP = ROOT / "android/t04_app"
USB_APP = ROOT / "android/usb_fixture"
NETWORK_SOURCES = sorted((ROOT / "android/network/src").rglob("*.java")) + sorted(
    (MOCK_APP / "src").rglob("*.java")
) + sorted((ROOT / "android/src").glob("com/kege/snut/CalendarShare*.java"))
REMINDER_SOURCES = sorted((ROOT / "android/reminder/src").rglob("*.java"))
REMINDER_PERMISSIONS = ("POST_NOTIFICATIONS", "SCHEDULE_EXACT_ALARM")
NATIVE_SOURCES = [
    "crypto.js", "parse_timetable.js", "session.js", "api.js", "bridge.js",
    "android_store.js", "runtime.js", "bootstrap.js"
]
PREVIEW_ASSETS = ["index.html", "app.js", "style.css", "favicon.svg", "data/periods.js", "data/calendar_export.js", "data/periods.json", "data/timetable.js", "data/exams.js", "native/parse_html_table.js", "native/parse_exams.js"]


def run(*args):
    subprocess.run([str(arg) for arg in args], check=True)


def write_text(path, text):
    with Path(path).open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)


def json_string(value):
    return json.dumps(value, ensure_ascii=True)


def network_index(t04=False, usb=False):
    if t04:
        return (ROOT / "web/native/t04_login.html").read_text(encoding="utf-8")
    source = (ROOT / "web/index.html").read_text(encoding="utf-8")
    marker = '<script defer src="/app.js"></script>'
    boot_marker = '<main id="boot"'
    scripts = "\n".join('<script defer src="/native/{}"></script>'.format(name) for name in NATIVE_SOURCES)
    scripts += "\n<script defer src=\"/data/periods.js\"></script>"
    login = (ROOT / "web/native/network_login.html").read_text(encoding="utf-8")
    if marker not in source or boot_marker not in source:
        raise SystemExit("web/index.html injection marker is missing")
    source = "\n".join(line for line in source.split("\n") if not any(marker in line for marker in (" data-grade-preview>", " data-profile-preview>", ' data-about-preview="offline"')))
    if usb:
        login = "\n".join(line for line in login.split("\n") if not line.startswith(
            ('<label for="login-username"', '<label for="login-password"')))
        login = login.replace('<p id="login-error"',
            '<input id="login-username" type="hidden" value="fixture-user">'
            '<input id="login-password" type="hidden" value="fixturepass">\n<p id="login-error"', 1)
        source = source.replace('<p id="bar-update">离线样例</p>',
            '<p id="bar-update">USB 虚构课表</p><button id="usb-fixture-sync" class="secondary" type="button">同步测试课表</button>', 1)
    source = source.replace(boot_marker, login + "\n" + boot_marker, 1)
    source = source.replace(marker, scripts + "\n" + marker, 1)
    if usb:
        source = source.replace("<title>课格 · 离线样例</title>", "<title>课格 · USB 同步测试</title>")
    elif t04:
        source = source.replace("<title>课格 · 离线样例</title>", "<title>课格 · T-04 手动验证</title>")
        source = source.replace('<p id="bar-update">离线样例</p>', '<p id="bar-update">手动验证</p>')
    else:
        source = source.replace("<title>课格 · 离线样例</title>", "<title>课格 · 本机网络联调</title>")
        source = source.replace('<p id="bar-update">离线样例</p>', '<p id="bar-update">本机联调</p>')
    return source


def t04_endpoints():
    auth_base = os.environ.get("KEGE_T04_AUTH_BASE", "").rstrip("/")
    eams_base = os.environ.get("KEGE_T04_EAMS_BASE", "").rstrip("/")
    if auth_base != "https://authserver.snut.edu.cn/authserver":
        raise SystemExit("T-04 build requires the exact HTTPS authentication base")
    if eams_base != "https://jwgl.snut.edu.cn/eams":
        raise SystemExit("T-04 build requires the exact HTTPS EAMS base; HTTP is not supported")
    # Build validation is local; it does not establish that the HTTPS endpoint exists.
    return auth_base, eams_base


def build(variant):
    is_t04 = variant == "t04"
    is_usb = variant == "usb"
    endpoints = t04_endpoints() if is_t04 else ("", "")
    sdk = Path(os.environ["ANDROID_HOME"])
    jdk = Path(os.environ["JAVA_HOME"]) / "bin"
    tools = sdk / "build-tools/34.0.0"
    platform = sdk / "platforms/android-34/android.jar"
    suffix = ".exe" if os.name == "nt" else ""
    java, javac, keytool = (jdk / (name + suffix) for name in ("java", "javac", "keytool"))
    aapt, zipalign = (tools / (name + suffix) for name in ("aapt2", "zipalign"))
    d8, signer = tools / "lib/d8.jar", tools / "lib/apksigner.jar"
    required = (java, javac, keytool, aapt, zipalign, platform, d8, signer, *NETWORK_SOURCES)
    if any(not item.is_file() for item in required):
        raise SystemExit("Android network build toolchain is incomplete")

    state = ROOT / ("build/t04-app" if is_t04 else "build/usb-fixture" if is_usb else "build/network-app")
    output = ROOT / ("dist/kege-t04-test.apk" if is_t04 else "dist/kege-usb-fixture.apk" if is_usb else "dist/kege-network.apk")
    app_root = T04_APP if is_t04 else USB_APP if is_usb else MOCK_APP
    build_root = (ROOT / "build").resolve()
    if state.exists() or state.is_symlink():
        if state.resolve().parent != build_root or state.is_symlink():
            raise SystemExit("Refusing to clean an external network build directory")
        shutil.rmtree(state)
    state.mkdir(parents=True)

    ca_cert = server_cert = server_key = None
    if not is_t04:
        cert_dir = state / "certs"
        cert_dir.mkdir()
        ca_cert, server_cert, server_key = create_certificates(
            cert_dir, os.environ.get("OPENSSL", "openssl"), host="127.0.0.1" if is_usb else "10.0.2.2")

    key = ROOT / ("build/t04-debug.jks" if is_t04 else "build/usb-fixture-debug.jks" if is_usb else "build/network-debug.jks")
    alias = "keget04" if is_t04 else "kegeusbfixture" if is_usb else "kegenetwork"
    if not key.exists():
        run(keytool, "-genkeypair", "-keystore", key, "-storepass", "android", "-keypass", "android",
            "-alias", alias, "-dname", "CN=Kege {} Fixture".format(alias), "-keyalg", "RSA",
            "-keysize", "2048", "-validity", "10000", "-storetype", "JKS")

    with tempfile.TemporaryDirectory(dir=str(state)) as temp:
        work = Path(temp)
        assets, generated, classes, dex, resources = (work / name for name in (
            "assets", "gen", "classes", "dex", "res"))
        for directory in (assets, generated, classes, dex, resources):
            directory.mkdir()
        write_text(assets / "index.html", network_index(is_t04, is_usb))
        asset_names = ["index.html", "style.css", "favicon.svg"] if is_t04 else PREVIEW_ASSETS
        for name in asset_names:
            if name != "index.html":
                destination = assets / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(ROOT / "web" / name, destination)
        for name in NATIVE_SOURCES:
            destination = assets / "native" / name
            destination.parent.mkdir(exist_ok=True)
            shutil.copyfile(ROOT / "web/native" / name, destination)

        shutil.copytree((MOCK_APP if is_usb else app_root) / "res", resources, dirs_exist_ok=True)
        if is_usb:
            shutil.copyfile(USB_APP / "network_security_config.xml.template",
                            resources / "xml/network_security_config.xml")
        if is_t04:
            template = app_root / "network_security_config.xml.template"
            policy = template.read_text(encoding="utf-8")
            write_text(resources / "xml/network_security_config.xml", policy)
        else:
            (resources / "raw").mkdir(exist_ok=True)
            shutil.copyfile(ca_cert, resources / "raw/network_ca.pem")

        config_source = generated / "com/kege/snut/T04Config.java"
        config_source.parent.mkdir(parents=True, exist_ok=True)
        write_text(config_source,
            "package com.kege.snut;\npublic final class T04Config {\n" +
            "    public static final String AUTH_BASE = " + json_string(endpoints[0]) + ";\n" +
            "    public static final String EAMS_BASE = " + json_string(endpoints[1]) + ";\n" +
            "    private T04Config() {}\n}\n")

        compiled_res = work / "resources.zip"
        raw, aligned, signed = (work / name for name in ("raw.apk", "aligned.apk", "signed.apk"))
        run(aapt, "compile", "--dir", resources, "-o", compiled_res)
        run(aapt, "link", "--manifest", app_root / "AndroidManifest.xml", "-I", platform,
            "--java", generated, "-A", assets, "-o", raw, compiled_res)
        run(javac, "--release", "8", "-encoding", "UTF-8", "-classpath", platform,
            "-d", classes, *(NETWORK_SOURCES + REMINDER_SOURCES + [config_source]))
        run(java, "-cp", d8, "com.android.tools.r8.D8", "--lib", platform, "--min-api", "29",
            "--output", dex, *sorted(classes.rglob("*.class")))
        with zipfile.ZipFile(raw, "a", compression=zipfile.ZIP_DEFLATED) as bundle:
            bundle.write(dex / "classes.dex", "classes.dex")
        run(zipalign, "-f", "4", raw, aligned)
        run(java, "-jar", signer, "sign", "--ks", key, "--key-pass", "pass:android",
            "--ks-pass", "pass:android", "--ks-key-alias", alias, "--out", signed, aligned)
        run(zipalign, "-c", "4", signed)
        run(java, "-jar", signer, "verify", "--verbose", signed)

        permissions = subprocess.check_output([str(aapt), "dump", "permissions", str(signed)], encoding="utf-8")
        package = "com.kege.snut.t04test" if is_t04 else "com.kege.snut.usbfixture" if is_usb else "com.kege.snut.network"
        expected_permissions = ["package: " + package, "uses-permission: name='android.permission.INTERNET'"]
        if not is_t04 and not is_usb:
            expected_permissions += ["uses-permission: name='android.permission." + name + "'"
                                     for name in REMINDER_PERMISSIONS]
        if sorted(permissions.splitlines()) != sorted(expected_permissions):
            raise RuntimeError("network APK package/permission boundary mismatch")
        with zipfile.ZipFile(signed) as bundle:
            entries = set(bundle.namelist())
            expected_assets = {"assets/" + name for name in asset_names}
            expected_assets |= {"assets/native/" + name for name in NATIVE_SOURCES}
            if {name for name in entries if name.startswith("assets/")} != expected_assets:
                raise RuntimeError("network APK asset boundary mismatch")
            if is_t04 and any(name.startswith("res/raw/") for name in entries):
                raise RuntimeError("T-04 APK must not contain a test CA")
            if not is_t04 and any(host in bundle.read("classes.dex")
                                  for host in (b"authserver.snut.edu.cn", b"jwgl.snut.edu.cn")):
                raise RuntimeError("mock APK must not contain school endpoints")
        output.parent.mkdir(exist_ok=True)
        shutil.copyfile(signed, output)

    print("PASS isolated {} APK build: signed, assets and permission boundary verified".format(
        "T-04 manual validation" if is_t04 else "USB fixture" if is_usb else "network mock"))
    if not is_t04:
        print("TLS fixture certificate:", server_cert)
        print("TLS fixture private key:", server_key)
        print("Temporary CA pinned only in network APK:", ca_cert)
    else:
        print("Manual test package only; this build command made no network requests.")
    print(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--variant", choices=("mock", "t04", "usb"), default="mock")
    build(parser.parse_args().variant)
