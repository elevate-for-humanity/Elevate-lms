DO $$
DECLARE source text;
BEGIN
  source := pg_get_functiondef('public.settle_paid_implementation_order(uuid)'::regprocedure);
  IF position('invoice.provider <> ''quickbooks''' in source) = 0 OR
     position('billing_provider = ''quickbooks''' in source) = 0 THEN
    RAISE EXCEPTION 'Implementation settlement function drifted; review before enabling PayPal delivery';
  END IF;
  source := replace(source,
    'invoice.provider <> ''quickbooks''',
    'invoice.provider NOT IN (''quickbooks'',''paypal'')');
  source := replace(source,
    'billing_provider = ''quickbooks''',
    'billing_provider = invoice.provider');
  EXECUTE source;
END $$;
