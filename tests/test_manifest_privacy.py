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
    "usb_fixture/AndroidManifest.xml": ({"INTERNET"}, "com.kege.snut.NetworkActivity"),
    "direct_app/AndroidManifest.xml": ({"INTERNET", "REQUEST_INSTALL_PACKAGES"}, "com.kege.snut.DirectActivity"),
    "vps_app/AndroidManifest.xml": ({"INTERNET"}, "com.kege.snut.NetworkActivity"),
    "t04_app/AndroidManifest.xml": ({"INTERNET"}, "com.kege.snut.NetworkActivity"),
    "update_demo/AndroidManifest.xml": ({"REQUEST_INSTALL_PACKAGES"}, "com.kege.snut.UpdateDemoActivity"),
}
NETWORK_POLICY = {
    "network_app": ("res/xml/network_security_config.xml", "10.0.2.2", "@raw/network_ca"),
    "network_probe": ("res/xml/network_security_config.xml", "10.0.2.2", "@raw/probe_ca"),
    "usb_fixture": ("network_security_config.xml.template", "127.0.0.1", "@raw/network_ca"),
    "direct_app": ("res/xml/network_security_config.xml", "jwgl.snut.edu.cn", None),
    "vps_app": ("network_security_config.xml.template", None, None),
    "t04_app": ("network_security_config.xml.template", None, None),
}


