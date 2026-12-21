#!/usr/bin/env python3
"""Validate local XML with the installed official IRS XSD. No network requests."""

import argparse
import json
import hashlib
from io import BytesIO
from pathlib import Path
from lxml import etree


def validate(xml_path, xsd_path, ifa_header_xsd=None, ifa_manifest_xsd=None):
    parser = etree.XMLParser(resolve_entities=False, load_dtd=False, no_network=True)
    xml_bytes = xml_path.read_bytes()
    document = etree.parse(BytesIO(xml_bytes), parser, base_url=xml_path.resolve().as_uri())
    if document.docinfo.doctype:
        raise ValueError("DTD declarations are not permitted")
    schema_document = etree.parse(str(xsd_path), parser)
    if schema_document.docinfo.doctype:
        raise ValueError("DTD declarations are not permitted in schemas")
    if (ifa_header_xsd is None) != (ifa_manifest_xsd is None):
        raise ValueError("Both IFA component schemas are required")
    if ifa_header_xsd is not None:
        # Load all namespaces into one schema set. The official SOAP schema's
        # strict wildcards otherwise cannot resolve the IRS header/body elements.
        xs = "{http://www.w3.org/2001/XMLSchema}"
        combined = etree.Element(xs + "schema", nsmap={"xs": xs[1:-1]},
                                 targetNamespace="http://www.irs.gov/efile")
        for file in [ifa_header_xsd, ifa_manifest_xsd]:
            etree.SubElement(combined, xs + "include", schemaLocation=Path(file).resolve().as_uri())
        etree.SubElement(combined, xs + "import",
                         namespace="http://schemas.xmlsoap.org/soap/envelope/",
                         schemaLocation=Path(xsd_path).resolve().as_uri())
        schema = etree.XMLSchema(combined)
    else:
        schema = etree.XMLSchema(schema_document)
    valid = schema.validate(document)
    result = {
        "schemaValid": valid,
        "xmlSha256": hashlib.sha256(xml_bytes).hexdigest(),
        "atsAccepted": False,
        "issues": [
            {"line": e.line, "column": e.column, "type": e.type_name}
            for e in schema.error_log
        ],
    }
    if ifa_header_xsd is not None:
        soap = "{http://schemas.xmlsoap.org/soap/envelope/}"
        irs = "{http://www.irs.gov/efile}"
        root = document.getroot()
        if root.tag != soap + "Envelope":
            raise ValueError("IFA requires a SOAP 1.1 envelope")
        components = {}
        for container_name, element_name, schema_path in [
            ("Header", "IFATransmissionHeader", ifa_header_xsd),
            ("Body", "TransmissionManifest", ifa_manifest_xsd),
        ]:
            containers = root.findall(soap + container_name)
            if len(containers) != 1:
                raise ValueError("IFA requires one Header and one Body")
            elements = [child for child in containers[0] if isinstance(child.tag, str)]
            if len(elements) != 1 or elements[0].tag != irs + element_name:
                raise ValueError("Unexpected IFA envelope component")
            component_schema_document = etree.parse(str(schema_path), parser)
            if component_schema_document.docinfo.doctype:
                raise ValueError("DTD declarations are not permitted in schemas")
            component_schema = etree.XMLSchema(component_schema_document)
            component_valid = component_schema.validate(elements[0])
            components[element_name] = component_valid
            result["issues"].extend(
                {"component": element_name, "line": e.line, "column": e.column, "type": e.type_name}
                for e in component_schema.error_log
            )
            result["schemaValid"] = result["schemaValid"] and component_valid
        result["ifaComponentsValidated"] = components
    return result


if __name__ == "__main__":
    argument_parser = argparse.ArgumentParser(description=__doc__)
    argument_parser.add_argument("--xml", required=True)
    argument_parser.add_argument("--xsd", required=True)
    argument_parser.add_argument("--ifa-header-xsd")
    argument_parser.add_argument("--ifa-manifest-xsd")
    arguments = argument_parser.parse_args()
    try:
        result = validate(Path(arguments.xml), Path(arguments.xsd),
                          arguments.ifa_header_xsd, arguments.ifa_manifest_xsd)
    except (OSError, ValueError, etree.Error) as error:
        print(
            json.dumps(
                {
                    "schemaValid": False,
                    "atsAccepted": False,
                    "errorType": type(error).__name__,
                }
            )
        )
        raise SystemExit(1)
    print(json.dumps(result))
    raise SystemExit(0 if result["schemaValid"] else 1)
