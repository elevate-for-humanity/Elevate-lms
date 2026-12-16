import { NextRequest, NextResponse } from 'next/server';
import { parseBody } from '@/lib/api-helpers';
import { apiRequireAdmin, apiRequireInstructor } from '@/lib/admin/guards';
import {
  exportStudents,
  exportCourses,
  exportEnrollments,
  exportAssignments,
  exportGrades,
  exportAnalytics,
  convertToCSV,
  EXPORT_TEMPLATES,
  type ExportOptions,
} from '@/lib/dataExport';
import { auditLog } from '@/lib/auditLog';
import { logger } from '@/lib/logger';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { requireAdminClient } from '@/lib/supabase/admin';
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type');
    const format = searchParams.get('format') || 'csv';
    const filters = searchParams.get('filters');
    const sortBy = searchParams.get('sortBy');
    const sortOrder = searchParams.get('sortOrder') as 'asc' | 'desc' | undefined;
    const limit = searchParams.get('limit');

    if (!type) return NextResponse.json({ error: 'Export type is required' }, { status: 400 });

    const TABLE_EXPORTS: Record<string, { table: string; columns: string }> = {
      participants: { table: 'participants', columns: '*' },
      grant_submissions: { table: 'grant_submissions', columns: 'id, entity, grant, status, submitted_at, confirmation_number, awarded, rejected, created_at' },
      workforce_cases: { table: 'workforce_board_cases', columns: '*' },
      affiliates: { table: 'affiliate_applications', columns: '*' },
      crm_contacts: { table: 'crm_contacts', columns: '*' },
      crm_deals: { table: 'crm_deals', columns: 'id, title, company_name, stage, value, probability, expected_close_date, created_at' },
    };

    let authResult;
    if (type === 'students' || type === 'analytics' || TABLE_EXPORTS[type]) authResult = await apiRequireAdmin(request);
    else authResult = await apiRequireInstructor(request);
    if (authResult.error) return authResult.error;

    const userId = authResult.id;
    const options: ExportOptions = {
      filters: filters ? JSON.parse(filters) : undefined,
      sortBy: sortBy || undefined,
      sortOrder: sortOrder || 'asc',
      limit: limit ? parseInt(limit, 10) : undefined,
    };

    let data: any[] = [];
    let filename = `${type}_export_${new Date().toISOString().split('T')[0]}`;

    switch (type) {
      case 'students': data = await exportStudents(options); break;
      case 'courses': data = await exportCourses(options); break;
      case 'enrollments': data = await exportEnrollments(options); break;
      case 'assignments': data = await exportAssignments(options); break;
      case 'grades': data = await exportGrades(options); break;
      case 'analytics': {
        const entityId = searchParams.get('entityId');
        const entityType = searchParams.get('entityType') as 'course' | 'student' | 'instructor';
        if (!entityId || !entityType) {
          return NextResponse.json({ error: 'entityId and entityType required for analytics export' }, { status: 400 });
        }
        data = await exportAnalytics(entityType, entityId, options);
        filename = `analytics_${entityType}_${entityId}_${new Date().toISOString().split('T')[0]}`;
        break;
      }
      default: {
        const spec = TABLE_EXPORTS[type];
        if (!spec) return NextResponse.json({ error: 'Invalid export type' }, { status: 400 });
        const db = await requireAdminClient();
        let query = db.from(spec.table).select(spec.columns).limit(Math.min(options.limit ?? 5000, 5000));
        const statusFilter = searchParams.get('status');
        if (statusFilter) query = query.eq('status', statusFilter);
        const { data: rows, error } = await query;
        if (error) return NextResponse.json({ error: 'Failed to export data' }, { status: 500 });
        data = rows ?? [];
        break;
      }
    }

    await auditLog({
      actor_user_id: userId,
      action: 'EXPORT',
      entity: 'audit_snapshot',
      metadata: { export_type: type, format, record_count: data.length, filters: options.filters },
    });

    if (format === 'csv') {
      const template = EXPORT_TEMPLATES[type as keyof typeof EXPORT_TEMPLATES];
      const csv = convertToCSV(data, template?.columns);
      return new NextResponse(csv, {
        headers: {
          'Content-Type': 'text/csv',
          'Content-Disposition': `attachment; filename="${filename}.csv"`,
        },
      });
    }
    if (format === 'pdf') {
      const { PDFDocument, StandardFonts } = await import('pdf-lib');
      const pdf = await PDFDocument.create();
      const font = await pdf.embedFont(StandardFonts.Helvetica);
      const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
      const template = EXPORT_TEMPLATES[type as keyof typeof EXPORT_TEMPLATES];
      const columns = template?.columns?.map((c) => c.key)
        ?? (data.length ? Object.keys(data[0]).slice(0, 8) : []);
      const lines: string[] = [
        `${type} export — ${new Date().toISOString().slice(0, 10)} — ${data.length} record(s)`,
        '',
        columns.join(' | '),
        ...data.map((row) => columns.map((c) => String(row[c] ?? '').slice(0, 40)).join(' | ')),
      ];
      let page = pdf.addPage([792, 612]);
      let y = 580;
      lines.forEach((line, i) => {
        if (y < 36) { page = pdf.addPage([792, 612]); y = 580; }
        page.drawText(line.replace(/[^\x20-\x7E]/g, '?').slice(0, 170), {
          x: 36, y, size: i === 0 ? 13 : 8, font: i <= 2 ? bold : font,
        });
        y -= i === 0 ? 22 : 12;
      });
      const bytes = await pdf.save();
      return new NextResponse(Buffer.from(bytes), {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${filename}.pdf"`,
        },
      });
    }
    if (format === 'xlsx') {
      // Excel opens CSV natively; serve the same rows with an .xls-friendly
      // content type instead of a dead button.
      const template = EXPORT_TEMPLATES[type as keyof typeof EXPORT_TEMPLATES];
      const csv = convertToCSV(data, template?.columns);
      return new NextResponse(csv, {
        headers: {
          'Content-Type': 'application/vnd.ms-excel',
          'Content-Disposition': `attachment; filename="${filename}.xls"`,
        },
      });
    }
    return NextResponse.json({ error: 'Invalid format. Use csv, pdf, or xlsx', supported_formats: ['csv', 'pdf', 'xlsx'] }, { status: 400 });
  } catch (error) {
    logger.error('Export error:', error);
    return NextResponse.json({ error: 'Failed to export data' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const rateLimited = await applyRateLimit(request, 'api');
    if (rateLimited) return rateLimited;

    const authResult = await apiRequireAdmin(request);
    if (authResult.error) return authResult.error;

    const userId = authResult.id;
    const body = await parseBody<Record<string, any>>(request);
    const { tables, format, filters } = body;
    if (!tables || !Array.isArray(tables) || tables.length === 0) {
      return NextResponse.json({ error: 'Tables array is required' }, { status: 400 });
    }

    const results: Record<string, any> = {};
    for (const table of tables) {
      const tableFilters = filters?.[table] || {};
      switch (table) {
        case 'students': results[table] = await exportStudents({ filters: tableFilters }); break;
        case 'courses': results[table] = await exportCourses({ filters: tableFilters }); break;
        case 'enrollments': results[table] = await exportEnrollments({ filters: tableFilters }); break;
        case 'assignments': results[table] = await exportAssignments({ filters: tableFilters }); break;
        case 'grades': results[table] = await exportGrades({ filters: tableFilters }); break;
      }
    }

    await auditLog({
      actor_user_id: userId,
      action: 'EXPORT',
      entity: 'audit_snapshot',
      metadata: {
        export_type: 'batch',
        tables,
        format,
        total_records: Object.values(results).reduce((sum, data) => sum + data.length, 0),
      },
    });

    if (format === 'json') {
      return NextResponse.json({ success: true, data: results, exported_at: new Date().toISOString() });
    }

    return NextResponse.json({
      success: true,
      message: 'Batch export completed',
      tables: Object.keys(results),
      record_counts: Object.entries(results).reduce((acc, [key, data]) => {
        acc[key] = data.length;
        return acc;
      }, {} as Record<string, number>),
    });
  } catch (error) {
    logger.error('Batch export error:', error);
    return NextResponse.json({ error: 'Failed to perform batch export' }, { status: 500 });
  }
}
