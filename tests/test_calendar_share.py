import pathlib
import unittest
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[1]
ANDROID = "http://schemas.android.com/apk/res/android"


class CalendarShareBoundaryTest(unittest.TestCase):
    def test_content_providers_are_private_and_grant_only_uri_reads(self):
        for manifest, expected_authority in (
            ("android/AndroidManifest.xml", "com.kege.snut.calendar"),
            ("android/network_app/AndroidManifest.xml", "com.kege.snut.network.calendar"),
        ):
            root = ET.parse(ROOT / manifest).getroot()
            application = root.find("application")
            provider, = [item for item in application.findall("provider")
                         if item.get("{" + ANDROID + "}name") == "com.kege.snut.CalendarShareProvider"]
            self.assertEqual(provider.get("{" + ANDROID + "}authorities"), expected_authority)
            self.assertEqual(provider.get("{" + ANDROID + "}exported"), "false")
            self.assertEqual(provider.get("{" + ANDROID + "}grantUriPermissions"), "true")
            permissions = [item.get("{" + ANDROID + "}name") for item in root.findall("uses-permission")]
            self.assertNotIn("android.permission.READ_CALENDAR", permissions)
            self.assertNotIn("android.permission.WRITE_CALENDAR", permissions)

    def test_provider_and_bridge_keep_exports_read_only_and_in_private_cache(self):
        provider = (ROOT / "android/src/com/kege/snut/CalendarShareProvider.java").read_text(encoding="utf-8-sig")
        bridge = (ROOT / "android/src/com/kege/snut/CalendarShareBridge.java").read_text(encoding="utf-8-sig")
        self.assertIn('"r".equals(mode)', provider)
        self.assertIn('[0-9a-f]{32}\\\\.ics', provider)
        self.assertIn('getCacheDir(), "calendar-exports"', bridge)
        self.assertIn("Intent.ACTION_VIEW : Intent.ACTION_SEND", bridge)
        self.assertIn("target.setDataAndType(uri, CALENDAR_MIME)", bridge)
        self.assertIn("target.putExtra(Intent.EXTRA_STREAM, uri)", bridge)
        self.assertIn("Intent.createChooser(target,", bridge)
        self.assertIn('"text/calendar"', bridge)
        self.assertNotIn("FLAG_GRANT_WRITE_URI_PERMISSION", bridge)
        self.assertIn("FLAG_GRANT_READ_URI_PERMISSION", bridge)
        self.assertNotIn("file://", bridge)

    def test_preview_packages_include_exporter_without_additional_permissions(self):
        builder = (ROOT / "scripts/build_apk.py").read_text(encoding="utf-8")
        activity = (ROOT / "android/src/com/kege/snut/MainActivity.java").read_text(encoding="utf-8")
        self.assertIn('"data/calendar_export.js"', builder)
        self.assertIn('/data/calendar_export.js', activity)
        self.assertIn('new CalendarShareBridge(this)', activity)


if __name__ == "__main__":
    unittest.main()

