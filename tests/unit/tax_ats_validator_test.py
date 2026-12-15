"""Synthetic unit checks only: not IRS ATS acceptance."""
import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

VALIDATOR = Path(__file__).resolve().parents[2] / "scripts/tax-ats-validate.py"


class ValidatorTest(unittest.TestCase):
    def run_validation(self, content):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            xml = root / "test.xml"
            xsd = root / "test.xsd"
            xml.write_bytes(content)
            xsd.write_text(
                '<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">'
                '<xs:element name="Test" type="xs:integer"/></xs:schema>',
                encoding="utf-8",
            )
            run = subprocess.run(
                [sys.executable, str(VALIDATOR), "--xml", str(xml), "--xsd", str(xsd)],
                capture_output=True, text=True, check=False,
            )
            return run.returncode, json.loads(run.stdout)

    def test_digest_is_exact_validated_xml(self):
        content = b"<Test>42</Test>\r\n"
        status, report = self.run_validation(content)
        self.assertEqual(status, 0)
        self.assertTrue(report["schemaValid"])
        self.assertEqual(report["xmlSha256"], hashlib.sha256(content).hexdigest())
        self.assertFalse(report["atsAccepted"])

    def test_invalid_content_is_rejected(self):
        status, report = self.run_validation(b"<Test>bad</Test>")
        self.assertNotEqual(status, 0)
        self.assertFalse(report["schemaValid"])

    def test_external_entity_is_rejected(self):
        status, report = self.run_validation(
            b'<!DOCTYPE Test [<!ENTITY entity SYSTEM "file:///etc/passwd">]><Test>&entity;</Test>'
        )
        self.assertNotEqual(status, 0)
        self.assertFalse(report["schemaValid"])


if __name__ == "__main__":
    unittest.main()
