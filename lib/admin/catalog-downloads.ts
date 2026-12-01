import { PDFDocument, StandardFonts } from 'pdf-lib';
import JSZip from 'jszip';
import { PLATFORM_DEFAULTS } from '@/lib/config/platform-config';
import { catalogTrainingHours, type CatalogProgram } from './program-catalog';

const headers = [
  'ID',
  'Title',
  'Slug',
  'Category',
  'Status',
  'Tuition',
  'Duration (weeks)',
  'Training Hours',
];
export function catalogExportRows(programs: CatalogProgram[]) {
  return [
    headers,
    ...programs.map((program) => [
      program.id,
      program.title || program.name,
      program.slug,
      program.category,
      program.status,
      program.tuition,
      program.duration_weeks,
      catalogTrainingHours(program),
    ]),
  ];
}

function xml(value: unknown) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!,
  );
}
export function catalogCsv(programs: CatalogProgram[]) {
  return catalogExportRows(programs)
    .map((row) =>
      row
        .map((value) => {
          const text = String(value ?? '');
          // Spreadsheet programs must treat recorded strings as data, never formulas.
          const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
          return `"${safe.replace(/"/g, '""')}"`;
        })
        .join(','),
    )
    .join('\r\n');
}

export async function catalogXlsx(programs: CatalogProgram[]) {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  );
  zip.file(
    'xl/workbook.xml',
    '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Programs" sheetId="1" r:id="rId1"/></sheets></workbook>',
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
  );
  const rows = catalogExportRows(programs)
    .map(
      (row, index) =>
        `<row r="${index + 1}">${row
          .map((value, column) => {
            const cell = `${String.fromCharCode(65 + column)}${index + 1}`;
            return typeof value === 'number' && Number.isFinite(value)
              ? `<c r="${cell}"><v>${value}</v></c>`
              : `<c r="${cell}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
          })
          .join('')}</row>`,
    )
    .join('');
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`,
  );
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function catalogPdf(programs: CatalogProgram[], summary = false) {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  let page = document.addPage([612, 792]);
  let y = 745;
  const line = (value: string, size = 11) => {
    const text = [...value]
      .map((character) => {
        try {
          font.encodeText(character);
          return character;
        } catch {
          return '?';
        }
      })
      .join('');
    const words = text.split(/\s+/);
    let current = '';
    const draw = () => {
      if (y < 50) {
        page = document.addPage([612, 792]);
        y = 745;
      }
      page.drawText(current, { x: 48, y, size, font });
      y -= size + 6;
    };
    for (const word of words) {
      if (current && font.widthOfTextAtSize(`${current} ${word}`, size) > 510) {
        draw();
        current = word;
      } else current = current ? `${current} ${word}` : word;
    }
    if (current) draw();
  };
  line('Elevate for Humanity', 20);
  line(summary ? 'Published program catalog - summary' : 'Published program catalog', 15);
  line(`${programs.length} published programs | Generated ${new Date().toISOString()}`, 9);
  line(
    'Publication does not establish state approval. Review requirements before external submission.',
    9,
  );
  for (const program of programs) {
    y -= 12;
    line(program.title || program.name || 'Untitled program', 13);
    const hours = catalogTrainingHours(program);
    line(
      `Category: ${program.category || 'Not recorded'} | Training hours: ${hours === null ? 'Not recorded' : hours}`,
      10,
    );
    line(`Credential: ${program.credential || 'Not recorded'}`, 10);
    if (!summary)
      line(program.short_description || program.description || 'Description not recorded.', 10);
  }
  return document.save();
}

function escapeCatalogText(value: unknown): string {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!,
  );
}

