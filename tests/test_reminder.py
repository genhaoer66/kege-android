import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[1]
ANDROID = "{http://schemas.android.com/apk/res/android}"
REMINDER = ROOT / "android/reminder/src/com/kege/snut"
PERMISSIONS = {"android.permission." + name for name in (
    "POST_NOTIFICATIONS", "SCHEDULE_EXACT_ALARM")}


class ReminderTests(unittest.TestCase):
    def test_manifest_scopes_permissions_and_keeps_alarm_receiver_private(self):
        for variant, expected in (
                ("android/AndroidManifest.xml", set()),
                ("android/t04_app/AndroidManifest.xml", {"android.permission.INTERNET"}),
                ("android/reminder_demo/AndroidManifest.xml", PERMISSIONS),
                ("android/network_app/AndroidManifest.xml", PERMISSIONS | {"android.permission.INTERNET"})):
            with self.subTest(variant=variant):
                manifest = ET.parse(ROOT / variant).getroot()
                self.assertEqual({p.get(ANDROID + "name") for p in manifest.findall("uses-permission")}, expected)
                app = manifest.find("application")
                receiver = app.find("receiver")
                if PERMISSIONS <= expected:
                    self.assertIsNotNone(receiver)
                    self.assertEqual(receiver.get(ANDROID + "exported"), "false")
                    filter_actions = {action.get(ANDROID + "name") for action in receiver.findall("intent-filter/action")}
                    self.assertEqual(filter_actions, {
                        "android.intent.action.TIME_SET",
                        "android.intent.action.MY_PACKAGE_REPLACED",
                        "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED",
                    })
                    self.assertNotIn("com.kege.snut.reminder.DUE", filter_actions)
                    activity, = [a for a in app.findall("activity") if a.get(ANDROID + "name", "").endswith("ReminderSettingsActivity")]
                    self.assertEqual(activity.get(ANDROID + "exported"), "false")
                else:
                    self.assertIsNone(receiver)

    def test_alarm_code_fails_closed_and_keeps_course_text_off_the_intent(self):
        engine = (REMINDER / "ReminderEngine.java").read_text(encoding="utf-8")
        self.assertIn("getBoolean(ENABLED, false)", engine)
        self.assertIn("if (!hasNotifications(context))", engine)
        self.assertIn("if (!hasExactAlarm(context))", engine)
        self.assertIn("setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP", engine)
        self.assertIn("PendingIntent.FLAG_IMMUTABLE", engine)
        self.assertIn("VISIBILITY_SECRET", engine)
        receiver = (REMINDER / "ReminderReceiver.java").read_text(encoding="utf-8")
        self.assertNotIn("BOOT_COMPLETED", receiver)
        self.assertIn(".putExtra(EXTRA_AT, at)", engine)
        self.assertNotIn("HttpURLConnection", engine)
        self.assertNotIn("CredentialStore", engine)
        bridge = (REMINDER / "ReminderSettingsBridge.java").read_text(encoding="utf-8")
        self.assertEqual(bridge.count("@JavascriptInterface"), 1)
        self.assertIn("@JavascriptInterface public void open()", bridge)

    def test_week_bitmap_campus_and_lead_using_pure_java(self):
        def tool(name):
            home = os.environ.get("JAVA_HOME")
            local = pathlib.Path(home) / "bin" / (name + (".exe" if os.name == "nt" else "")) if home else None
            if local and local.is_file():
                return str(local)
            return shutil.which(name)
        java, javac = tool("java"), tool("javac")
        if not java or not javac:
            self.skipTest("JDK is not available; set JAVA_HOME to run native reminder calculation")
        test = ROOT / "tests/java/com/kege/snut/ReminderScheduleTest.java"
        with tempfile.TemporaryDirectory() as output:
            subprocess.run([javac, "--release", "8", "-encoding", "UTF-8", "-d", output,
                            str(REMINDER / "ReminderSchedule.java"), str(test)], check=True)
            # Intentionally differ from Beijing to catch accidental use of the host time zone.
            subprocess.run([java, "-Duser.timezone=America/Los_Angeles", "-cp", output,
                            "com.kege.snut.ReminderScheduleTest"], check=True)


if __name__ == "__main__":
    unittest.main()
