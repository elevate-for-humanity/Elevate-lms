'use client';

export interface BnplCheckoutWidgetProps {
  amountCents: number;
  checkoutEndpoint: string;
  checkoutPayload?: Record<string, unknown>;
  onSuccess?: (sessionId: string) => void;
  onCancel?: () => void;
  filterByAmount?: boolean;
}

/** BNPL checkout is retired; buyers must use the full-payment checkout. */
export function BnplCheckoutWidget(_props: BnplCheckoutWidgetProps) {
  return (
    <p role="status" className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
      Buy Now, Pay Later is unavailable. Choose the full-payment option to continue.
    </p>
  );
}
