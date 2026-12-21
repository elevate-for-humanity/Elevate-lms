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
    def test_ifa_components_are_validated_even_when_soap_schema_is_lax(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            soap = root / 'soap.xsd'
            header = root / 'header.xsd'
            manifest = root / 'manifest.xsd'
            xml = root / 'envelope.xml'
            soap.write_text('''<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"
              targetNamespace="http://schemas.xmlsoap.org/soap/envelope/" elementFormDefault="qualified">
              <xs:element name="Envelope"><xs:complexType><xs:sequence>
              <xs:any minOccurs="0" maxOccurs="unbounded" processContents="lax"/>
              </xs:sequence></xs:complexType></xs:element></xs:schema>''')
            for file, element in [(header, 'IFATransmissionHeader'), (manifest, 'TransmissionManifest')]:
                file.write_text(f'''<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"
                  targetNamespace="http://www.irs.gov/efile" elementFormDefault="qualified">
                  <xs:element name="{element}" type="xs:integer"/></xs:schema>''')
            def run(h, m, extra=True):
                xml.write_text(f'''<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" xmlns="http://www.irs.gov/efile">
                  <s:Header><IFATransmissionHeader>{h}</IFATransmissionHeader></s:Header>
                  <s:Body><TransmissionManifest>{m}</TransmissionManifest></s:Body></s:Envelope>''')
                args = [sys.executable, str(VALIDATOR), '--xml', str(xml), '--xsd', str(soap)]
                if extra:
                    args += ['--ifa-header-xsd', str(header), '--ifa-manifest-xsd', str(manifest)]
                result = subprocess.run(args, capture_output=True, text=True, check=False)
                return result.returncode, json.loads(result.stdout)
            self.assertTrue(run('BADVALUE', '2', extra=False)[1]['schemaValid'])
            code, report = run('BADVALUE', '2')
            self.assertNotEqual(code, 0)
            self.assertFalse(report['ifaComponentsValidated']['IFATransmissionHeader'])
            self.assertNotIn('BADVALUE', json.dumps(report))
            self.assertFalse(run('1', 'BADVALUE')[1]['schemaValid'])
            code, report = run('1', '2')
            self.assertEqual(code, 0)
            self.assertTrue(all(report['ifaComponentsValidated'].values()))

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
