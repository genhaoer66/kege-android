"""Build isolated local-mock, T-04, USB fixture, direct and VPS snapshot Android APK variants."""
import argparse
import json
import os
import re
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
DIRECT_APP = ROOT / "android/direct_app"
DIRECT_NATIVE = ["crypto.js", "parse_timetable.js", "session.js", "bridge.js", "direct_session.js", "direct_app.js", "direct_api.js",
                 "parse_html_table.js", "parse_exams.js", "parse_grades.js", "parse_profile.js", "api.js"]
VPS_APP = ROOT / "android/vps_app"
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


def network_index(t04=False, usb=False, vps=False):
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
    if vps:
        login = (ROOT / "web/native/vps_login.html").read_text(encoding="utf-8")
        source = source.replace("虚构样例，非真实考试安排。时间为北京时间。", "当前学期 · 来自 VPS 快照。时间为北京时间。", 1)
        source = source.replace('<div><label for="exam-term">', '<div hidden><label for="exam-term">', 1)
        source = source.replace('id="exam-filters" class="exam-filters"', 'id="exam-filters" class="exam-filters exam-filters-current"', 1)
        source = source.replace('将清除本机保存的 VPS 令牌与课表缓存。', '将清除本机保存的 VPS 令牌、课表与考试缓存。')
        source = source.replace('<p id="settings-error"',
            '<form id="vps-settings-form"><label for="vps-settings-password">VPS 访问口令</label>'
            '<input id="vps-settings-password" type="password" autocomplete="off" placeholder="公开模式可留空">'
            '<button type="submit" class="settings-secondary">更新访问口令</button>'
            '<p class="settings-hint">仅访问你自管的 VPS；令牌失效时在这里重新输入口令。</p>'
            '<p role="status"></p></form><p id="settings-error"', 1)
        source = source.replace("将清除本机保存的账号、Cookie 与课表缓存，并取消课前提醒。",
                                "将清除本机保存的 VPS 令牌、课表与考试缓存。")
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
    elif vps:
        source = source.replace("离线样例", "VPS 快照", 2)
        source = source.replace('<p id="bar-update">VPS 快照</p>',
            '<p id="bar-update">VPS 快照</p><button id="vps-sync" class="secondary" type="button">同步课表</button>', 1)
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


def vps_host():
    host = os.environ.get("KEGE_VPS_HOST", "").strip()
    if not host:
        path = Path.home() / ".kege-secrets" / "vps.env"
        try:
            if path.is_symlink():
                raise SystemExit("VPS configuration must not be a symbolic link")
            for line in path.read_text(encoding="utf-8-sig").splitlines():
                key, _, value = line.partition("=")
                if key.strip() == "VPS_HOST":
                    host = value.strip()
                    break
        except FileNotFoundError:
            pass
        except (OSError, UnicodeError):
            raise SystemExit("Unable to read local VPS configuration") from None
    label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    host = host.lower()
    if len(host) > 253 or not re.fullmatch(rf"(?:{label}\.)+[a-z]{{2,63}}", host):
        raise SystemExit("VPS build requires a DNS hostname via KEGE_VPS_HOST or VPS_HOST in vps.env")
    return host


def update_manifest_url():
    raw = os.environ.get("KEGE_UPDATE_URL", "").strip()
    if not raw:
        path = Path.home() / ".kege-secrets" / "update.env"
        try:
            if path.is_symlink():
                raise SystemExit("Update configuration must not be a symbolic link")
            for line in path.read_text(encoding="utf-8-sig").splitlines():
                key, _, value = line.partition("=")
                if key.strip() == "UPDATE_URL":
                    raw = value.strip()
                    break
        except FileNotFoundError:
            pass
        except (OSError, UnicodeError):
            raise SystemExit("Unable to read local update configuration") from None
    if not raw:
        return ""
    parsed = urlsplit(raw)
    label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    host = (parsed.hostname or "").lower()
    if (parsed.scheme.lower() != "https" or parsed.username or parsed.password
            or parsed.query or parsed.fragment or not parsed.path.endswith(".json")
            or parsed.port not in (None, 443) or len(host) > 253
            or not re.fullmatch(rf"(?:{label}\.)+[a-z]{{2,63}}", host)):
        raise SystemExit("KEGE_UPDATE_URL / UPDATE_URL must be an HTTPS .json URL on a valid DNS host")
    return raw


