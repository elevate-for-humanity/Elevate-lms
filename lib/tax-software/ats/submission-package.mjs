import JSZip from 'jszip';
import { XMLValidator } from 'fast-xml-parser';
import { DOMParser } from '@xmldom/xmldom';

const IRS = 'http://www.irs.gov/efile';
const SOAP = 'http://schemas.xmlsoap.org/soap/envelope/';
const children = (node, name, namespace = IRS) =>
  Array.from(node.childNodes).filter(
    (child) => child.nodeType === 1 && child.localName === name && child.namespaceURI === namespace,
  );
function one(node, name, namespace = IRS) {
  const matches = children(node, name, namespace);
  if (matches.length !== 1) throw new Error(`Expected exactly one ${name} element`);
  return matches[0];
}
function root(content, name, namespace = IRS) {
  const element = new DOMParser().parseFromString(
    content.toString('utf8'),
    'application/xml',
  ).documentElement;
  if (element.localName !== name || element.namespaceURI !== namespace)
    throw new Error(`Expected ${name} in the required XML namespace`);
  return element;
}
function manifestId(content) {
  const manifest = root(content, 'IRSSubmissionManifest');
  const id = one(manifest, 'SubmissionId').textContent.trim();
  if (one(manifest, 'EFIN').textContent.trim() !== id.slice(0, 6))
    throw new Error('Manifest EFIN must match the submission ID');
  return id;
}

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';

/** Every generated manifest.xml opens with the formal XML declaration
 * (owner ruling, 2027-01-01: the one line the line-by-line ATS check
 * could not verify against an IRS publication gets added, not left to
 * chance). The manifest content itself is preserved byte-for-byte
 * after the declaration line; a manifest that already opens with a
 * declaration is archived unchanged — never doubled.
 */
function manifestWithDeclaration(content) {
  const text = content.toString('utf8');
  if (text.startsWith('<?xml')) return content;
  return Buffer.from(`${XML_DECLARATION}\n${text}`, 'utf8');
}

function xmlBuffer(value) {
  const content = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
  const xml = content.toString('utf8');
  if (xml.charCodeAt(0) === 0xfeff) throw new Error('Remove the XML byte-order mark');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error('DTD and entity declarations are not permitted');
  if (XMLValidator.validate(xml) !== true) throw new Error('Malformed XML document');
  return content;
}

/** Build a real local archive from the XML produced against installed IRS schemas.
 * This does not generate return XML or imply IRS acceptance.
 */
export async function buildSubmissionArchive({
  submissionId,
  processingYear,
  manifestXml,
  returnXml,
  attachments = [],
}) {
  if (!/^\d{20}$/.test(submissionId) || submissionId.slice(6, 10) !== String(processingYear))
    throw new Error('Submission ID must contain 20 digits and the selected processing year');
  const manifest = manifestWithDeclaration(xmlBuffer(manifestXml));
  const xml = xmlBuffer(returnXml);
  // IDs must agree across the supplied manifest and the archive filename.
  if (manifestId(manifest) !== submissionId)
    throw new Error('Manifest submission ID does not match the archive ID');
  const returnRoot = root(xml, 'Return');
  const references = Array.from(returnRoot.getElementsByTagNameNS(IRS, 'BinaryAttachment')).map(
    (document) => one(document, 'AttachmentLocationTxt').textContent.trim(),
  );
  if (references.length !== new Set(references).size)
    throw new Error('PDF attachment references must be unique');
  const zip = new JSZip();
  zip.file('manifest/manifest.xml', manifest, { createFolders: false });
  zip.file('xml/submission.xml', xml, { createFolders: false });
  const names = new Set();
  for (const attachment of attachments) {
    if (
      attachment.name.length > 64 ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]*\.pdf$/i.test(attachment.name) ||
      names.has(attachment.name.toLowerCase())
    )
      throw new Error('Attachment filenames must be unique PDF filenames without directories');
    names.add(attachment.name.toLowerCase());
    const content = Buffer.from(attachment.content);
    if (content.subarray(0, 5).toString() !== '%PDF-')
      throw new Error('Attachment must contain a PDF');
    zip.file(`attachment/${attachment.name}`, content, { createFolders: false });
  }
  if (
    references.length !== attachments.length ||
    references.some((name) => !attachments.some((a) => a.name === name))
  )
    throw new Error('Every PDF must match exactly one BinaryAttachment reference');
  const content = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { filename: `${submissionId}.zip`, content, atsAccepted: false };
}

