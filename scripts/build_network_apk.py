"""Build isolated local-mock and user-operated T-04 Android APK variants."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile
from urllib.parse import urlsplit

from probe_certificates import create_certificates

ROOT = Path(__file__).resolve().parents[1]
MOCK_APP = ROOT / "android/network_app"
T04_APP = ROOT / "android/t04_app"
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


def network_index(t04=False):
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
    source = source.replace(boot_marker, login + "\n" + boot_marker, 1)
    source = source.replace(marker, scripts + "\n" + marker, 1)
    if t04:
        source = source.replace("<title>课格 · 离线样例</title>", "<title>课格 · T-04 手动验证</title>")
        source = source.replace('<p id="bar-update">离线样例</p>', '<p id="bar-update">手动验证</p>')
    else:
        source = source.replace("<title>课格 · 离线样例</title>", "<title>课格 · 本机网络联调</title>")
        source = source.replace('<p id="bar-update">离线样例</p>', '<p id="bar-update">本机联调</p>')
    return source


def t04_endpoints():
    auth_base = os.environ.get("KEGE_T04_AUTH_BASE", "").rstrip("/")
    eams_base = os.environ.get("KEGE_T04_EAMS_BASE", "").rstrip("/")
    auth = urlsplit(auth_base)
    eams = urlsplit(eams_base)
    if (auth.scheme != "https" or auth.hostname != "authserver.snut.edu.cn" or
            auth.path != "/authserver" or auth.username or auth.password or auth.query or auth.fragment):
        raise SystemExit("T-04 build requires KEGE_T04_AUTH_BASE=https://authserver.snut.edu.cn/authserver")
    if (eams.scheme != "http" or eams.hostname != "jwgl.snut.edu.cn" or
            eams.path != "/eams" or eams.username or eams.password or eams.query or eams.fragment):
        raise SystemExit("T-04 build requires KEGE_T04_EAMS_BASE=http://jwgl.snut.edu.cn/eams")
    return auth_base, eams_base, eams.hostname


def build(variant):
    is_t04 = variant == "t04"
    endpoints = t04_endpoints() if is_t04 else ("", "", "jwgl.snut.edu.cn")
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

    state = ROOT / ("build/t04-app" if is_t04 else "build/network-app")
    output = ROOT / ("dist/kege-t04-test.apk" if is_t04 else "dist/kege-network.apk")
    app_root = T04_APP if is_t04 else MOCK_APP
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
            cert_dir, os.environ.get("OPENSSL", "openssl"))

    key = ROOT / ("build/t04-debug.jks" if is_t04 else "build/network-debug.jks")
    alias = "keget04" if is_t04 else "kegenetwork"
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
        write_text(assets / "index.html", network_index(is_t04))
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

        shutil.copytree(app_root / "res", resources, dirs_exist_ok=True)
        if is_t04:
            template = app_root / "network_security_config.xml.template"
            policy = template.read_text(encoding="utf-8").replace("{{EAMS_HOST}}", endpoints[2])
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
        package = "com.kege.snut.t04test" if is_t04 else "com.kege.snut.network"
        expected_permissions = ["package: " + package, "uses-permission: name='android.permission.INTERNET'"]
        if not is_t04:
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
        "T-04 manual validation" if is_t04 else "network mock"))
    if not is_t04:
        print("TLS fixture certificate:", server_cert)
        print("TLS fixture private key:", server_key)
        print("Temporary CA pinned only in network APK:", ca_cert)
    else:
        print("Manual test package only; this build command made no network requests.")
    print(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--variant", choices=("mock", "t04"), default="mock")
    build(parser.parse_args().variant)
