import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]


class UpdatePolicyTests(unittest.TestCase):
    def test_java_policy_rejects_untrusted_urls_and_invalid_artifacts(self):
        def tool(name):
            home = os.environ.get("JAVA_HOME")
            suffix = ".exe" if os.name == "nt" else ""
            local = pathlib.Path(home) / "bin" / (name + suffix) if home else None
            return str(local) if local and local.is_file() else shutil.which(name)

        java, javac = tool("java"), tool("javac")
        if not java or not javac:
            self.skipTest("JDK is not available; set JAVA_HOME to run update policy tests")
        with tempfile.TemporaryDirectory() as build:
            subprocess.run([javac, "--release", "8", "-encoding", "UTF-8", "-d", build,
                            str(ROOT / "android/update/src/com/kege/snut/UpdatePolicy.java"),
                            str(ROOT / "android/update/src/com/kege/snut/UpdateManifest.java"),
                            str(ROOT / "android/update/src/com/kege/snut/UpdateManifestJson.java"),
                            str(ROOT / "tests/java/com/kege/snut/UpdatePolicyTest.java")], check=True)
            subprocess.run([java, "-cp", build, "com.kege.snut.UpdatePolicyTest"], check=True)
