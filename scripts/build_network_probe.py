"""Build the isolated Android TLS/HTTP probe; never used by the offline preview."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import zipfile

from probe_certificates import create_certificates

ROOT = Path(__file__).resolve().parents[1]
ANDROID = ROOT / "android/network_probe"
NETWORK_SOURCES = sorted((ROOT / "android/network/src").rglob("*.java"))


def run(*args):
    subprocess.run([str(arg) for arg in args], check=True)


def build(openssl):
    sdk = Path(os.environ["ANDROID_HOME"])
    jdk = Path(os.environ["JAVA_HOME"]) / "bin"
    tools = sdk / "build-tools" / "34.0.0"
    platform = sdk / "platforms/android-34/android.jar"
    suffix = ".exe" if os.name == "nt" else ""
    java, javac, keytool = (jdk / (name + suffix) for name in ("java", "javac", "keytool"))
    aapt, zipalign = (tools / (name + suffix) for name in ("aapt2", "zipalign"))
    d8, signer = tools / "lib/d8.jar", tools / "lib/apksigner.jar"
    required = (java, javac, keytool, aapt, zipalign, platform, d8, signer, *NETWORK_SOURCES)
    if any(not item.is_file() for item in required):
        raise SystemExit("Android probe toolchain is incomplete")
    state = ROOT / "build/network-probe"
    output = ROOT / "dist/kege-network-probe.apk"
    if state.is_symlink():
        raise SystemExit("Refusing a redirected probe build directory")
    if state.exists():
        if state.resolve().parent != (ROOT / "build").resolve():
            raise SystemExit("Refusing to clean an external probe build directory")
        shutil.rmtree(state)
    state.mkdir(parents=True)
    key = ROOT / "build/preview-debug.jks"
    if not key.exists():
        run(keytool, "-genkeypair", "-keystore", key, "-storepass", "android", "-keypass", "android",
            "-alias", "kegepreview", "-dname", "CN=Kege Probe Debug", "-keyalg", "RSA",
            "-keysize", "2048", "-validity", "10000", "-storetype", "JKS")

    cert_dir = state / "certs"
    cert_dir.mkdir()
    ca_cert, server_cert, server_key = create_certificates(cert_dir, openssl)
    with tempfile.TemporaryDirectory(dir=str(state)) as temp:
        work = Path(temp)
        assets, generated, classes, dex = (work / name for name in ("assets", "gen", "classes", "dex"))
        resources_dir = work / "res"
        for directory in (assets, generated, classes, dex, resources_dir):
            directory.mkdir()
        shutil.copyfile(ANDROID / "assets/probe.html", assets / "probe.html")
        shutil.copytree(ANDROID / "res", resources_dir, dirs_exist_ok=True)
        (resources_dir / "raw").mkdir(exist_ok=True)
        shutil.copyfile(ca_cert, resources_dir / "raw/probe_ca.pem")
        resources = work / "resources.zip"
        raw, aligned, signed = (work / name for name in ("raw.apk", "aligned.apk", "signed.apk"))
        run(aapt, "compile", "--dir", resources_dir, "-o", resources)
        run(aapt, "link", "--manifest", ANDROID / "AndroidManifest.xml", "-I", platform,
            "-R", resources, "--java", generated, "-A", assets, "-o", raw)
        sources = NETWORK_SOURCES + [ANDROID / "src/com/kege/snut/probe/ProbeActivity.java"]
        run(javac, "--release", "8", "-encoding", "UTF-8", "-classpath", platform,
            "-d", classes, *sources)
        run(java, "-cp", d8, "com.android.tools.r8.D8", "--lib", platform, "--min-api", "29",
            "--output", dex, *sorted(classes.rglob("*.class")))
        with zipfile.ZipFile(raw, "a", compression=zipfile.ZIP_DEFLATED) as bundle:
            bundle.write(dex / "classes.dex", "classes.dex")
        run(zipalign, "-f", "4", raw, aligned)
        run(java, "-jar", signer, "sign", "--ks", key, "--key-pass", "pass:android",
            "--ks-pass", "pass:android", "--ks-key-alias", "kegepreview", "--out", signed, aligned)
        run(java, "-jar", signer, "verify", "--verbose", signed)
        output.parent.mkdir(exist_ok=True)
        shutil.copyfile(signed, output)
    print("TLS fixture certificate:", server_cert)
    print("TLS fixture private key:", server_key)
    print("Temporary CA pinned only in probe APK:", ca_cert)
    print(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--openssl", default=os.environ.get("OPENSSL", "openssl"))
    build(parser.parse_args().openssl)