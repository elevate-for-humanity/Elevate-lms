import { XMLBuilder, XMLValidator } from 'fast-xml-parser';
import fieldOrder from './ty2026-field-order.json';
import type { IrsNode } from './return-xml';
const orders = fieldOrder.orders as Record<string, string[]>;
export type MefSerializeOptions = {
  /** Override the Return/@returnVersion attribute (defaults to the field-order schema version). */
  returnVersion?: string;
  /** Per-path element order overrides, merged over the shared TY2026 field-order table.
   *  Required for return families whose ReturnData sequence differs from the 1040 family's
   *  (Form 4868, Form 1040-SS); paths not listed keep the shared order. */
  orders?: Record<string, string[]>;
};
function ordered(value: unknown, path: string, orderMap: Record<string, string[]>): unknown {
  if (Array.isArray(value)) return value.map((v) => ordered(v, path, orderMap));
  if (value === null || typeof value !== 'object') return value;
  const input = value as Record<string, unknown>,
    output: Record<string, unknown> = {};
  for (const [key, v] of Object.entries((input['@attributes'] ?? {}) as Record<string, unknown>))
    output['@_' + key] = v;
  const keys = Object.keys(input).filter((k) => k !== '@attributes'),
    sequence = orderMap[path] ?? [];
  keys.sort((a, b) => {
    const ai = sequence.indexOf(a),
      bi = sequence.indexOf(b);
    return (ai < 0 ? Infinity : ai) - (bi < 0 ? Infinity : bi);
  });
  for (const key of keys) {
    const childPath = path === 'Return' ? key : path === 'ReturnData' ? key : path + '/' + key;
    output[key] = ordered(input[key], childPath, orderMap);
  }
  return output;
}
export function serializeMefReturn2026(fields: IrsNode, options: MefSerializeOptions = {}) {
  const orderMap = options.orders ? { ...orders, ...options.orders } : orders;
  const root = ordered(fields, 'Return', orderMap) as Record<string, unknown>;
  if (options.returnVersion) root['@_returnVersion'] = options.returnVersion;
  root['@_xmlns'] = 'http://www.irs.gov/efile';
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    new XMLBuilder({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      format: true,
      suppressEmptyNode: true,
    }).build({ Return: root });
  if (XMLValidator.validate(xml) !== true) throw new Error('Unable to generate valid return XML');
  return xml;
}
