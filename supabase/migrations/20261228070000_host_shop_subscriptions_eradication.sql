-- Host-shop subscription eradication (Elizabeth's ruling, Dec 28, 2026:
-- "Host shops don't pay to be a host shop. Host shops is free." and
-- "Get rid of the subscription file that's there in the tables for the
-- shop charging machine. Get rid of it.").
--
-- Census at removal time (production, Dec 28, 2026):
--   public.host_shop_subscriptions: 0 rows (never held a row);
--   no inbound foreign keys, no dependent views, no functions, no
--   triggers reference the table; its three RLS policies
--   (host_shop_subscriptions_all_admin,
--    host_shop_subscriptions_owner_access, require_privileged_aal2)
--   drop with it. billing_invoices / billing_schedules /
--   billing_fulfillment_jobs carry zero rows of fulfillment_type
--   'host_shop_subscription'.
-- The guard below re-verifies the zero-row census at apply time and
-- refuses to drop anything that holds data.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.host_shop_subscriptions) THEN
    RAISE EXCEPTION 'host_shop_subscriptions is not empty; eradication refused';
  END IF;
  IF EXISTS (SELECT 1 FROM public.billing_invoices WHERE fulfillment_type = 'host_shop_subscription') THEN
    RAISE EXCEPTION 'billing_invoices still carry host_shop_subscription rows; eradication refused';
  END IF;
  IF EXISTS (SELECT 1 FROM public.billing_schedules WHERE fulfillment_type = 'host_shop_subscription') THEN
    RAISE EXCEPTION 'billing_schedules still carry host_shop_subscription rows; eradication refused';
  END IF;
  IF EXISTS (SELECT 1 FROM public.billing_fulfillment_jobs WHERE fulfillment_type = 'host_shop_subscription') THEN
    RAISE EXCEPTION 'billing_fulfillment_jobs still carry host_shop_subscription rows; eradication refused';
  END IF;
END $$;

DROP TABLE public.host_shop_subscriptions;
