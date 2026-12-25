// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PaidEnrollmentHandoff, readVerifiedPaymentHandoff } from '@/components/programs/PaidEnrollmentHandoff';
import { APPROVED_LEARNER_DASHBOARD_URL } from '@/lib/enrollment/paid-admission-response';
afterEach(cleanup);
const application = '/apply/student/form?program=hvac&intent=enrollment&billing_invoice_id=invoice-1';
const verified = {paid:true, application_url:application, school_registration:false, dashboard_url:APPROVED_LEARNER_DASHBOARD_URL, application_required:true};
describe('verified self-pay enrollment handoff',()=>{
  it('makes dashboard the first action and unfinished application a separate follow-up',()=>{
    const payment=readVerifiedPaymentHandoff('hvac',verified)!;
    render(<PaidEnrollmentHandoff payment={payment} onVerify={vi.fn()} />);
    const dashboard=screen.getByRole('link',{name:'Open your dashboard'});
    expect(dashboard).toHaveAttribute('href',APPROVED_LEARNER_DASHBOARD_URL);
    const followup=screen.getByRole('link',{name:'Complete your enrollment application'});
    expect(followup).toHaveAttribute('href',application);
    expect(dashboard.compareDocumentPosition(followup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/No workforce grant approval is required/)).toBeTruthy();
    expect(screen.queryByRole('button',{name:/pay|checkout/i})).toBeNull();
  });
  it('does not demand a new application when no outstanding action exists',()=>{
    render(<PaidEnrollmentHandoff payment={readVerifiedPaymentHandoff('hvac',{...verified,application_required:false})!} onVerify={vi.fn()} />);
    expect(screen.getByRole('link',{name:'Open your dashboard'})).toBeTruthy();
    expect(screen.queryByRole('link',{name:'Complete your enrollment application'})).toBeNull();
  });
  it('never announces access for pending, school, or unverified/external URLs',()=>{
    expect(readVerifiedPaymentHandoff('hvac',{...verified,paid:false})).toBeNull();
    expect(readVerifiedPaymentHandoff('hvac',{...verified,application_url:'//example.invalid'})).toBeNull();
    for(const payload of [{...verified,dashboard_url:null},{...verified,school_registration:true},{...verified,dashboard_url:'https://example.invalid'}]) {
      const payment=readVerifiedPaymentHandoff('hvac',payload)!;
      expect(payment.dashboardReady).toBe(false);
      const verify=vi.fn();
      render(<PaidEnrollmentHandoff payment={payment} onVerify={verify} />);
      expect(screen.queryByRole('link',{name:'Open your dashboard'})).toBeNull();
      expect(screen.getByText(/You do not need to pay again/)).toBeTruthy();
      fireEvent.click(screen.getByRole('button',{name:'Check dashboard access'}));
      expect(verify).toHaveBeenCalledTimes(1);
      cleanup();
    }
  });
});