/** Pub. 5446 sample layout: the envelope is re-emitted in the published
 * sample shape — SOAP: prefix, the sample's namespace and schemaLocation
 * attribute set on the root, one element per line, CRLF endings, no
 * indentation. The schema validator accepts any well-formed envelope, but
 * MeF IFA preliminary validation is literal, so the packager emits the
 * exact published layout natively instead of the caller's serialization.
 */
const SAMPLE_ROOT_ATTRIBUTES = [
  ['xmlns', IRS],
  ['xmlns:xsi', 'http://www.w3.org/2001/XMLSchema-instance'],
  ['xmlns:SOAP', SOAP],
  ['xmlns:efile', IRS],
  [
    'xsi:schemaLocation',
    'http://schemas.xmlsoap.org/soap/envelope/ ../message/SOAP.xsd http://www.irs.gov/efile ../message/efileMessageIFA.xsd',
  ],
];
function escapeXmlText(value) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeXmlAttribute(value) {
  return escapeXmlText(value).replace(/"/g, '&quot;');
}
function sampleTagName(element) {
  return element.namespaceURI === SOAP ? `SOAP:${element.localName}` : element.localName;
}
function sampleAttributes(element, isRoot) {
  const parts = [];
  const seen = new Set();
  if (isRoot) {
    for (const [name, value] of SAMPLE_ROOT_ATTRIBUTES) {
      parts.push(`${name}="${escapeXmlAttribute(value)}"`);
      seen.add(name);
    }
  }
  for (const attribute of Array.from(element.attributes || [])) {
    if (attribute.name === 'xmlns' || attribute.name.startsWith('xmlns:')) continue;
    if (seen.has(attribute.name)) continue;
    seen.add(attribute.name);
    parts.push(`${attribute.name}="${escapeXmlAttribute(attribute.value)}"`);
  }
  return parts.length ? ` ${parts.join(' ')}` : '';
}
function sampleEnvelopeLines(element, isRoot, lines) {
  const tag = sampleTagName(element);
  const attributes = sampleAttributes(element, isRoot);
  const elementChildren = Array.from(element.childNodes).filter((child) => child.nodeType === 1);
  if (!elementChildren.length) {
    const text = Array.from(element.childNodes)
      .filter((child) => child.nodeType === 3 || child.nodeType === 4)
      .map((child) => child.nodeValue)
      .join('');
    lines.push(`<${tag}${attributes}>${escapeXmlText(text)}</${tag}>`);
    return;
  }
  lines.push(`<${tag}${attributes}>`);
  for (const child of elementChildren) sampleEnvelopeLines(child, false, lines);
  lines.push(`</${tag}>`);
}
function sampleShapedEnvelope(envelopeRoot) {
  const lines = [];
  sampleEnvelopeLines(envelopeRoot, true, lines);
  return lines.join('\r\n');
}

/** Pub. 5446: submission ZIPs are compressed; their outer attachment ZIP is stored. */
export async function buildIfaTransmission({
  soapEnvelopeXml,
  submissions,
  boundary = 'MIMEBoundary',
  envelopeContentLocation,
}) {
  if (!/^[A-Za-z0-9_-]{1,70}$/.test(boundary)) throw new Error('Invalid MIME boundary');
  if (
    typeof envelopeContentLocation !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(envelopeContentLocation)
  )
    throw new Error(
      'Provide the Pub. 5446 envelope Content-Location (e.g. Envelope1040, Envelope4868, Envelope1040SS)',
    );
  if (!Array.isArray(submissions) || !submissions.length || submissions.length > 100)
    throw new Error('Provide between one and 100 submissions');
  const newline = '\r\n';
  const envelope = xmlBuffer(soapEnvelopeXml);
  const soap = root(envelope, 'Envelope', SOAP);
  one(one(soap, 'Header', SOAP), 'IFATransmissionHeader');
  const list = one(one(one(soap, 'Body', SOAP), 'TransmissionManifest'), 'SubmissionDataList');
  const ids = children(list, 'SubmissionData').map((entry) =>
    one(entry, 'SubmissionId').textContent.trim(),
  );
  if (
    one(list, 'Cnt').textContent.trim() !== String(ids.length) ||
    ids.length !== submissions.length ||
    new Set(ids).size !== ids.length
  )
    throw new Error('SOAP manifest count and unique submission IDs must match the archives');
  const attachmentZip = new JSZip();
  const names = new Set();
  for (const submission of submissions) {
    if (!/^\d{20}\.zip$/.test(submission.filename) || names.has(submission.filename))
      throw new Error('Submission archive names must be unique 20-digit IDs');
    const id = submission.filename.slice(0, 20);
    if (!ids.includes(id))
      throw new Error('SOAP transmission manifest does not reference a submission');
    const archive = await JSZip.loadAsync(submission.content, { checkCRC32: true });
    const manifestFile = archive.file('manifest/manifest.xml');
    if (!manifestFile || manifestId(xmlBuffer(await manifestFile.async('nodebuffer'))) !== id)
      throw new Error('Submission archive manifest does not match its filename');
    names.add(submission.filename);
    attachmentZip.file(submission.filename, submission.content, {
      createFolders: false,
      compression: 'STORE',
    });
  }
  const attachments = await attachmentZip.generateAsync({
    type: 'nodebuffer',
    compression: 'STORE',
  });
  // Re-emit the validated envelope in the Pub. 5446 sample shape, then open
  // the part with the XML declaration, on its own line (guideline 5).
  const shapedEnvelope = Buffer.from(sampleShapedEnvelope(soap), 'utf8');
  const declaration = Buffer.from('<?xml version="1.0" encoding="UTF-8"?>');
  const envelopePart = shapedEnvelope.subarray(0, 5).equals(Buffer.from('<?xml'))
    ? shapedEnvelope
    : Buffer.concat([declaration, Buffer.from(newline), shapedEnvelope]);
  if (
    [envelopePart, attachments].some((content) => content.includes(Buffer.from(`--${boundary}`)))
  )
    throw new Error('MIME boundary collides with transmission content');
  const header = [
    'MIME-Version: 1.0',
    `Content-Type: Multipart/Related; boundary="${boundary}"; type="text/xml"`,
    'Content-Description: Transmission File containing one Submission.',
    'X-eFileRoutingCode: MEF',
    '',
    `--${boundary}`,
    'Content-Type: text/xml; charset=UTF-8',
    'Content-Transfer-Encoding: 8Bit',
    `Content-Location: ${envelopeContentLocation}`,
    '',
    '',
  ].join(newline);
  const between = [
    '',
    '',
    `--${boundary}`,
    'Content-Type: application/octet-stream',
    'Content-Transfer-Encoding: Binary',
    'Content-Location: SubmissionZip',
    '',
    '',
  ].join(newline);
  return {
    filename: 'ats-transmission.mime',
    content: Buffer.concat([
      Buffer.from(header),
      envelopePart,
      Buffer.from(between),
      attachments,
      // The file ends exactly at the closing boundary — no trailing CRLF.
      Buffer.from(`${newline}${newline}${newline}--${boundary}--`),
    ]),
    atsAccepted: false,
  };
}
