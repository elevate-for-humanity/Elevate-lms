DO $$
DECLARE source text;
BEGIN
  source := pg_get_functiondef('public.apply_paid_course_builder_subscription(uuid)'::regprocedure);
  IF position('provider = ''quickbooks''' in source) = 0 OR
     position('''billing_provider'', ''quickbooks''' in source) = 0 THEN
    RAISE EXCEPTION 'Course Builder fulfillment function drifted; review before enabling PayPal delivery';
  END IF;
  source := replace(source,
    'provider = ''quickbooks''',
    'provider IN (''quickbooks'',''paypal'')');
  source := replace(source,
    '''billing_provider'', ''quickbooks''',
    '''billing_provider'', COALESCE(invoice.fulfillment_payload->>''billing_provider'',''quickbooks'')');
  EXECUTE source;
END $$;
