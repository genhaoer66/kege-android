import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
UPDATE = ROOT / "android/update/src/com/kege/snut"


def tool(name):
    home = os.environ.get("JAVA_HOME")
    suffix = ".exe" if os.name == "nt" else ""
    local = pathlib.Path(home) / "bin" / (name + suffix) if home else None
    return str(local) if local and local.is_file() else shutil.which(name)


class UpdatePolicyTests(unittest.TestCase):
    def test_java_policy_rejects_untrusted_urls_and_invalid_artifacts(self):
        java, javac = tool("java"), tool("javac")
        if not java or not javac:
            self.skipTest("JDK is not available; set JAVA_HOME to run update policy tests")
        with tempfile.TemporaryDirectory() as build:
            subprocess.run([javac, "--release", "8", "-encoding", "UTF-8", "-d", build,
                            str(UPDATE / "UpdatePolicy.java"),
                            str(UPDATE / "UpdateManifest.java"),
                            str(UPDATE / "UpdateManifestJson.java"),
                            str(UPDATE / "UpdateApkIdentity.java"),
                            str(UPDATE / "UpdateApkStaging.java"),
                            str(ROOT / "tests/java/com/kege/snut/UpdatePolicyTest.java")], check=True)
            cache = pathlib.Path(build) / "cache"
            cache.mkdir()
            subprocess.run([java, "-cp", build, "com.kege.snut.UpdatePolicyTest", str(cache)], check=True)

    def test_android_apk_inspector_compiles_against_sdk_34(self):
        sdk = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
        android = pathlib.Path(sdk) / "platforms/android-34/android.jar" if sdk else None
        javac = tool("javac")
        if not javac or not android or not android.is_file():
            self.skipTest("JDK and Android SDK Platform 34 required to compile the APK inspector")
        with tempfile.TemporaryDirectory() as build:
            subprocess.run([javac, "--release", "8", "-encoding", "UTF-8", "-d", build,
                            "-classpath", str(android),
                            *(str(source) for source in sorted(UPDATE.glob("*.java")))], check=True)
