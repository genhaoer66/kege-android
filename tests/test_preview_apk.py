"""无需 Android 工具链，验证预览包构建门槛会拒绝意外内容。"""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from zipfile import ZipFile

from scripts.build_apk import PREVIEW_ASSETS, verify_preview_boundary


class PreviewApkBoundaryTest(TestCase):
    def test_rejects_permission_extra_asset_or_xml_resource(self):
        cases = (
            ('package: com.kege.snut\nuses-permission: fixture\n', None, 'declared permissions'),
            ('package: com.kege.snut\n', 'assets/not-preview.txt', 'allowlist'),
            ('package: com.kege.snut\n', 'res/xml/fixture.xml', 'XML resources'),
        )
        with TemporaryDirectory() as directory:
            apk = Path(directory) / 'fixture.apk'
            for declared, unexpected, expected in cases:
                with self.subTest(unexpected=unexpected), ZipFile(apk, 'w') as bundle:
                    for name, source in PREVIEW_ASSETS.items():
                        bundle.write(source, 'assets/' + name)
                    if unexpected:
                        bundle.writestr(unexpected, b'fixture')
                with self.subTest(expected=expected), patch('scripts.build_apk.subprocess.check_output', return_value=declared):
                    with self.assertRaisesRegex(RuntimeError, expected):
                        verify_preview_boundary('aapt2', apk)
