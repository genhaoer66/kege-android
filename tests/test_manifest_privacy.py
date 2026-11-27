from pathlib import Path
import unittest
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1] / "android"
ANDROID = "{http://schemas.android.com/apk/res/android}"
NOTIFY = {"POST_NOTIFICATIONS", "SCHEDULE_EXACT_ALARM"}
POLICY = {
    "AndroidManifest.xml": (set(), ".MainActivity"),
    "network_app/AndroidManifest.xml": ({"INTERNET"} | NOTIFY, "com.kege.snut.NetworkActivity"),
    "network_probe/AndroidManifest.xml": ({"INTERNET"}, ".ProbeActivity"),
    "reminder_demo/AndroidManifest.xml": (NOTIFY, "com.kege.snut.ReminderDemoActivity"),
    "t04_app/AndroidManifest.xml": ({"INTERNET"}, "com.kege.snut.NetworkActivity"),
    "update_demo/AndroidManifest.xml": ({"REQUEST_INSTALL_PACKAGES"}, "com.kege.snut.UpdateDemoActivity"),
}


class ManifestPrivacyTest(unittest.TestCase):
    def test_exact_permissions_and_exported_components(self):
        self.assertEqual(set(POLICY), {p.relative_to(ROOT).as_posix() for p in ROOT.rglob("AndroidManifest.xml")})
        for path, (permissions, launcher) in POLICY.items():
            with self.subTest(path=path):
                manifest = ET.parse(ROOT / path).getroot()
                self.assertEqual(sorted("android.permission." + p for p in permissions),
                                 sorted(node.attrib[ANDROID + "name"] for node in manifest
                                        if node.tag.startswith("uses-permission")))
                app = manifest.find("application")
                self.assertEqual(app.get(ANDROID + "allowBackup"), "false")
                if path != "update_demo/AndroidManifest.xml":
                    self.assertEqual(app.get(ANDROID + "usesCleartextTraffic"), "false")
                for component in app:
                    if component.tag in {"activity", "activity-alias", "provider", "receiver", "service"}:
                        expected = "true" if component.tag == "activity" and component.get(ANDROID + "name") == launcher else "false"
                        self.assertEqual(component.get(ANDROID + "exported"), expected)
                self.assertEqual(len([node for node in app.findall("activity")
                                      if node.get(ANDROID + "name") == launcher]), 1)
