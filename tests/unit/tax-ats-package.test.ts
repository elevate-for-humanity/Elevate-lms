// @vitest-environment node
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  buildSubmissionArchive,
  buildIfaTransmission,
} from '@/lib/tax-software/ats/submission-package.mjs';
import {
  createSubmissionId,
  validateAtsSsn,
  validatePractitionerSignature,
} from '@/lib/tax-software/ats/identifiers';
import { CertificationExportAdapter } from '@/lib/tax-software/transmission/adapters/certification-export';
import { TransmissionHub } from '@/lib/tax-software/transmission/hub';

const id = '12345620272860000001';
const manifest = `<IRSSubmissionManifest xmlns="http://www.irs.gov/efile"><SubmissionId>${id}</SubmissionId><EFIN>123456</EFIN></IRSSubmissionManifest>`;
const returnXml = '<Return xmlns="http://www.irs.gov/efile"><TaxYear>2026</TaxYear></Return>';
const envelope = `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns="http://www.irs.gov/efile"><soap:Header><IFATransmissionHeader/></soap:Header><soap:Body><TransmissionManifest><SubmissionDataList><Cnt>1</Cnt><SubmissionData><SubmissionId>${id}</SubmissionId></SubmissionData></SubmissionDataList></TransmissionManifest></soap:Body></soap:Envelope>`;
const archive = () =>
  buildSubmissionArchive({
    submissionId: id,
    processingYear: 2027,
    manifestXml: manifest,
    returnXml,
  });

