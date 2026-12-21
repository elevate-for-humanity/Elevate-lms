import { createHmac, timingSafeEqual } from 'node:crypto';

export function getQuickBooksWebhookVerifier(env: NodeJS.ProcessEnv = process.env): string {
  return env.QB_WEBHOOK_VERIFIER_TOKEN?.trim() || env.QUICKBOOKS_WEBHOOK_VERIFIER_TOKEN?.trim() || '';
}

export function verifyQuickBooksWebhook(rawBody: string, signature: string | null, verifier: string): boolean {
  if (!signature || !verifier) return false;
  const expected = createHmac('sha256', verifier).update(rawBody, 'utf8').digest('base64');
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

export function normalizeQuickBooksInvoiceStatus(invoice: { Balance?: number; TxnStatus?: string; EmailStatus?: string }): 'open' | 'paid' | 'void' {
  if (invoice.TxnStatus?.toLowerCase() === 'voided') return 'void';
  if (typeof invoice.Balance !== 'number' || !Number.isFinite(invoice.Balance) || invoice.Balance < 0) {
    throw new Error('A verified QuickBooks invoice balance is required.');
  }
  return invoice.Balance === 0 ? 'paid' : 'open';
}

/** Provider and ledger must describe the same explicit checkout revision. */
export function quickBooksRevisionMatches(invoice: { PrivateNote?: unknown }, payload?: Record<string, unknown> | null): boolean {
  const note = typeof invoice.PrivateNote === 'string' ? invoice.PrivateNote : '';
  const expected = payload?.checkout_revision_marker;
  if (!note.includes('checkout-revision=')) return expected == null || expected === '';
  const markers = note.match(/checkout-revision=[a-f0-9]{64}\b/g);
  return note.split('checkout-revision=').length === 2 && markers?.length === 1 && markers[0] === expected;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function quickBooksWebhookChanges(payload: unknown, realmId: string) {
  const invoices = new Set<string>();
  const payments = new Set<string>();
  function collect(entity: unknown, operation: unknown, id: unknown) {
    if (typeof id !== 'string' || !id.trim()) return;
    if (entity === 'invoice') invoices.add(id);
    if (entity === 'payment' && ['create', 'created', 'update', 'updated'].includes(String(operation))) {
      payments.add(id);
    }
  }

  if (Array.isArray(payload)) {
    for (const raw of payload) {
      const event = record(raw);
      if (!realmId || event.intuitaccountid !== realmId || typeof event.type !== 'string') continue;
      const [namespace, entity, operation, version] = event.type.split('.');
      if (namespace === 'qbo' && version === 'v1') collect(entity, operation, event.intuitentityid);
    }
  } else {
    // Legacy notifications also include a company identifier for each batch.
    const notifications = record(payload).eventNotifications;
    for (const raw of Array.isArray(notifications) ? notifications : []) {
      const notification = record(raw);
      if (!realmId || notification.realmId !== realmId) continue;
      const entities = record(notification.dataChangeEvent).entities;
      for (const item of Array.isArray(entities) ? entities : []) {
        const entity = record(item);
        collect(String(entity.name).toLowerCase(), String(entity.operation).toLowerCase(), entity.id);
      }
    }
  }
  return { invoices, payments };
}

export function invoicesLinkedToPayment(payment: unknown): string[] {
  const lines = record(payment).Line;
  const ids = new Set<string>();
  for (const line of Array.isArray(lines) ? lines : []) {
    const linked = record(line).LinkedTxn;
    for (const raw of Array.isArray(linked) ? linked : []) {
      const transaction = record(raw);
      if (transaction.TxnType === 'Invoice' && typeof transaction.TxnId === 'string') {
        ids.add(transaction.TxnId);
      }
    }
  }
  return [...ids];
}
