import { expect, it, vi, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
const canonical = vi.hoisted(() => vi.fn());
vi.mock('@/apps/marketing/app/api/applications/route', () => ({ POST: canonical }));
import { POST } from '@/apps/marketing/app/api/schools/mesmerized-by-beauty/apply/route';
import Form from '@/apps/marketing/app/schools/mesmerized-by-beauty/MesmerizedApplyForm';

// A hook must not return the callable mock: Vitest treats it as teardown.
beforeEach(() => { canonical.mockReset(); });
const applicant = {
  firstName: 'Test', lastName: 'Applicant', email: 'test@example.org', phone: '3175550100',
  city: 'Indianapolis', zip: '46201', programInterest: 'barber-apprenticeship', fundingSource: 'self-pay',
  priorExperience: 'Experience', notes: 'Contact admissions',
};
function request(body: unknown) {
  return new Request('http://localhost/api/schools/mesmerized-by-beauty/apply', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', origin: 'https://www.elevateforhumanity.org', 'x-idempotency-key': 'legacy-request-123'},
    body: JSON.stringify(body),
  });
}

it('retains the barber program in the legacy application form', () => {
  render(<Form />);
  expect(screen.getByRole('option', {name: 'Barber Apprenticeship'})).toHaveValue('barber-apprenticeship');
  cleanup();
});

it('forwards applications once to canonical admissions without suspended partner assignment', async () => {
  canonical.mockImplementation(async (req: Request) => {
    expect(req.headers.get('origin')).toBe('https://www.elevateforhumanity.org');
    expect(req.headers.get('x-idempotency-key')).toBe('legacy-request-123');
    expect(await req.json()).toEqual({
      firstName: applicant.firstName, lastName: applicant.lastName, email: applicant.email, phone: applicant.phone,
      city: applicant.city, zip: applicant.zip, program: applicant.programInterest, fundingType: applicant.fundingSource,
      supportNeeds: 'Experience\nContact admissions',
    });
    return Response.json({ok: true, id: 'application-id'}, {status: 201});
  });
  const response = await POST(request({...applicant, partnerId: 'suspended', program_holder_id: 'suspended', billingInvoiceId: 'untrusted', applicationIntent: 'enrollment'}));
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ok: true, id: 'application-id'});
  expect(canonical).toHaveBeenCalledOnce();
});

it('preserves canonical duplicate/contact-verification response without a second submission', async () => {
  canonical.mockResolvedValue(Response.json({error: 'Contact verification required'}, {status: 409}));
  const response = await POST(request(applicant));
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({error: 'Contact verification required'});
  expect(canonical).toHaveBeenCalledOnce();
});

it('rejects invalid payloads before calling admissions', async () => {
  expect((await POST(request(null))).status).toBe(400);
  expect(canonical).not.toHaveBeenCalled();
});
