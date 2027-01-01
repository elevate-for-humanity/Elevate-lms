"""Synthetic CLI integration tests; never contact IRS or use taxpayer records."""
import email.policy
from email.parser import BytesParser
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
import zipfile

REPO = Path(__file__).resolve().parents[2]
IRS = 'http://www.irs.gov/efile'
SOAP = 'http://schemas.xmlsoap.org/soap/envelope/'
SID = '12345620272860000001'


class PackageCliTest(unittest.TestCase):
    def fixture(self, root):
        def schema(name, namespace, declaration):
            path = root / name
            path.write_text(f'<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="{namespace}" elementFormDefault="qualified">{declaration}</xs:schema>')
            return str(path)
        any_content = '<xs:complexType><xs:sequence><xs:any minOccurs="0" maxOccurs="unbounded" processContents="lax"/></xs:sequence></xs:complexType>'
        return_xsd = schema('return.xsd', IRS, f'<xs:element name="Return">{any_content}</xs:element>')
        manifest_xsd = schema('manifest.xsd', IRS, f'<xs:element name="IRSSubmissionManifest">{any_content}</xs:element>')
        soap_xsd = schema('soap.xsd', SOAP, f'<xs:element name="Envelope">{any_content}</xs:element>')
        header_xsd = schema('header.xsd', IRS, '<xs:element name="IFATransmissionHeader" type="xs:integer"/>')
        transmission_xsd = schema('transmission.xsd', IRS, f'<xs:element name="TransmissionManifest">{any_content}</xs:element>')
        return_xml = f'<Return xmlns="{IRS}"><TaxYr>2026</TaxYr></Return>'.encode()
        (root / 'return.xml').write_bytes(return_xml)
        (root / 'manifest.xml').write_text(f'<IRSSubmissionManifest xmlns="{IRS}"><SubmissionId>{SID}</SubmissionId><EFIN>123456</EFIN></IRSSubmissionManifest>')
        (root / 'envelope.xml').write_text(f'<s:Envelope xmlns:s="{SOAP}" xmlns="{IRS}"><s:Header><IFATransmissionHeader>1</IFATransmissionHeader></s:Header><s:Body><TransmissionManifest><SubmissionDataList><Cnt>1</Cnt><SubmissionData><SubmissionId>{SID}</SubmissionId></SubmissionData></SubmissionDataList></TransmissionManifest></s:Body></s:Envelope>')
        spec = {'submissionId': SID, 'processingYear': 2027,
                'envelopeContentLocation': 'Envelope1040',
                'returnXml': 'return.xml', 'returnXsd': return_xsd,
                'manifestXml': 'manifest.xml', 'manifestXsd': manifest_xsd,
                'soapEnvelopeXml': 'envelope.xml', 'soapEnvelopeXsd': soap_xsd,
                'ifaHeaderXsd': header_xsd, 'ifaManifestXsd': transmission_xsd}
        (root / 'package.json').write_text(json.dumps(spec))
        return return_xml

    def run_package(self, root, extra=()):
        return subprocess.run(['node', str(REPO / 'scripts/tax-ats.mjs'), 'package',
            f'--input={root / "package.json"}', f'--out={root / "output"}', *extra],
            cwd=REPO, capture_output=True, text=True, check=False)

    def test_real_cli_round_trip_retains_exact_xml_and_no_transmission_claim(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            expected = self.fixture(root)
            result = self.run_package(root)
            self.assertEqual(result.returncode, 0, result.stderr)
            report = json.loads(result.stdout)
            self.assertFalse(report['irsTransmitted'])
            self.assertFalse(report['atsAccepted'])
            self.assertTrue(all(report['envelopeValidation']['ifaComponentsValidated'].values()))
            with zipfile.ZipFile(root / 'output' / f'{SID}.zip') as z:
                self.assertEqual(z.read('xml/submission.xml'), expected)
            message = BytesParser(policy=email.policy.default).parsebytes((root / 'output/ats-transmission.mime').read_bytes())
            parts = list(message.iter_parts())
            self.assertEqual(len(parts), 2)
            with zipfile.ZipFile(io.BytesIO(parts[1].get_payload(decode=True))) as outer:
                self.assertEqual(outer.getinfo(f'{SID}.zip').compress_type, zipfile.ZIP_STORED)
                with zipfile.ZipFile(io.BytesIO(outer.read(f'{SID}.zip'))) as inner:
                    self.assertEqual(inner.read('xml/submission.xml'), expected)

    def test_lax_soap_cannot_hide_invalid_irs_header(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.fixture(root)
            xml = root / 'envelope.xml'
            xml.write_text(xml.read_text().replace('>1</IFATransmissionHeader>', '>invalid</IFATransmissionHeader>'))
            result = self.run_package(root)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse((root / 'output').exists())

    def test_changed_xml_between_snapshot_and_validation_is_rejected(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.fixture(root)
            wrapper = root / 'python-wrapper'
            wrapper.write_text('''#!/usr/bin/env python3
import pathlib, subprocess, sys
args = sys.argv[1:]
xml = pathlib.Path(args[args.index('--xml') + 1])
if xml.name == 'return.xml':
    xml.write_bytes(xml.read_bytes().replace(b'2026', b'2025'))
result = subprocess.run([sys.executable, *args], capture_output=True)
sys.stdout.buffer.write(result.stdout)
sys.stderr.buffer.write(result.stderr)
raise SystemExit(result.returncode)
''')
            wrapper.chmod(0o700)
            result = self.run_package(root, [f'--python={wrapper}'])
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('XML changed during validation', result.stderr)
            self.assertFalse((root / 'output').exists())


if __name__ == '__main__':
    unittest.main()