def xml_shape(element):
    return (element.tag, element.attrib, (element.text or "").strip(),
            tuple(xml_shape(child) for child in element))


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
                self.assertEqual(app.get(ANDROID + "usesCleartextTraffic"), "false")
                expected_config = ("@xml/network_security_config"
                                   if Path(path).parent.name in NETWORK_POLICY else None)
                self.assertEqual(app.get(ANDROID + "networkSecurityConfig"), expected_config)
                for component in app:
                    if component.tag in {"activity", "activity-alias", "provider", "receiver", "service"}:
                        expected = "true" if component.tag == "activity" and component.get(ANDROID + "name") == launcher else "false"
                        self.assertEqual(component.get(ANDROID + "exported"), expected)
                self.assertEqual(len([node for node in app.findall("activity")
                                      if node.get(ANDROID + "name") == launcher]), 1)

    def test_vps_bridge_uses_one_build_time_https_origin_without_mock_ca(self):
        manifest = ET.parse(ROOT / "vps_app/AndroidManifest.xml").getroot()
        self.assertEqual(manifest.get("package"), "com.kege.snut.vps")
        builder = (ROOT.parent / "scripts/build_network_apk.py").read_text(encoding="utf-8")
        self.assertIn("system_ca_only = is_t04 or is_vps", builder)
        self.assertIn('template = app_root / "network_security_config.xml.template"', builder)
        self.assertIn('if system_ca_only and any(name.startswith("res/raw/")', builder)
        activity = (ROOT / "network_app/src/com/kege/snut/NetworkActivity.java").read_text(encoding="utf-8")
        self.assertIn("vpsMode ? VpsConfig.HOST : null", activity)
        bridge = (ROOT / "network/src/com/kege/snut/NativeBridge.java").read_text(encoding="utf-8")
        vps = bridge.split("private void sendVps(", 1)[1].split("private void send(", 1)[0]
        self.assertEqual(vps.count("new URL("), 1)
        self.assertIn('new URL("https", vpsHost, 443, path)', vps)
        for requirement in ('target.getUserInfo() != null', 'target.getRef() != null',
                            'target.getPath().startsWith("/api/")', 'openConnection(Proxy.NO_PROXY)',
                            'setInstanceFollowRedirects(false)', 'readBody(connection, status, VPS_MAX_BODY_BYTES)'):
            self.assertIn(requirement, vps)

    def test_direct_snapshot_assets_only_use_native_network_and_storage(self):
        source = ROOT / "direct_app/src/com/kege/snut"
        activity = (source / "DirectActivity.java").read_text(encoding="utf-8")
        for clause in ('setBlockNetworkLoads(true)', 'new SnapshotStore(activity, "exams")',
                       'saveExams(', 'loadExams(', 'exams.save(key, json, updatedAt)', 'exams.load(target)',
                       'exams.listSemesters()', 'exams.clear()',
                       'new SnapshotStore(activity, "grades")', 'grades.save(key, json, updatedAt)', 'grades.load(key)',
                       'grades.listSemesters()', 'grades.clear()'):
            self.assertIn(clause, activity)
        self.assertFalse(any((ROOT / "direct_app").rglob("network_ca*")))

    def test_direct_prefetch_stays_inside_the_inert_login_view(self):
        web = ROOT.parent / "web/native"
        html = (web / "direct_login.html").read_text(encoding="utf-8")
        form = html.split('<form id="direct-form"', 1)[1].split("</form>", 1)[0]
        for control in ('id="username"', 'id="password"', 'id="captcha"',
                        'id="captcha-image"', 'id="refresh-captcha" type="button"'):
            self.assertIn(control, form)
        self.assertIn("connect-src 'none'", html)
        self.assertIn("img-src data:", html)

    def test_direct_calendar_provider_is_private_and_local_asset_boundary_remains(self):
        manifest = ET.parse(ROOT / "direct_app/AndroidManifest.xml").getroot()
        providers = manifest.findall("application/provider")
        self.assertEqual([provider.attrib for provider in providers], [{
            ANDROID + "name": "com.kege.snut.CalendarShareProvider",
            ANDROID + "authorities": "com.kege.calendar",
            ANDROID + "exported": "false", ANDROID + "grantUriPermissions": "true",
        }, {
            ANDROID + "name": "com.kege.snut.ApkProvider",
            ANDROID + "authorities": "com.kege.apk-update",
            ANDROID + "exported": "false", ANDROID + "grantUriPermissions": "true",
        }])
        activity = (ROOT / "direct_app/src/com/kege/snut/DirectActivity.java").read_text(encoding="utf-8")
        for clause in ('FLAG_SECURE', 'setBlockNetworkLoads(true)', 'setAllowFileAccess(false)',
                       'setAllowContentAccess(false)', '"kege.invalid".equals(uri.getEncodedAuthority())',
                       'path.matches(', 'new CalendarShareBridge(this), "KegeCalendarShare"'):
            self.assertIn(clause, activity)
        self.assertNotIn('data/.*', activity)

    def test_transport_policies_are_exact_and_variant_specific(self):
        # Compare complete trees to catch extra trust anchors, debug overrides,
        # nested domain rules, or subdomain and pin-bypass flags.
        self.assertEqual(
            {f"{variant}/{rel}" for variant, (rel, _, _) in NETWORK_POLICY.items()},
            {p.relative_to(ROOT).as_posix() for p in ROOT.rglob("network_security_config.xml*")},
        )
        for variant, (rel, host, ca) in NETWORK_POLICY.items():
            with self.subTest(variant=variant):
                expected = ET.fromstring("""
                    <network-security-config>
                        <base-config cleartextTrafficPermitted="false">
                            <trust-anchors><certificates src="system" /></trust-anchors>
                        </base-config>
                        <domain-config cleartextTrafficPermitted="true">
                            <domain includeSubdomains="false" />
                            <trust-anchors><certificates src="system" /></trust-anchors>
                        </domain-config>
                    </network-security-config>
                """)
                if host is None:
                    expected.remove(expected.find("domain-config"))
                else:
                    expected.find("domain-config/domain").text = host
                if variant == "direct_app":
                    expected.find("domain-config").remove(expected.find("domain-config/trust-anchors"))
                    self.assertFalse((ROOT / variant / "res/raw").exists())
                if ca is not None:
                    anchors = expected.find("domain-config/trust-anchors")
                    if variant == "usb_fixture":
                        expected.find("domain-config").set("cleartextTrafficPermitted", "false")
                        anchors.remove(anchors.find("certificates"))
                    ET.SubElement(anchors, "certificates", src=ca)
                actual = ET.parse(ROOT / variant / rel).getroot()
                self.assertEqual(xml_shape(actual), xml_shape(expected))
