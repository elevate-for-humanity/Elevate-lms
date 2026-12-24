export type BillingPlanType = 'full' | 'payment-plan';

export interface BillingConfig {
  programId: string;
  label: string;
  defaultPlan: BillingPlanType;
  notes?: string;
}

export const billingConfigs: BillingConfig[] = [
  {
    programId: 'prog-cna',
    label: 'CNA Training',
    defaultPlan: 'payment-plan',
    notes:
      'CNA: tuition-based with potential employer sponsorship and payment plans. Not state-funded in your notes.',
  },
  {
    programId: 'prog-barber',
    label: 'Barber Apprenticeship',
    defaultPlan: 'payment-plan',
    notes: 'Apprenticeship with low tuition; many costs covered by employer and philanthropy.',
  },
  {
    programId: 'prog-tax-vita',
    label: 'Tax & VITA Track',
    defaultPlan: 'full',
    notes:
      'Typically grant-funded with no tuition. Use QuickBooks invoicing only for optional add-ons or advanced courses.',
  },
  {
    programId: 'prog-hvac',
    label: 'HVAC Technician Pathway',
    defaultPlan: 'payment-plan',
    notes:
      'Strong candidate for WRG/WIOA + employer sponsorship; QuickBooks invoicing used for any remaining tuition.',
  },
  {
    programId: 'prog-cdl',
    label: 'CDL Training Pathway',
    defaultPlan: 'payment-plan',
    notes: 'Carriers may sponsor; QuickBooks invoicing can support self-pay or gap coverage.',
  },
];