describe('local IRS test-package composition', () => {
  it('ignores spoofed IDs in comments and rejects duplicate manifest identities', async () => {
    const wrong = manifest
      .replace(id, '0'.repeat(20))
      .replace(
        '</IRSSubmissionManifest>',
        `<!-- <SubmissionId>${id}</SubmissionId> --></IRSSubmissionManifest>`,
      );
    await expect(
      buildSubmissionArchive({
        submissionId: id,
        processingYear: 2027,
        manifestXml: wrong,
        returnXml,
      }),
    ).rejects.toThrow();
    await expect(
      buildSubmissionArchive({
        submissionId: id,
        processingYear: 2027,
        manifestXml: manifest.replace(
          '</IRSSubmissionManifest>',
          `<SubmissionId>${id}</SubmissionId></IRSSubmissionManifest>`,
        ),
        returnXml,
      }),
    ).rejects.toThrow('exactly one');
  });
  it('requires an exact PDF reference and includes the matching binary', async () => {
    const pdf = { name: 'support.pdf', content: Buffer.from('%PDF-1.7\nsynthetic fixture') };
    const base = { submissionId: id, processingYear: 2027, manifestXml: manifest, returnXml };
    await expect(buildSubmissionArchive({ ...base, attachments: [pdf] })).rejects.toThrow(
      'BinaryAttachment',
    );
    const withReference = returnXml.replace(
      '</Return>',
      '<BinaryAttachment><AttachmentLocationTxt>support.pdf</AttachmentLocationTxt></BinaryAttachment></Return>',
    );
    await expect(buildSubmissionArchive({ ...base, returnXml: withReference })).rejects.toThrow(
      'BinaryAttachment',
    );
    const result = await buildSubmissionArchive({
      ...base,
      returnXml: withReference,
      attachments: [pdf],
    });
    const zip = await JSZip.loadAsync(result.content);
    expect(await zip.file('attachment/support.pdf')!.async('nodebuffer')).toEqual(pdf.content);
  });
  it('rejects IDs present only in comments, inconsistent counts and a wrong SOAP namespace', async () => {
    const submission = await archive();
    const commented = envelope
      .replace(id, '0'.repeat(20))
      .replace('</soap:Body>', `<!-- ${id} --></soap:Body>`);
    await expect(
      buildIfaTransmission({
        soapEnvelopeXml: commented,
        submissions: [submission],
        envelopeContentLocation: 'Envelope1040',
      }),
    ).rejects.toThrow();
    await expect(
      buildIfaTransmission({
        soapEnvelopeXml: envelope.replace('<Cnt>1</Cnt>', '<Cnt>2</Cnt>'),
        submissions: [submission],
        envelopeContentLocation: 'Envelope1040',
      }),
    ).rejects.toThrow('count');
    await expect(
      buildIfaTransmission({
        soapEnvelopeXml: envelope.replace('http://schemas.xmlsoap.org/soap/envelope/', 'urn:wrong'),
        submissions: [submission],
        envelopeContentLocation: 'Envelope1040',
      }),
    ).rejects.toThrow('namespace');
  });
  it('rejects a substituted inner archive and a colliding MIME boundary', async () => {
    const submission = await archive();
    const changed = await JSZip.loadAsync(submission.content);
    changed.file('manifest/manifest.xml', manifest.replace(id, '0'.repeat(20)));
    await expect(
      buildIfaTransmission({
        soapEnvelopeXml: envelope,
        submissions: [
          { ...submission, content: await changed.generateAsync({ type: 'nodebuffer' }) },
        ],
        envelopeContentLocation: 'Envelope1040',
      }),
    ).rejects.toThrow();
    await expect(
      buildIfaTransmission({
        soapEnvelopeXml: envelope.replace(
          '<soap:Envelope ',
          '<soap:Envelope marker="--Collision" ',
        ),
        submissions: [submission],
        boundary: 'Collision',
        envelopeContentLocation: 'Envelope1040',
      }),
    ).rejects.toThrow('boundary collides');
  });
  it('creates the 20-digit processing-year submission ID', () => {
    expect(
      createSubmissionId({ efin: '123456', processingYear: 2027, julianDay: 286, sequence: 1 }),
    ).toBe(id);
    expect(() =>
      createSubmissionId({ efin: '123456', processingYear: 2027, julianDay: 366, sequence: 1 }),
    ).toThrow();
    expect(() =>
      createSubmissionId({
        efin: '123456',
        processingYear: 2027,
        julianDay: 286,
        sequence: 10000000,
      }),
    ).toThrow();
  });
  it('enforces test SSNs and nonzero PINs without treating them as authorization', () => {
    expect(validateAtsSsn('400-00-1037')).toBe(true);
    expect(validateAtsSsn('400-12-1037')).toBe(false);
    expect(validateAtsSsn('400-001037')).toBe(false);
    const valid = {
      efin: '123456',
      taxpayerPin: '12345',
      practitionerPin: '12345654321',
      signedDate: '2026-10-13',
      authorizationRecorded: true,
    };
    expect(validatePractitionerSignature(valid)).toEqual([]);
    expect(
      validatePractitionerSignature({
        ...valid,
        taxpayerPin: '00000',
        authorizationRecorded: false,
      }),
    ).toHaveLength(2);
    expect(validatePractitionerSignature({ ...valid, signedDate: '2026-02-30' })).not.toEqual([]);
  });
  it('creates compressed submission files without extraneous directory entries', async () => {
    const result = await archive();
    const zip = await JSZip.loadAsync(result.content);
    expect(Object.keys(zip.files)).toEqual(['manifest/manifest.xml', 'xml/submission.xml']);
    expect(await zip.file('xml/submission.xml')!.async('string')).toBe(returnXml);
    expect(result.atsAccepted).toBe(false);
    expect(result.filename).toBe(id + '.zip');
  });
  it('opens the archived manifest with the formal XML declaration', async () => {
    const result = await archive();
    const zip = await JSZip.loadAsync(result.content);
    const archived = await zip.file('manifest/manifest.xml')!.async('string');
    expect(archived.split('\n')[0]).toBe('<?xml version="1.0" encoding="UTF-8"?>');
    expect(archived).toBe(`<?xml version="1.0" encoding="UTF-8"?>\n${manifest}`);
  });
  it('never doubles a declaration the manifest already carries', async () => {
    const declared = `<?xml version="1.0" encoding="UTF-8"?>\n${manifest}`;
    const result = await buildSubmissionArchive({
      submissionId: id,
      processingYear: 2027,
      manifestXml: declared,
      returnXml,
    });
    const zip = await JSZip.loadAsync(result.content);
    expect(await zip.file('manifest/manifest.xml')!.async('string')).toBe(declared);
  });
  it('rejects mismatched IDs and malformed or unsafe XML', async () => {
    await expect(
      buildSubmissionArchive({
        submissionId: id,
        processingYear: 2026,
        manifestXml: manifest,
        returnXml,
      }),
    ).rejects.toThrow();
    await expect(
      buildSubmissionArchive({
        submissionId: id,
        processingYear: 2027,
        manifestXml: manifest.replace(id, '0'.repeat(20)),
        returnXml,
      }),
    ).rejects.toThrow();
    await expect(
      buildSubmissionArchive({
        submissionId: id,
        processingYear: 2027,
        manifestXml: manifest,
        returnXml: '<Return>',
      }),
    ).rejects.toThrow();
    await expect(
      buildSubmissionArchive({
        submissionId: id,
        processingYear: 2027,
        manifestXml: manifest,
        returnXml:
          '<!DOCTYPE Return [<!ENTITY e SYSTEM "file:///etc/passwd">]><Return>&e;</Return>',
      }),
    ).rejects.toThrow();
  });
  it('rejects path traversal and duplicate PDF attachment names', async () => {
    const base = { submissionId: id, processingYear: 2027, manifestXml: manifest, returnXml };
    await expect(
      buildSubmissionArchive({
        ...base,
        attachments: [{ name: '../secret.pdf', content: Buffer.from('%PDF-1.7') }],
      }),
    ).rejects.toThrow();
    await expect(
      buildSubmissionArchive({
        ...base,
        attachments: [
          { name: 'note.pdf', content: Buffer.from('%PDF-1.7') },
          { name: 'NOTE.pdf', content: Buffer.from('%PDF-1.7') },
        ],
      }),
    ).rejects.toThrow();
  });
  it('creates binary MIME with CRLF separators and stored outer ZIP entries', async () => {
    const submission = await archive();
    const result = await buildIfaTransmission({
      soapEnvelopeXml: envelope,
      submissions: [submission],
      boundary: 'TestBoundary',
      envelopeContentLocation: 'Envelope1040',
    });
    const marker = Buffer.from('Content-Location: SubmissionZip\r\n\r\n');
    const start = result.content.indexOf(marker) + marker.length;
    const end = result.content.lastIndexOf(Buffer.from('\r\n\r\n\r\n--TestBoundary--'));
    const zip = await JSZip.loadAsync(result.content.subarray(start, end));
    expect(Object.keys(zip.files)).toEqual([id + '.zip']);
    expect(result.content.toString('utf8', 0, start)).toContain('\r\n\r\n--TestBoundary\r\n');
    expect(result.filename.endsWith('.mime')).toBe(true);
    expect(result.atsAccepted).toBe(false);
  });
  it('does not pack a return omitted from the SOAP transmission manifest', async () => {
    await expect(
      buildIfaTransmission({
        soapEnvelopeXml: envelope.replace(id, '0'.repeat(20)),
        submissions: [await archive()],
        envelopeContentLocation: 'Envelope1040',
      }),
    ).rejects.toThrow();
  });
  it('emits the Pub. 5446 sample layout natively (v3)', async () => {
    const submission = await archive();
    const result = await buildIfaTransmission({
      soapEnvelopeXml: envelope,
      submissions: [submission],
      envelopeContentLocation: 'Envelope1040',
    });
    const text = result.content.toString('utf8');
    expect(
      text.startsWith(
        'MIME-Version: 1.0\r\n' +
          'Content-Type: Multipart/Related; boundary="MIMEBoundary"; type="text/xml"\r\n' +
          'Content-Description: Transmission File containing one Submission.\r\n' +
          'X-eFileRoutingCode: MEF\r\n\r\n--MIMEBoundary\r\n' +
          'Content-Type: text/xml; charset=UTF-8\r\n' +
          'Content-Transfer-Encoding: 8Bit\r\n' +
          'Content-Location: Envelope1040\r\n\r\n' +
          '<?xml version="1.0" encoding="UTF-8"?>\r\n<SOAP:Envelope ',
      ),
    ).toBe(true);
    expect(text).toContain('Content-Location: SubmissionZip');
    expect(text).toContain(
      'xsi:schemaLocation="http://schemas.xmlsoap.org/soap/envelope/ ../message/SOAP.xsd http://www.irs.gov/efile ../message/efileMessageIFA.xsd"',
    );
    expect(text).toContain('<SOAP:Header>\r\n<IFATransmissionHeader>');
    expect(text.endsWith('--MIMEBoundary--')).toBe(true);
  });
  it('requires the envelope Content-Location', async () => {
    const submission = await archive();
    await expect(
      buildIfaTransmission({ soapEnvelopeXml: envelope, submissions: [submission] }),
    ).rejects.toThrow('Content-Location');
  });
  it('creates an actual export artifact and never labels local generation as IRS transmission', async () => {
    const hub = new TransmissionHub().register(new CertificationExportAdapter());
    const input = {
      id: 'test-1',
      returnId: 'return-1',
      destination: 'certification_export' as const,
      protocol: 'file_export' as const,
      payloadType: 'application/xml',
      payload: returnXml,
      idempotencyKey: 'local-test-1',
      metadata: {},
    };
    const result = await hub.transmit(input);
    expect(result.status).toBe('exported');
    expect(new TextDecoder().decode(result.artifact!.content)).toBe(returnXml);
    await expect(hub.transmit({ ...input, protocol: 'https_soap' })).rejects.toThrow();
  });
});