def build(variant, version_code=None, version_name=None, output_override=None):
    is_t04 = variant == "t04"
    is_usb = variant == "usb"
    is_vps = variant == "vps"
    is_direct = variant == "direct"
    system_ca_only = is_t04 or is_vps or is_direct
    sources = (sorted((DIRECT_APP / "src").rglob("*.java")) +
               sorted((ROOT / "android/update/src").rglob("*.java")) +
               [ROOT / "android/network/src/com/kege/snut" / name for name in ("CredentialStore.java", "SnapshotStore.java")]
               + sorted((ROOT / "android/src").glob("com/kege/snut/CalendarShare*.java"))
               if is_direct else NETWORK_SOURCES + REMINDER_SOURCES)
    native_assets = DIRECT_NATIVE if is_direct else NATIVE_SOURCES
    host = vps_host() if is_vps else ""
    update_url = update_manifest_url() if is_direct else ""
    endpoints = t04_endpoints() if is_t04 else ("", "")
    sdk = Path(os.environ["ANDROID_HOME"])
    jdk = Path(os.environ["JAVA_HOME"]) / "bin"
    tools = sdk / "build-tools/34.0.0"
    platform = sdk / "platforms/android-34/android.jar"
    suffix = ".exe" if os.name == "nt" else ""
    java, javac, keytool = (jdk / (name + suffix) for name in ("java", "javac", "keytool"))
    aapt, zipalign = (tools / (name + suffix) for name in ("aapt2", "zipalign"))
    d8, signer = tools / "lib/d8.jar", tools / "lib/apksigner.jar"
    required = (java, javac, keytool, aapt, zipalign, platform, d8, signer, *sources)
    if any(not item.is_file() for item in required):
        raise SystemExit("Android network build toolchain is incomplete")

    state = ROOT / ("build/direct-app" if is_direct else "build/vps-app" if is_vps else "build/t04-app" if is_t04 else "build/usb-fixture" if is_usb else "build/network-app")
    default_output = ROOT / ("dist/kege.apk" if is_direct else "dist/kege-vps.apk" if is_vps else "dist/kege-t04-test.apk" if is_t04 else "dist/kege-usb-fixture.apk" if is_usb else "dist/kege-network.apk")
    output = Path(output_override) if output_override else default_output
    app_root = DIRECT_APP if is_direct else VPS_APP if is_vps else T04_APP if is_t04 else USB_APP if is_usb else MOCK_APP
    build_root = (ROOT / "build").resolve()
    if state.exists() or state.is_symlink():
        if state.resolve().parent != build_root or state.is_symlink():
            raise SystemExit("Refusing to clean an external network build directory")
        shutil.rmtree(state)
    state.mkdir(parents=True)

    ca_cert = server_cert = server_key = None
    if not system_ca_only:
        cert_dir = state / "certs"
        cert_dir.mkdir()
        ca_cert, server_cert, server_key = create_certificates(
            cert_dir, os.environ.get("OPENSSL", "openssl"), host="127.0.0.1" if is_usb else "10.0.2.2")

    key = ROOT / ("build/direct-debug.jks" if is_direct else "build/vps-debug.jks" if is_vps else "build/t04-debug.jks" if is_t04 else "build/usb-fixture-debug.jks" if is_usb else "build/network-debug.jks")
    alias = "kegedirect" if is_direct else "kegevps" if is_vps else "keget04" if is_t04 else "kegeusbfixture" if is_usb else "kegenetwork"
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
        if is_direct:
            write_text(assets / "index.html", (ROOT / "web/native/direct_login.html").read_text(encoding="utf-8-sig"))
            shutil.copyfile(ROOT / "web/native/direct.css", assets / "direct.css")
        else:
            write_text(assets / "index.html", network_index(is_t04, is_usb, is_vps))
        asset_names = ["index.html", "style.css", "direct.css", "app.js", "data/exams.js", "data/grades.js", "data/timetable.js", "data/periods.js", "data/calendar_export.js"] if is_direct else ["index.html", "style.css", "favicon.svg"] if is_t04 else PREVIEW_ASSETS
        for name in asset_names:
            if name not in ("index.html", "direct.css"):
                destination = assets / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                if is_direct and name == "data/periods.js":
                    # 直连 CSP 禁止 fetch；把同一份本机作息表作为脚本数据打包。
                    periods = json.loads((ROOT / "web/data/periods.json").read_text(encoding="utf-8-sig"))
                    script = (ROOT / "web/data/periods.js").read_text(encoding="utf-8-sig")
                    write_text(destination, "globalThis.KegeBundledPeriods = " + json.dumps(periods) + ";\n" + script)
                else:
                    shutil.copyfile(ROOT / "web" / name, destination)
        for name in native_assets:
            destination = assets / "native" / name
            destination.parent.mkdir(exist_ok=True)
            shutil.copyfile(ROOT / "web/native" / name, destination)

        shutil.copytree((MOCK_APP if is_usb or is_vps else app_root) / "res", resources, dirs_exist_ok=True)
        if is_usb:
            shutil.copyfile(USB_APP / "network_security_config.xml.template",
                            resources / "xml/network_security_config.xml")
        if system_ca_only and not is_direct:
            template = app_root / "network_security_config.xml.template"
            policy = template.read_text(encoding="utf-8")
            write_text(resources / "xml/network_security_config.xml", policy)
        elif not system_ca_only:
            (resources / "raw").mkdir(exist_ok=True)
            shutil.copyfile(ca_cert, resources / "raw/network_ca.pem")

        config_source = generated / "com/kege/snut/T04Config.java"
        config_source.parent.mkdir(parents=True, exist_ok=True)
        write_text(config_source,
            "package com.kege.snut;\npublic final class T04Config {\n" +
            "    public static final String AUTH_BASE = " + json_string(endpoints[0]) + ";\n" +
            "    public static final String EAMS_BASE = " + json_string(endpoints[1]) + ";\n" +
            "    private T04Config() {}\n}\n")

        vps_config = config_source.with_name("VpsConfig.java")
        write_text(vps_config, "package com.kege.snut;\nfinal class VpsConfig {\n" +
            "    static final String HOST = " + json_string(host) + ";\n" +
            "    private VpsConfig() {}\n}\n")

        update_config = config_source.with_name("UpdateConfig.java")
        write_text(update_config, "package com.kege.snut;\nfinal class UpdateConfig {\n" +
            "    static final String MANIFEST_URL = " + json_string(update_url) + ";\n" +
            "    private UpdateConfig() {}\n}\n")

        manifest_file = app_root / "AndroidManifest.xml"
        if is_direct and (version_code is not None or version_name is not None):
            manifest_text = manifest_file.read_text(encoding="utf-8")
            if version_code is not None:
                manifest_text = re.sub(r'android:versionCode="\d+"', f'android:versionCode="{version_code}"', manifest_text, count=1)
            if version_name is not None:
                manifest_text = re.sub(r'android:versionName="[^"]+"', f'android:versionName="{version_name}"', manifest_text, count=1)
            manifest_file = work / "AndroidManifest.xml"
            write_text(manifest_file, manifest_text)

        compiled_res = work / "resources.zip"
        raw, aligned, signed = (work / name for name in ("raw.apk", "aligned.apk", "signed.apk"))
        run(aapt, "compile", "--dir", resources, "-o", compiled_res)
        run(aapt, "link", "--manifest", manifest_file, "-I", platform,
            "--java", generated, "-A", assets, "-o", raw, compiled_res)
        run(javac, "--release", "8", "-encoding", "UTF-8", "-classpath", platform,
            "-d", classes, *(sources + [update_config] if is_direct else sources + [config_source, vps_config]))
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
        package = "com.kege" if is_direct else "com.kege.snut.vps" if is_vps else "com.kege.snut.t04test" if is_t04 else "com.kege.snut.usbfixture" if is_usb else "com.kege.snut.network"
        expected_permissions = ["package: " + package, "uses-permission: name='android.permission.INTERNET'"]
        if is_direct:
            expected_permissions.append("uses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'")
        if not system_ca_only and not is_usb:
            expected_permissions += ["uses-permission: name='android.permission." + name + "'"
                                     for name in REMINDER_PERMISSIONS]
        if sorted(permissions.splitlines()) != sorted(expected_permissions):
            raise RuntimeError("network APK package/permission boundary mismatch")
        with zipfile.ZipFile(signed) as bundle:
            entries = set(bundle.namelist())
            expected_assets = {"assets/" + name for name in asset_names}
            expected_assets |= {"assets/native/" + name for name in native_assets}
            if {name for name in entries if name.startswith("assets/")} != expected_assets:
                raise RuntimeError("network APK asset boundary mismatch")
            if system_ca_only and any(name.startswith("res/raw/") for name in entries):
                raise RuntimeError("System-CA-only APK must not contain a test CA")
            if not is_t04 and not is_direct and any(host in bundle.read("classes.dex")
                                  for host in (b"authserver.snut.edu.cn", b"jwgl.snut.edu.cn")):
                raise RuntimeError("mock APK must not contain school endpoints")
        output.parent.mkdir(exist_ok=True)
        shutil.copyfile(signed, output)

    print("PASS isolated {} APK build: signed, assets and permission boundary verified".format(
        "school direct timetable, exams and grades" if is_direct else "VPS snapshot" if is_vps else "T-04 manual validation" if is_t04 else "USB fixture" if is_usb else "network mock"))
    if not system_ca_only:
        print("TLS fixture certificate:", server_cert)
        print("TLS fixture private key:", server_key)
        print("Temporary CA pinned only in network APK:", ca_cert)
    else:
        print(("Manual test package only; this" if is_t04 else "This") + " build command made no network requests.")
    print(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--variant", choices=("mock", "t04", "usb", "vps", "direct"), default="mock")
    parser.add_argument("--version-code", type=int)
    parser.add_argument("--version-name")
    parser.add_argument("--output")
    parsed = parser.parse_args()
    build(parsed.variant, parsed.version_code, parsed.version_name, parsed.output)
