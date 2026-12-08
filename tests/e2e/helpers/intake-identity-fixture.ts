import { createHash, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import type { Page, Response } from '@playwright/test';
import { assertIsolatedDocumentTarget } from './apprentice-synthetic-documents';

const QA_ORIGIN = 'https://isdgjcdabhxxozarmxta.supabase.co';
const PROGRAM = 'hvac-technician';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function createIntakeIdentityFixture(page: Page) {
  const runId = process.env.QA_PORTAL_E2E_RUN_ID;
  const email = `e2e-${runId}-${randomUUID()}@qa.invalid`;
  assertIsolatedDocumentTarget({ appUrl: page.url(), databaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL, email, runId });
  const origin = new URL(page.url()).origin;
  const configUrl = origin + '/api/public/supabase-config';
  const config = await page.request.get(configUrl, { maxRedirects: 0, headers: { 'Cache-Control': 'no-cache' } });
  if (!config.ok() || config.url() !== configUrl || (await config.json()).url?.replace(/\/$/, '') !== QA_ORIGIN) {
    throw new Error('The local server did not identify the isolated QA database');
  }
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Isolated intake cleanup authority is required before uploading');
  const db = createClient(QA_ORIGIN, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const metadata = { normalized_email: email, program_slug: PROGRAM };
  const digest = createHash('sha256').update(`${email}|${PROGRAM}`).digest('hex').slice(0, 24);
  const folder = `pending-applications/${digest}/identity`;
  const namePattern = /^(front|back|selfie)-\d+-[0-9a-f-]{36}-(front|back|selfie)\.png$/;
  const records = () => db.from('documents').select('id,user_id,application_id,file_path,metadata,document_type,file_name').contains('metadata', metadata);
  const applications = () => db.from('applications').select('id,user_id').eq('email', email).eq('program_interest', PROGRAM);
  async function files() {
    const { data, error } = await db.storage.from('documents').list(folder, { limit: 10 });
    if (error || !data || data.length > 3) throw new Error('Cannot verify the isolated intake storage scope');
    return data.map(file => {
      const match = namePattern.exec(file.name);
      if (!match || match[1] !== match[2]) throw new Error('Unexpected file inside the isolated intake folder');
      return `${folder}/${file.name}`;
    });
  }
  const [beforeApps, beforeDocs, beforeFiles] = await Promise.all([applications(), records(), files()]);
  if (beforeApps.error || beforeDocs.error || beforeApps.data?.length || beforeDocs.data?.length || beforeFiles.length) {
    throw new Error('Intake fixtures must start with a verified empty run-specific scope');
  }
  const uploadResponses: Response[] = [];
  const collect = (response: Response) => {
    if (response.url() === origin + '/api/applications/identity-document' && response.request().method() === 'POST') uploadResponses.push(response);
  };
  page.on('response', collect);

  return {
    email,
    async uploadIds() {
      if (uploadResponses.length !== 3) throw new Error('Expected all three identity upload receipts');
      return Promise.all(uploadResponses.map(async response => {
        const body = await response.json();
        if (!response.ok() || body.ok !== true || !UUID.test(body.documentId) || body.linkedApplicationId != null) {
          throw new Error('Invalid identity upload receipt');
        }
        return body.documentId as string;
      }));
    },
    async cleanup() {
      page.off('response', collect);
      const [apps, docs, paths] = await Promise.all([applications(), records(), files()]);
      if (apps.error || docs.error || !apps.data || !docs.data || apps.data.length > 1 || docs.data.length > 3) {
        throw new Error('Cannot establish ownership of the isolated intake');
      }
      const app = apps.data[0];
      if (app && !UUID.test(app.id)) throw new Error('Unexpected synthetic application identity');
      if (app?.user_id) {
        const auth = await db.auth.admin.getUserById(app.user_id);
        if (auth.error || auth.data.user?.email !== email) throw new Error('Intake user ownership could not be verified');
      }
      const labels: Record<string,string> = { front: 'government-id-front', back: 'government-id-back', selfie: 'identity-selfie' };
      for (const doc of docs.data) {
        const part = doc.metadata?.identity_part;
        if (!UUID.test(doc.id) || doc.document_type !== 'photo_id' || !Object.hasOwn(labels, part) ||
            doc.file_name !== labels[part] || typeof doc.file_path !== 'string' ||
            !doc.file_path.startsWith(folder + '/' + part + '-') ||
            !namePattern.test(doc.file_path.slice(folder.length + 1)) ||
            (doc.application_id != null && doc.application_id !== app?.id) ||
            (doc.user_id != null && doc.user_id !== app?.user_id)) {
          throw new Error('Refusing to remove an identity document outside this run');
        }
      }
      if (paths.length) {
        const removed = await db.storage.from('documents').remove(paths);
        if (removed.error || (await files()).length) throw new Error('Isolated intake storage cleanup failed');
      }
      for (const doc of docs.data) {
        const removed = await db.from('documents').delete().eq('id', doc.id).eq('file_path', doc.file_path).contains('metadata', metadata);
        if (removed.error) throw new Error('Isolated intake document cleanup failed');
      }
      if (app) {
        const removed = await db.from('applications').delete().eq('id', app.id).eq('email', email).eq('program_interest', PROGRAM);
        if (removed.error) throw new Error('Isolated application cleanup failed');
        if (app.user_id) {
          const removedUser = await db.auth.admin.deleteUser(app.user_id);
          if (removedUser.error) throw new Error('Isolated intake account cleanup failed');
          const checked = await db.auth.admin.getUserById(app.user_id);
          if (checked.data.user || !checked.error || checked.error.status !== 404) throw new Error('Isolated intake account deletion was not verified');
        }
      }
      const [leftApps, leftDocs, leftFiles] = await Promise.all([applications(), records(), files()]);
      if (leftApps.error || leftDocs.error || leftApps.data?.length || leftDocs.data?.length || leftFiles.length) {
        throw new Error('Isolated intake cleanup was not verified');
      }
    },
  };
}
