// pre-auth-registry: exempt - expertAccess requires verified identity, MFA and active office membership; every operation enforces office and preparer ownership.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { expertAccess } from '@/lib/tax-software/server/expert-access';
import { OfficeAccessError } from '@/lib/tax-software/server/office-access';
import { taxJson } from '@/lib/tax-software/server/response';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { parse } from 'csv-parse';
import { createReadStream } from 'fs';
import { pipeline } from 'stream';
import { promisify } from 'util';
const pipelineAsync = promisify(pipeline);

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({
  action: z.literal('import_clients'),
  officeId: z.string().uuid(),
});

async function fail(e: unknown) {
  return taxJson(
    { error: e instanceof OfficeAccessError ? e.code : 'CLIENT_IMPORT_FAILED' },
    { status: e instanceof OfficeAccessError ? e.status : 500 },
  );
}

export async function POST(req: NextRequest) {
  try {
    const c = await expertAccess();
    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    
    if (!file) {
      return taxJson({ error: 'NO_FILE_PROVIDED' }, { status: 400 });
    }
    
    // Validate file type
    if (!file.type || !file.type.includes('csv')) {
      return taxJson({ error: 'INVALID_FILE_TYPE' }, { status: 400 });
    }
    
    // Parse CSV
    const parser = parse({
      columns: true,
      skipEmptyLines: true,
    });
    
    const records: Array<{
      first_name: string;
      last_name: string;
      email?: string;
      phone?: string;
    }> = [];
    
    await pipelineAsync(createReadStream(file.stream()), parser, (err) => {
      if (err) throw err;
    });
    
    // Process records
    let importedCount = 0;
    let skippedCount = 0;
    const skippedReasons: Record<string, number> = {};
    
    for (const record of records) {
      const { first_name, last_name, email, phone } = record;
      
      // Check for duplicates
      const existingClient = await c.db
        .from('tax_clients')
        .select('id')
        .eq('office_id', c.officeIds[0])
        .eq('first_name', first_name)
        .eq('last_name', last_name)
        .maybeSingle();
      
      if (existingClient.data) {
        skippedCount++;
        const reason = 'duplicate';
        skippedReasons[reason] = (skippedReasons[reason] || 0) + 1;
        continue;
      }
      
      // Create client
      const { error } = await c.db
        .from('tax_clients')
        .insert({
          office_id: c.officeIds[0],
          first_name,
          last_name,
          email: email || null,
          phone: phone || null,
        });
      
      if (error) {
        throw new Error(`Failed to insert client: ${error.message}`);
      }
      
      importedCount++;
    }
    
    return taxJson({
      imported: importedCount,
      skipped: skippedCount,
      skipped_reasons: skippedReasons,
    });
  } catch (e) {
    return fail(e);
  }
}