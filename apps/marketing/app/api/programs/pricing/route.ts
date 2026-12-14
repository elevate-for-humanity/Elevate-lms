// PUBLIC ROUTE: program pricing is public-facing (calculator on program pages)
import { NextRequest, NextResponse } from 'next/server';
import { installmentSchedule, programInstallmentTerms } from '@/lib/programs/installment-terms';
import { createPublicClient } from '@/lib/supabase/public';
import { safeError } from '@/lib/api/safe-error';
import { applyRateLimit } from '@/lib/api/withRateLimit';
import { getStaticProgram } from '@/data/programs/index';
import { getInitialProgramInvoiceCents } from '@/lib/programs/deposit-policy';
import { catalogTuitionDollars, isVehicleTraining } from '@/lib/programs/catalog-tuition';

export const runtime = 'nodejs';
export const revalidate = 300;

function parseMoneyToCents(value?: string | null): number {
  if (!value) return 0;
  const dollars = Number(value.replace(/[^0-9.]/g, ''));
  return Number.isFinite(dollars) && dollars > 0 ? Math.round(dollars * 100) : 0;
}

function invoicePricing(slug: string, programName: string, tuitionCents: number, source: 'programs' | 'static-program') {
  const terms = programInstallmentTerms(slug, tuitionCents);
  return {
    program_slug: slug,
    program_name: programName,
    tuition_cents: tuitionCents,
    deposit_min_cents: terms.downPaymentCents,
    deposit_default_cents: terms.downPaymentCents,
    payment_frequency: terms.cadence,
    payment_weeks: terms.installmentCount,
    stripe_deposit_url: null,
    stripe_full_url: null,
    notes: 'Review the remaining balance and invoice schedule before payment.',
    source,
  };
}

function buildStaticPricing(slug: string) {
  const program = getStaticProgram(slug);
  if (!program) return null;

  const tuitionCents = parseMoneyToCents(program.selfPayCost);
  if (!tuitionCents) return null;
  if (slug === 'hvac-technician' || isVehicleTraining(slug)) {
    // Course length in weeks is independent of the monthly invoice count.
    if (program.slug !== slug || !Number.isSafeInteger(tuitionCents)) return null;
    return invoicePricing(slug, program.title, tuitionCents, 'static-program');
  }

  const invoiceDeposit = getInitialProgramInvoiceCents(program.slug, tuitionCents);
  const paymentWeeks = Math.max(4, Math.min(52, program.durationWeeks || 12));

  return {
    program_slug: program.slug,
    program_name: program.title,
    tuition_cents: tuitionCents,
    deposit_min_cents: invoiceDeposit,
    deposit_default_cents: invoiceDeposit,
    payment_frequency: slug.includes('apprenticeship') ? installmentSchedule(slug, tuitionCents - getInitialProgramInvoiceCents(slug, tuitionCents)).cadence : 'weekly' as const,
    payment_weeks: slug === 'barber-apprenticeship' ? installmentSchedule(slug, tuitionCents - getInitialProgramInvoiceCents(slug, tuitionCents)).installmentCount : slug.includes('apprenticeship') ? 16 : paymentWeeks,
    stripe_deposit_url: null,
    stripe_full_url: null,
    notes:
      slug === 'barber-apprenticeship' ? 'Start with $600 down and weekly manual invoices. A larger down payment reduces weekly payments. Final invoice is capped to the balance.' : slug.includes('apprenticeship') ? 'Published self-pay tuition. Pay in full or four monthly invoices; review final terms before payment. BNPL requires separate provider approval when offered.' : 'Estimated self-pay schedule generated from the published program price. Final installment/BNPL terms are shown by the payment provider at checkout.',
    source: 'static-program' as const,
  };
}

