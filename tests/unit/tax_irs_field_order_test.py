"""Synthetic generator regressions; these do not establish IRS acceptance."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location(
    "field_order", Path(__file__).resolve().parents[2] / "scripts/tax-irs-field-order.py"
)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class FieldOrderTest(unittest.TestCase):
    def test_uses_return_version_constraint_not_xsd_document_version(self):
        with tempfile.TemporaryDirectory() as directory:
            schema = Path(directory) / "return.xsd"
            schema.write_text('''<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" version="1.0">
              <xs:element name="Return"><xs:complexType><xs:sequence>
                <xs:element name="First" type="xs:string"/>
                <xs:element name="Second" type="xs:string"/>
              </xs:sequence><xs:attribute name="returnVersion" type="xs:string" fixed="2026v5.0"/>
              </xs:complexType></xs:element></xs:schema>''')
            result = MODULE.refresh(schema, directory, {"orders": {"Return": []}})
            self.assertEqual(result["schemaVersion"], "2026v5.0")
            self.assertEqual(result["orders"], {"Return": ["First", "Second"]})
            with self.assertRaisesRegex(ValueError, "root missing"):
                MODULE.refresh(schema, directory, {"orders": {"Unsupported": []}})
            with self.assertRaisesRegex(ValueError, "path missing"):
                MODULE.refresh(schema, directory, {"orders": {"Return/Missing": []}})


if __name__ == "__main__":
    unittest.main()
