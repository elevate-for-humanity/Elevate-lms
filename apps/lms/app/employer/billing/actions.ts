'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireRole } from '@/lib/auth/require-role';
import { createClient } from '@/lib/supabase/server';
import { getEmployerRecord } from '@/lib/employer/employer-context';
import {
  createPartnerInvoice,
  parsePartnerLineItems,
  transitionPartnerInvoice,
  validateDueDate,
} from '@/lib/billing/partner-invoices';

function values(formData: FormData, key: string): string[] {
  return formData
    .getAll(key)
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim());
}

function value(formData: FormData, key: string): string {
  const raw = formData.get(key);
  return typeof raw === 'string' ? raw.trim() : '';
}

async function requireApprovedEmployer() {
  const { user } = await requireRole(['employer', 'sponsor']);
  const supabase = await createClient();
  const employer = await getEmployerRecord(supabase, user.id);
  if (!employer) throw new Error('Complete employer onboarding before invoicing.');
  if (!employer.approved) throw new Error('Employer approval is required before invoicing.');
  return { user, supabase, employer };
}

export async function createEmployerInvoice(formData: FormData) {
  const { user, supabase, employer } = await requireApprovedEmployer();

  const descriptions = values(formData, 'item_description');
  const quantities = values(formData, 'item_quantity');
  const amounts = values(formData, 'item_amount');
  const parsed = parsePartnerLineItems(
    descriptions.map((description, index) => ({
      description,
      quantity: quantities[index] ? Number(quantities[index]) : 1,
      unitAmount: amounts[index] ?? '',
    })),
  );
  if ('error' in parsed) throw new Error(parsed.error);

  const due = validateDueDate(value(formData, 'due_at'));
  if ('error' in due) throw new Error(due.error);

  const notes = value(formData, 'notes');
  if (notes.length > 2000) throw new Error('Notes must be 2000 characters or fewer.');

  await createPartnerInvoice(supabase, {
    kind: 'employer',
    partnerId: employer.id,
    partnerName: employer.business_name || employer.company_name || '',
    createdBy: user.id,
    lineItems: parsed.items,
    dueAt: due.dueAt,
    notes: notes || null,
  });

  revalidatePath('/employer/billing');
  redirect('/employer/billing?created=1');
}

export async function sendEmployerInvoice(formData: FormData) {
  const { supabase, employer } = await requireApprovedEmployer();
  const id = value(formData, 'invoice_id');
  if (!id) throw new Error('Invoice is required.');
  const updated = await transitionPartnerInvoice(supabase, {
    kind: 'employer',
    partnerId: employer.id,
    id,
    action: 'send',
  });
  if (!updated) throw new Error('Only a draft invoice can be sent.');
  revalidatePath('/employer/billing');
}

export async function voidEmployerInvoice(formData: FormData) {
  const { supabase, employer } = await requireApprovedEmployer();
  const id = value(formData, 'invoice_id');
  if (!id) throw new Error('Invoice is required.');
  const updated = await transitionPartnerInvoice(supabase, {
    kind: 'employer',
    partnerId: employer.id,
    id,
    action: 'void',
  });
  if (!updated) throw new Error('This invoice can no longer be voided.');
  revalidatePath('/employer/billing');
}