export async function GET(request: NextRequest) {
  const rateLimited = await applyRateLimit(request, 'api');
  if (rateLimited) return rateLimited;

  const slug = request.nextUrl.searchParams.get('slug')?.trim();
  if (!slug) return safeError('slug is required', 400);

  try {
    const supabase = createPublicClient();
    // These programs use the same catalog and invoice terms as enrollment.
    // A historical payment link can contain a different amount or schedule.
    const invoiceProgram = slug === 'hvac-technician' || isVehicleTraining(slug);
    if (invoiceProgram || slug.includes('apprenticeship')) {
      // Bound the live lookup and retain the published static price when the
      // database is slow or temporarily unavailable. Never expose raw HTML/JSON errors.
      const lookup = supabase.from('programs')
        .select('title,price,tuition,total_cost,enrollment_state').eq('slug',slug)
        .eq('published',true).eq('is_active',true).maybeSingle();
      const { data: program, error: programError } = await Promise.race([
        Promise.resolve(lookup),
        new Promise<{ data: null; error: { message: string } }>((resolve) => {
          setTimeout(() => resolve({ data: null, error: { message: 'Pricing lookup timed out' } }), 2500);
        }),
      ]);
      // A successful filtered lookup with no row is authoritative, not an outage.
      // Never offer a static quote for a missing, unpublished, or inactive program.
      if (!programError && !program) return safeError('Pricing not found', 404);
      if (!programError && program) {
        // An authoritative closed or explicitly unpriced program is not a lookup outage.
        // Do not turn its static estimate into a confirmed enrollment quote.
        if (program.enrollment_state === 'closed') return safeError('Pricing not found', 404);
        const tuitionCents = Math.round(catalogTuitionDollars(program) * 100);
        if (invoiceProgram && Number.isSafeInteger(tuitionCents) && tuitionCents > 0) {
          return NextResponse.json(invoicePricing(slug, program.title, tuitionCents, 'programs'));
        }
        if (Number.isSafeInteger(tuitionCents) && tuitionCents > 0)
          return NextResponse.json({program_slug:slug,program_name:program.title,tuition_cents:tuitionCents,deposit_min_cents:getInitialProgramInvoiceCents(slug, tuitionCents),deposit_default_cents:getInitialProgramInvoiceCents(slug, tuitionCents),payment_frequency:installmentSchedule(slug,tuitionCents-getInitialProgramInvoiceCents(slug,tuitionCents)).cadence,payment_weeks:slug==='barber-apprenticeship'?installmentSchedule(slug,tuitionCents-getInitialProgramInvoiceCents(slug,tuitionCents)).installmentCount:16,source:'programs',notes:slug==='barber-apprenticeship'?'Start with $600 down and weekly manual invoices. A larger down payment reduces weekly payments. Final invoice is capped to the balance.':'Pay in full or a $600 deposit and three monthly invoices. Provider-approved BNPL is separate.'});
        return safeError('Pricing not found', 404);
      }
      const fallback = buildStaticPricing(slug);
      return fallback ? NextResponse.json(fallback) : safeError('Pricing not found',404);
    }

    // Prefer published catalog tuition, including programs absent from legacy pricing.
    const catalogQuery = supabase.from('programs')
      .select('title,price,tuition,total_cost,enrollment_state')
      .eq('slug', slug).eq('published', true).eq('is_active', true).maybeSingle();
    const pricingQuery = supabase
      .from('program_pricing')
      // Stripe payment-link columns are deliberately not selected: the Stripe
      // account is closed and the canonical enrollment checkout is the
      // QuickBooks invoice flow, so this display route must never hand out a
      // provider payment link (payout unification, Dec 13, 2026). The
      // response keeps the fields, always null, for contract stability.
      .select(
        'program_slug, program_name, tuition_cents, deposit_min_cents, deposit_default_cents, payment_frequency, payment_weeks, notes',
      )
      .eq('program_slug', slug)
      .eq('active', true)
      .maybeSingle();

    // Public pricing must not wait indefinitely on an unhealthy database
    // connection. Static registry pricing is the documented recovery source.
    const timeoutResult = () => new Promise<{ data: null; error: { message: string } }>((resolve) => {
      setTimeout(() => resolve({ data: null, error: { message: 'Program pricing lookup timed out' } }), 2500);
    });
    const [catalog, legacy] = await Promise.all([
      Promise.race([Promise.resolve(catalogQuery), timeoutResult()]),
      Promise.race([Promise.resolve(pricingQuery), timeoutResult()]),
    ]);
    const program = catalog.error ? null : catalog.data;
    const data = legacy.error ? null : legacy.data;
    if (program?.enrollment_state === 'closed') return safeError('Pricing not found', 404);
    const catalogTuition = program ? Math.round(catalogTuitionDollars(program) * 100) : 0;
    if (program && Number.isSafeInteger(catalogTuition) && catalogTuition > 0) {
      const deposit = getInitialProgramInvoiceCents(slug, catalogTuition);
      const matchingLegacy = data && Number(data.tuition_cents) === catalogTuition ? data : null;
      const terms = programInstallmentTerms(slug, catalogTuition);
      return NextResponse.json({
        ...matchingLegacy,
        program_slug: slug,
        program_name: program.title,
        tuition_cents: catalogTuition,
        deposit_min_cents: deposit,
        deposit_default_cents: deposit,
        legacy_deposit_min_cents: matchingLegacy?.deposit_min_cents ?? null,
        legacy_deposit_default_cents: matchingLegacy?.deposit_default_cents ?? null,
        payment_frequency: matchingLegacy?.payment_frequency ?? terms.cadence,
        payment_weeks: matchingLegacy?.payment_weeks ?? terms.installmentCount,
        stripe_deposit_url: null,
        stripe_full_url: null,
        notes: matchingLegacy?.notes ?? 'Review the remaining balance and invoice schedule before payment.',
        source: 'programs',
      });
    }

    // Do not substitute legacy tuition for an explicitly unpriced catalog row.
    if (program) return safeError('Pricing not found', 404);
    if (data) {
      const tuitionCents = Number(data.tuition_cents || 0);
      if (Number.isSafeInteger(tuitionCents) && tuitionCents > 0) {
        const deposit = getInitialProgramInvoiceCents(slug, tuitionCents);
        return NextResponse.json({
          ...data,
          deposit_min_cents: deposit,
          deposit_default_cents: deposit,
          legacy_deposit_min_cents: data.deposit_min_cents,
          legacy_deposit_default_cents: data.deposit_default_cents,
          stripe_deposit_url: null,
          stripe_full_url: null,
          source: 'program_pricing',
        });
      }
    }
  } catch {
    // Static fallback below keeps the public calculator available if Supabase is unavailable.
  }

  const fallback = buildStaticPricing(slug);
  if (!fallback) return safeError('Pricing not found', 404);
  return NextResponse.json(fallback);
}
