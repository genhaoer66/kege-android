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
    "t04_app/AndroidManifest.xml": ({"INTERNET"}, "com.kege.snut.NetworkActivity"),
    "update_demo/AndroidManifest.xml": ({"REQUEST_INSTALL_PACKAGES"}, "com.kege.snut.UpdateDemoActivity"),
}
NETWORK_POLICY = {
    "network_app": ("res/xml/network_security_config.xml", "10.0.2.2", "@raw/network_ca"),
    "network_probe": ("res/xml/network_security_config.xml", "10.0.2.2", "@raw/probe_ca"),
    "usb_fixture": ("network_security_config.xml.template", "127.0.0.1", "@raw/network_ca"),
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
                if ca is not None:
                    anchors = expected.find("domain-config/trust-anchors")
                    if variant == "usb_fixture":
                        expected.find("domain-config").set("cleartextTrafficPermitted", "false")
                        anchors.remove(anchors.find("certificates"))
                    ET.SubElement(anchors, "certificates", src=ca)
                actual = ET.parse(ROOT / variant / rel).getroot()
                self.assertEqual(xml_shape(actual), xml_shape(expected))
