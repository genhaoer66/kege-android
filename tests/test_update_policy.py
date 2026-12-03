import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest
import xml.etree.ElementTree as ET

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
                            str(UPDATE / "UpdateApkReadGate.java"),
                            str(ROOT / "tests/java/com/kege/snut/UpdatePolicyTest.java")], check=True)
            cache = pathlib.Path(build) / "cache"
            cache.mkdir()
            subprocess.run([java, "-cp", build, "com.kege.snut.UpdatePolicyTest", str(cache)], check=True)

    def test_preview_manifests_do_not_register_the_updater_or_grant_install_permission(self):
        key = "{http://schemas.android.com/apk/res/android}name"
        for path in (ROOT / "android").rglob("AndroidManifest.xml"):
            if path.parent.name in ("update_demo", "direct_app"):
                continue
            with self.subTest(manifest=path.relative_to(ROOT)):
                manifest = ET.parse(path).getroot()
                self.assertFalse(any(el.get(key, "").endswith("ApkProvider")
                                     for el in manifest.findall("./application/provider")))
                self.assertFalse(any(el.get(key) == "android.permission.REQUEST_INSTALL_PACKAGES"
                                     for el in manifest.findall("./uses-permission")))

    def test_direct_manifest_registers_non_exported_apk_provider(self):
        key = "{http://schemas.android.com/apk/res/android}"
        manifest = ET.parse(ROOT / "android/direct_app/AndroidManifest.xml").getroot()
        self.assertEqual(manifest.attrib["package"], "com.kege")
        providers = {el.attrib[key + "name"]: el.attrib for el in manifest.findall("./application/provider")}
        self.assertIn("com.kege.snut.ApkProvider", providers)
        self.assertEqual(providers["com.kege.snut.ApkProvider"][key + "authorities"], "com.kege.apk-update")
        self.assertEqual(providers["com.kege.snut.ApkProvider"][key + "exported"], "false")
        self.assertEqual(providers["com.kege.snut.ApkProvider"][key + "grantUriPermissions"], "true")

    def test_update_demo_is_separate_and_offline(self):
        key = "{http://schemas.android.com/apk/res/android}"
        manifest = ET.parse(ROOT / "android/update_demo/AndroidManifest.xml").getroot()
        self.assertEqual(manifest.attrib["package"], "com.kege.snut.updatedemo")
        self.assertEqual({el.attrib[key + "name"] for el in manifest.findall("uses-permission")},
                         {"android.permission.REQUEST_INSTALL_PACKAGES"})
        provider, = manifest.findall("./application/provider")
        self.assertEqual(provider.attrib[key + "authorities"], "com.kege.snut.updatedemo.apk-update")
        self.assertEqual(provider.attrib[key + "exported"], "false")
        self.assertEqual(provider.attrib[key + "grantUriPermissions"], "true")

    def test_android_update_components_compile_against_sdk_34(self):
        sdk = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
        android = pathlib.Path(sdk) / "platforms/android-34/android.jar" if sdk else None
        javac = tool("javac")
        if not javac or not android or not android.is_file():
            self.skipTest("JDK and Android SDK Platform 34 required to compile the APK inspector")
        with tempfile.TemporaryDirectory() as build:
            subprocess.run([javac, "--release", "8", "-encoding", "UTF-8", "-d", build,
                            "-classpath", str(android),
                            *(str(source) for source in sorted(UPDATE.glob("*.java"))),
                            *(str(source) for source in sorted((ROOT / "android/update_demo/src").rglob("*.java")))], check=True)

    def test_web_bundle_policy_and_builder_match_allowed_assets(self):
        java, javac = tool("java"), tool("javac")
        if not java or not javac:
            self.skipTest("JDK is not available; set JAVA_HOME to run bundle policy tests")
        with tempfile.TemporaryDirectory() as build:
            subprocess.run([javac, "--release", "8", "-encoding", "UTF-8", "-d", build,
                            str(ROOT / "android/direct_app/src/com/kege/snut/WebBundlePolicy.java"),
                            str(ROOT / "tests/java/com/kege/snut/WebBundlePolicyTest.java")], check=True)
            subprocess.run([java, "-cp", build, "com.kege.snut.WebBundlePolicyTest"], check=True)
            import json, sys
            sys.path.insert(0, str(ROOT / "scripts"))
            from build_web_bundle import build_bundle
            manifest_path, _ = build_bundle(pathlib.Path(build) / "web_out", 2, 5, "https://060131.xyz/static/updates", "test notes")
            data = json.loads(manifest_path.read_text(encoding="utf-8"))
            self.assertEqual((data["rev"], data["minAppCode"], len(data["files"])), (2, 5, 21))

    def test_notice_policy_validates_and_fails_closed(self):
        java, javac = tool("java"), tool("javac")
        if not java or not javac:
            self.skipTest("JDK is not available; set JAVA_HOME to run notice policy tests")
        with tempfile.TemporaryDirectory() as build:
            subprocess.run([javac, "--release", "8", "-encoding", "UTF-8", "-d", build,
                            str(ROOT / "android/direct_app/src/com/kege/snut/NoticePolicy.java"),
                            str(ROOT / "tests/java/com/kege/snut/NoticePolicyTest.java")], check=True)
            subprocess.run([java, "-cp", build, "com.kege.snut.NoticePolicyTest"], check=True)
