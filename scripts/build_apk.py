"""Build and verify the offline Android preview with the pinned Android SDK tools."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
ANDROID = ROOT / "android"
PREVIEW_ASSETS = {
    "index.html": ROOT / "web/index.html",
    "app.js": ROOT / "web/app.js",
    "style.css": ROOT / "web/style.css",
    "favicon.svg": ROOT / "web/favicon.svg",
    "timetable.json": ROOT / "contract/golden/preview.json",
    "data/periods.json": ROOT / "web/data/periods.json",
    "data/periods.js": ROOT / "web/data/periods.js",
    "data/calendar_export.js": ROOT / "web/data/calendar_export.js",
    "data/timetable.js": ROOT / "web/data/timetable.js",
    "native/parse_html_table.js": ROOT / "web/native/parse_html_table.js",
    "native/parse_exams.js": ROOT / "web/native/parse_exams.js",
    "data/exams.js": ROOT / "web/data/exams.js",
    "data/exams_preview.json": ROOT / "contract/fixtures/exams_preview.json",
    "native/parse_grades.js": ROOT / "web/native/parse_grades.js",
    "data/grades.js": ROOT / "web/data/grades.js",
    "native/about_config.js": ROOT / "web/native/about_config.js",
    "data/about_preview.js": ROOT / "web/data/about_preview.js",
    "data/grades_preview.txt": ROOT / "contract/fixtures/grades_synthetic.html",
}


def run(*args):
    subprocess.run([str(arg) for arg in args], check=True)


def verify_preview_boundary(aapt, apk, reminder_demo=False):
    """严格核对白名单：普通预览不带权限，提醒专用包无网络权限。"""
    declared = subprocess.check_output([str(aapt), "dump", "permissions", str(apk)], encoding="utf-8")
    expected = ["package: com.kege.snut.reminderdemo" if reminder_demo else "package: com.kege.snut"]
    if reminder_demo:
        expected += ["uses-permission: name='android.permission." + name + "'" for name in
                     ("POST_NOTIFICATIONS", "SCHEDULE_EXACT_ALARM")]
    if sorted(declared.splitlines()) != sorted(expected):
        raise RuntimeError("Preview package or declared permissions do not match the offline build")
    with zipfile.ZipFile(apk) as bundle:
        entries = bundle.namelist()
        assets = [name for name in entries if name.startswith("assets/")]
        if sorted(assets) != sorted("assets/" + name for name in PREVIEW_ASSETS):
            raise RuntimeError("Preview assets do not match the allowlist")
        if any(name.startswith("res/xml/") for name in entries):
            raise RuntimeError("Unexpected XML resources in the preview package")
        for name, source in PREVIEW_ASSETS.items():
            if bundle.read("assets/" + name) != source.read_bytes():
                raise RuntimeError("Preview asset differs from its source: " + name)
    print("PASS offline APK boundary: expected package, exact declared permissions and preview assets")


def build(clean, reminder_demo=False, unsigned_preview=False):
    if unsigned_preview and reminder_demo:
        raise ValueError("Unsigned staging is only supported for the offline preview")
    sdk = Path(os.environ["ANDROID_HOME"])
    jdk = Path(os.environ["JAVA_HOME"]) / "bin"
    tools = sdk / "build-tools" / "34.0.0"
    platform = sdk / "platforms" / "android-34" / "android.jar"
    suffix = ".exe" if os.name == "nt" else ""
    java, javac, keytool = (jdk / (name + suffix) for name in ("java", "javac", "keytool"))
    aapt, zipalign = (tools / (name + suffix) for name in ("aapt2", "zipalign"))
    d8 = tools / "lib" / "d8.jar"
    signer = tools / "lib" / "apksigner.jar"
    required = (java, javac, aapt, zipalign, platform, d8)
    if not unsigned_preview:
        required += (keytool, signer)
    for item in required:
        if not item.is_file():
            raise SystemExit("Required tool or platform missing: {}".format(item))
    output = ROOT / "dist"
    state = ROOT / "build"
    workdir = state / "android"
    if state.is_symlink() or workdir.is_symlink():
        raise SystemExit("Refusing a redirected build directory")
    state.mkdir(exist_ok=True)
    if clean and workdir.exists():
        if workdir.resolve().parent != state.resolve():
            raise SystemExit("Refusing to clean an external directory")
        shutil.rmtree(workdir)
    workdir.mkdir(exist_ok=True)
    output.mkdir(exist_ok=True)
    key = state / "preview-debug.jks"
    if not unsigned_preview and not key.exists():
        run(keytool, "-genkeypair", "-keystore", key, "-storepass", "android",
            "-keypass", "android", "-alias", "kegepreview", "-dname", "CN=Kege Preview Debug",
            "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000", "-storetype", "JKS")

    with tempfile.TemporaryDirectory(dir=str(workdir)) as tmp:
        work = Path(tmp)
        assets, generated, classes, dex = (work / part for part in ("assets", "gen", "classes", "dex"))
        for directory in (assets, generated, classes, dex):
            directory.mkdir()
        for name, source in PREVIEW_ASSETS.items():
            destination = assets / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, destination)
        resources, raw, aligned, signed = (work / part for part in ("res.zip", "raw.apk", "aligned.apk", "signed.apk"))
        run(aapt, "compile", "--dir", ANDROID / "res", "-o", resources)
        manifest = ANDROID / ("reminder_demo/AndroidManifest.xml" if reminder_demo else "AndroidManifest.xml")
        run(aapt, "link", "--manifest", manifest, "-I", platform,
            "--java", generated, "-A", assets, "-o", raw, resources)
        sources = sorted(ANDROID.glob("src/**/*.java")) + sorted(generated.rglob("*.java"))
        if reminder_demo:
            sources += sorted((ANDROID / "reminder/src").rglob("*.java"))
            sources += sorted((ANDROID / "reminder_demo/src").rglob("*.java"))
            sources.append(ANDROID / "network/src/com/kege/snut/SnapshotStore.java")
        run(javac, "--release", "8", "-encoding", "UTF-8", "-classpath", platform, "-d", classes, *sources)
        run(java, "-cp", d8, "com.android.tools.r8.D8", "--lib", platform, "--min-api", "29",
            "--output", dex, *sorted(classes.rglob("*.class")))
        with zipfile.ZipFile(raw, "a", compression=zipfile.ZIP_DEFLATED) as bundle:
            bundle.write(dex / "classes.dex", "classes.dex")
        run(zipalign, "-f", "4", raw, aligned)
        if unsigned_preview:
            run(zipalign, "-c", "4", aligned)
            verify_preview_boundary(aapt, aligned)
            final = output / "kege-preview-unsigned.apk"
            os.replace(str(aligned), str(final))
            print("Unsigned staging artifact (not installable):", final)
            return
        run(java, "-jar", signer, "sign", "--ks", key, "--ks-key-alias", "kegepreview",
            "--ks-pass", "pass:android", "--key-pass", "pass:android", "--out", signed, aligned)
        run(zipalign, "-c", "4", signed)
        run(java, "-jar", signer, "verify", "--verbose", signed)
        verify_preview_boundary(aapt, signed, reminder_demo)
        final = output / ("kege-reminder-demo.apk" if reminder_demo else "kege-preview.apk")
        os.replace(str(signed), str(final))
        print(final)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--clean", action="store_true", help="remove cached Android build files; keep the local debug key")
    variant = parser.add_mutually_exclusive_group()
    variant.add_argument("--reminder-demo", action="store_true", help="build the isolated, network-free reminder fixture APK")
    variant.add_argument("--unsigned-preview", action="store_true", help="stage the offline preview without any signing key")
    args = parser.parse_args()
    build(args.clean, args.reminder_demo, args.unsigned_preview)
