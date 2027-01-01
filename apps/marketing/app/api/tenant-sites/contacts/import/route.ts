import { NextResponse, type NextRequest } from 'next/server';
import { requireWebsiteManager } from '@/lib/websites/require-website-manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Owner CSV import for the tenant contacts book.
 * POST /api/tenant-sites/contacts/import — multipart form: `file` (CSV) and
 * `websiteId`. Gated by canManageHostedWebsite for that one website (via
 * requireWebsiteManager); every inserted row is scoped to that website.
 * The CSV parser and caps follow the platform's Admin importer pattern
 * (apps/admin/app/api/admin/import/route.ts): 10 MB file cap, 25,000-row
 * cap, per-row error reporting. Recognized columns: name (or full_name, or
 * first_name + last_name), email, phone, company, notes. Rows dedupe on
 * (website, lower(email)) — against contacts already in the book and
 * against earlier rows in the same file. Imported rows land origin 'import'.
 */

const MAX_CSV_BYTES = 10 * 1024 * 1024;
const MAX_CSV_ROWS = 25_000;
const MAX_REPORTED_ERRORS = 100;
const INSERT_CHUNK = 500;

function parseCSV(content: string): Record<string, string>[] {
  const lines = content.trim().split('\n');
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase().replace(/['"]/g, ''));
  const records: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const values: string[] = [];
    let current = '';
    let inQuotes = false;
    for (const char of line) {
      if (char === '"') inQuotes = !inQuotes;
      else if (char === ',' && !inQuotes) { values.push(current.trim()); current = ''; }
      else current += char;
    }
    values.push(current.trim());
    const record: Record<string, string> = {};
    headers.forEach((header, idx) => {
      record[header] = values[idx]?.replace(/^["']|["']$/g, '') || '';
    });
    records.push(record);
  }
  return records;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: NextRequest) {
  const formData = await request.formData().catch(() => null);
  if (!formData) return NextResponse.json({ error: 'Expected a multipart form upload' }, { status: 400 });
  const websiteId = String(formData.get('websiteId') || '');
  const file = formData.get('file');
  if (!websiteId) return NextResponse.json({ error: 'websiteId is required' }, { status: 400 });
  if (!(file instanceof File)) return NextResponse.json({ error: 'A CSV file is required' }, { status: 400 });

  const gate = await requireWebsiteManager(websiteId);
  if ('error' in gate) return gate.error;
  const admin = gate.admin;

  if (file.size > MAX_CSV_BYTES) {
    return NextResponse.json(
      { error: `CSV exceeds ${Math.round(MAX_CSV_BYTES / (1024 * 1024))} MB limit` },
      { status: 413 },
    );
  }
  const content = await file.text();
  const records = parseCSV(content);
  if (records.length > MAX_CSV_ROWS) {
    return NextResponse.json(
      { error: `CSV exceeds ${MAX_CSV_ROWS.toLocaleString()} row limit (${records.length} rows parsed)` },
      { status: 413 },
    );
  }
  if (records.length === 0) {
    return NextResponse.json(
      { success: false, imported: 0, duplicates: 0, failed: 0, errors: ['No valid records found in CSV'] },
      { status: 400 },
    );
  }

  // Emails already in this website's book, for dedupe. Loaded once, in
  // pages, so a large book does not turn the import into per-row queries.
  const existingEmails = new Set<string>();
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from('tenant_site_contacts')
      .select('email')
      .eq('website_id', websiteId)
      .not('email', 'is', null)
      .range(from, from + PAGE - 1);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    for (const row of data || []) {
      if (row.email) existingEmails.add(String(row.email).toLowerCase());
    }
    if (!data || data.length < PAGE) break;
  }

  const errors: string[] = [];
  let failed = 0;
  let duplicates = 0;
  const toInsert: Record<string, unknown>[] = [];
  const seenInFile = new Set<string>();
  const reportError = (message: string) => {
    failed++;
    if (errors.length < MAX_REPORTED_ERRORS) errors.push(message);
  };

  records.forEach((record, idx) => {
    const rowNumber = idx + 2; // +1 for the header line, +1 for 1-based rows
    const name = (
      record.name ||
      record.full_name ||
      [record.first_name, record.last_name].filter(Boolean).join(' ') ||
      ''
    ).trim().slice(0, 160);
    const email = (record.email || '').trim().toLowerCase().slice(0, 240);
    const phone = (record.phone || '').trim().slice(0, 80);
    if (!name) return reportError(`Row ${rowNumber}: missing name`);
    if (!email && !phone) return reportError(`Row ${rowNumber} (${name}): give an email or a phone number`);
    if (email && !EMAIL_RE.test(email)) return reportError(`Row ${rowNumber} (${name}): invalid email "${email}"`);
    if (email) {
      if (existingEmails.has(email) || seenInFile.has(email)) {
        duplicates++;
        return;
      }
      seenInFile.add(email);
    }
    toInsert.push({
      website_id: websiteId,
      name,
      email: email || null,
      phone: phone || null,
      company: (record.company || '').trim().slice(0, 160) || null,
      notes: (record.notes || '').trim().slice(0, 2000) || null,
      origin: 'import',
      origin_detail: file.name || null,
    });
  });

  let imported = 0;
  for (let i = 0; i < toInsert.length; i += INSERT_CHUNK) {
    const chunk = toInsert.slice(i, i + INSERT_CHUNK);
    const { error } = await admin.from('tenant_site_contacts').insert(chunk);
    if (!error) {
      imported += chunk.length;
      continue;
    }
    // A chunk can fail on one bad row (or a dedupe race against the unique
    // index). Fall back to row-by-row so the good rows still land and the
    // bad ones are reported individually.
    for (const row of chunk) {
      const { error: rowError } = await admin.from('tenant_site_contacts').insert(row);
      if (!rowError) {
        imported++;
      } else if (rowError.code === '23505') {
        duplicates++;
      } else {
        reportError(`Row for ${String(row.name)}: ${rowError.message}`);
      }
    }
  }

  return NextResponse.json({
    success: failed === 0,
    imported,
    duplicates,
    failed,
    errors,
  });
}
