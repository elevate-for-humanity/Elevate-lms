import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProgramHolderDocumentUpload } from '@/components/program-holder/ProgramHolderDocumentUpload';

const workspace = fs.readFileSync(
  path.resolve('components/program-holder/ProgramHolderWorkspaceView.tsx'),
  'utf8',
);
const upload = fs.readFileSync(
  path.resolve('components/program-holder/ProgramHolderDocumentUpload.tsx'),
  'utf8',
);
const inbound = fs.readFileSync(
  path.resolve('apps/lms/app/api/webhooks/sendgrid-inbound/route.ts'),
  'utf8',
);
const paris = fs.readFileSync(path.resolve('supabase/functions/paris-response/index.ts'), 'utf8');
const holderMou = fs.readFileSync(
  path.resolve('apps/lms/app/program-holder/sign-mou/page.tsx'),
  'utf8',
);
const holderOnboarding = fs.readFileSync(
  path.resolve('apps/lms/app/program-holder/onboarding/page.tsx'),
  'utf8',
);

describe('portal routing and PARIS inbound email', () => {
  it('uses real portal routes and does not link to the removed report form', () => {
    expect(workspace).not.toContain('/program-holder/reports/new');
    expect(workspace).toContain('/program-holder/documents');
    expect(workspace).toContain('/program-holder/sign-mou');
  });

  it('sends ineligible Program Holder sessions to the real Marketing application', () => {
    const applicationUrl = '`${siteUrls.apply}/program-holder?status=pending`';
    const holderGuard = fs.readFileSync(path.resolve('lib/auth/require-program-holder.ts'), 'utf8');
    expect(holderGuard).toContain(applicationUrl);
    expect(holderGuard).toContain("from '@/lib/utils/site-urls'");
    expect(holderMou).toContain('allowPendingApproval: true');
    expect(holderMou).toContain('!approvalReady');
    expect(holderMou).toContain('Boolean(holder.approved_at)');
    expect(holderOnboarding).toContain('allowPendingApproval: true');
    expect(holderOnboarding).toContain('Program Holder approval pending');
    expect(holderOnboarding).not.toContain('/program-holder/dashboard?onboarding=pending-approval');
    expect(holderMou).not.toContain("redirect('/apply/program-holder?status=pending')");
    expect(holderOnboarding).not.toContain("redirect('/apply/program-holder?status=pending')");
  });

  it('shows HVAC uploads only when HVAC is assigned', () => {
    const hvac = renderToStaticMarkup(createElement(ProgramHolderDocumentUpload, { isHvac: true }));
    const other = renderToStaticMarkup(createElement(ProgramHolderDocumentUpload, { isHvac: false }));
    expect(hvac).toContain('value="epa_608"');
    expect(hvac).toContain('value="hvac_training_plan"');
    expect(other).not.toContain('value="epa_608"');
    expect(other).not.toContain('value="hvac_training_plan"');
    expect(other).toContain('value="training_plan"');
  });

  it('preserves the account-specific insurance exemption in actual upload choices', () => {
    const required = renderToStaticMarkup(createElement(ProgramHolderDocumentUpload, { insuranceRequired: true }));
    const exempt = renderToStaticMarkup(createElement(ProgramHolderDocumentUpload, { insuranceRequired: false }));
    expect(required).toContain('value="insurance"');
    expect(exempt).not.toContain('value="insurance"');
  });

  it('connects inbound applicant replies to PARIS without self-reply loops', () => {
    expect(inbound).toContain('respondToParisMail(parsed)');
    const filters = fs.readFileSync(path.resolve('lib/email/mail-filters.ts'), 'utf8');
    expect(filters).toContain('canParisRespond');
    expect(filters).toContain('isAutomatedMail(sender');
    expect(paris).toContain('getSignupUrl(app.program_interest)');
    expect(paris).toContain('Continue ${programName} signup');
  });
});
