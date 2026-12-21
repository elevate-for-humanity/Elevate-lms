#!/usr/bin/env python3
"""Refresh existing serializer paths from an authorized local IRS schema package.

No new form support or IRS acceptance is inferred from the resulting field order.
"""
import argparse
import importlib.util
import json
from pathlib import Path


def refresh(schema, package_root, existing):
    spec = importlib.util.spec_from_file_location(
        "irs_xml_serializer", Path(__file__).with_name("tax-irs-xml.py")
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    serializer = module.SchemaSerializer(schema, package_root)
    orders = {}
    for path in existing["orders"]:
        parts = path.split("/")
        declaration = serializer.elements.get(parts[0])
        if declaration is None:
            raise ValueError("Existing serializer root missing from selected schema")
        for part in parts[1:]:
            _, ctype = serializer.content(declaration)
            declaration = next(
                (child for child in serializer.child_declarations(ctype)
                 if (child.get("name") or child.get("ref", "").split(":")[-1]) == part),
                None,
            )
            if declaration is None:
                raise ValueError("Existing serializer path missing from selected schema")
        _, ctype = serializer.content(declaration)
        orders[path] = list(dict.fromkeys(
            child.get("name") or child.get("ref", "").split(":")[-1]
            for child in serializer.child_declarations(ctype)
        ))
    return_declaration = serializer.elements.get("Return")
    _, return_type = serializer.content(return_declaration)
    version_attributes = return_type.xpath(
        './/xs:attribute[@name="returnVersion"]/@fixed',
        namespaces={"xs": "http://www.w3.org/2001/XMLSchema"},
    )
    version = version_attributes[0] if len(version_attributes) == 1 else None
    if not version:
        raise ValueError("Official return schema must declare its version")
    return {"schemaVersion": version, "orders": orders}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--xsd", required=True)
    parser.add_argument("--package-root", required=True)
    parser.add_argument("--existing", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()
    result = refresh(args.xsd, args.package_root, json.loads(Path(args.existing).read_text()))
    Path(args.out).write_text(json.dumps(result, indent=2) + "\n")