export function catalogHtml(programList: CatalogProgram[], summary = false) {
  const currentDate = new Date().toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Elevate For Humanity - Program Catalog</title>
  <style>
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .page-break { page-break-before: always; }
      .no-print { display: none !important; }
    }

    * { margin: 0; padding: 0; box-sizing: border-box; }

    body {
      font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
      line-height: 1.6;
      color: #1f2937;
      background: white;
    }

    .container { max-width: 800px; margin: 0 auto; padding: 40px; }

    .header {
      text-align: center;
      padding-bottom: 30px;
      border-bottom: 3px solid #2563eb;
      margin-bottom: 40px;
    }

    .logo { font-size: 32px; font-weight: bold; color: #2563eb; margin-bottom: 10px; }
    .subtitle { font-size: 18px; color: #6b7280; }
    .date { font-size: 14px; color: #9ca3af; margin-top: 10px; }

    .toc { margin-bottom: 40px; }
    .toc h2 { font-size: 24px; margin-bottom: 20px; color: #1f2937; }
    .toc ul { list-style: none; }
    .toc li { padding: 8px 0; border-bottom: 1px solid #e5e7eb; }
    .toc a { color: #2563eb; text-decoration: none; }
    .toc a:hover { text-decoration: underline; }

    .program {
      margin-bottom: 40px;
      padding-bottom: 30px;
      border-bottom: 1px solid #e5e7eb;
    }

    .program h2 {
      font-size: 24px;
      color: #1f2937;
      margin-bottom: 15px;
      padding-bottom: 10px;
      border-bottom: 2px solid #2563eb;
    }

    .program-meta {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 15px;
      margin-bottom: 20px;
      background: #f9fafb;
      padding: 15px;
      border-radius: 8px;
    }

    .meta-item { }
    .meta-label { font-size: 12px; color: #6b7280; text-transform: uppercase; letter-spacing: 0.5px; }
    .meta-value { font-size: 14px; font-weight: 600; color: #1f2937; }
    .meta-value.highlight { color: #2563eb; }

    .program-description { margin-bottom: 20px; color: #4b5563; }

    .program-section { margin-bottom: 15px; }
    .program-section h3 { font-size: 16px; color: #1f2937; margin-bottom: 10px; }
    .program-section ul { margin-left: 20px; }
    .program-section li { margin-bottom: 5px; color: #4b5563; }

    .footer {
      text-align: center;
      padding-top: 30px;
      border-top: 1px solid #e5e7eb;
      color: #6b7280;
      font-size: 14px;
    }

    .print-btn {
      position: fixed;
      top: 20px;
      right: 20px;
      background: #2563eb;
      color: white;
      border: none;
      padding: 12px 24px;
      border-radius: 8px;
      cursor: pointer;
      font-size: 14px;
      font-weight: 600;
    }
    .print-btn:hover { background: #1d4ed8; }
  </style>
</head>
<body>
  <button class="print-btn no-print" onclick="window.print()">Print / Save as PDF</button>

  <div class="container">
    <div class="header">
      <div class="logo">ELEVATE FOR HUMANITY</div>
      <div class="subtitle">Published Program Catalog${summary ? ' — Summary' : ''}</div>
      <div class="date">Generated: ${currentDate}</div>
    </div>

    <div class="toc">
      <h2>Table of Contents</h2>
      <ul>
        ${programList
          .map(
            (p, i) => `
          <li><a href="#program-${i}">${escapeCatalogText(p.name || p.title)}</a></li>
        `,
          )
          .join('')}
      </ul>
    </div>

    <div class="page-break"></div>

    ${programList
      .map(
        (program, i) => `
      <div class="program" id="program-${i}">
        <h2>${escapeCatalogText(program.title || program.name)}</h2>
        <div class="program-meta">
          ${
            program.training_hours
              ? `
          <div class="meta-item">
            <div class="meta-label">Clock Hours</div>
            <div class="meta-value highlight">${escapeCatalogText(program.training_hours)} hours</div>
          </div>`
              : ''
          }
          <div class="meta-item">
            <div class="meta-label">Credential</div>
            <div class="meta-value">${escapeCatalogText(program.credential || 'Not recorded')}</div>
          </div>
        </div>
        ${summary ? '' : `<div class="program-description"><p>${escapeCatalogText(program.short_description || program.description)}</p></div>`}
      </div>
      ${(i + 1) % 2 === 0 ? '<div class="page-break"></div>' : ''}
    `,
      )
      .join('')}

    <div class="footer">
      <p><strong>Elevate For Humanity</strong></p>
      <p>Indianapolis, Indiana | ${PLATFORM_DEFAULTS.supportPhone}</p>
      <p>${PLATFORM_DEFAULTS.canonicalDomain}</p>
      <p style="margin-top: 10px; font-size: 12px;">
        This catalog is for informational purposes. Program details subject to change.
        Contact us for the most current information.
      </p>
    </div>
  </div>
</body>
</html>
  `;
}
