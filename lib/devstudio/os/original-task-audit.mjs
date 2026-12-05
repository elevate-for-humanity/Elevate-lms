import { createHash } from 'node:crypto';

function eventId(event, taskId) {
  const bytes = createHash('sha256').update(`dev-studio:original-task:v1:${event}:${taskId}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export async function ensureOriginalStudioTaskAudit(db, task) {
  // Audit the persisted original, not the caller's latest proposal. A
  // deterministic row ID closes the missing-evidence gap on a retry without
  // appending a second event or overwriting the first event's attributes.
  if (!/^[a-f0-9-]{36}$/i.test(task?.id ?? '') || !task.user_id || !task.trace_id) {
    throw new Error('STUDIO_ORIGINAL_TASK_AUDIT_IDENTITY_MISSING');
  }
  const { error } = await db.from('dev_audit_logs').upsert({
    id: eventId('create', task.id),
    actor_id: task.user_id,
    tenant_id: task.tenant_id ?? null,
    action: 'task.create',
    resource_type: 'ai_tasks',
    resource_id: task.id,
    trace_id: task.trace_id,
    metadata: { source: 'original_studio_task_binding' },
    created_at: task.created_at,
  }, { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw new Error('STUDIO_ORIGINAL_TASK_AUDIT_WRITE_FAILED');
  if (task.requires_approval === true && task.approval_status === 'pending') {
    const { error: logError } = await db.from('ai_task_logs').upsert({
      id: eventId('approval-pending', task.id),
      task_id: task.id,
      level: 'warn',
      message: 'Original Studio task is awaiting approval.',
      metadata: { source: 'original_studio_task_binding' },
      tenant_id: task.tenant_id ?? null,
      user_id: task.user_id,
    }, { onConflict: 'id', ignoreDuplicates: true });
    if (logError) throw new Error('STUDIO_ORIGINAL_TASK_APPROVAL_AUDIT_WRITE_FAILED');
  }
}
