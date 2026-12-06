create role anon; create role authenticated; create role service_role;
create table billing_invoices(id uuid primary key, provider text, provider_invoice_id text, status text, paid_at timestamptz,
  total_cents bigint, fulfillment_type text, fulfillment_payload jsonb, currency text default 'USD');
create table store_orders(id uuid primary key, user_id uuid, status text, total_cents integer, items jsonb,
  billing_provider text, provider_invoice_id text, shipping_address jsonb, notes text, updated_at timestamptz,
  constraint store_orders_status_check check(status in ('pending','paid','shipped','delivered','cancelled','refunded')));
create table cart_items(id uuid primary key, user_id uuid, product_id uuid, quantity integer, updated_at timestamptz);
create table products(id uuid primary key, slug text, type text, category text, requires_shipping boolean, inventory_quantity integer);
create table user_entitlements(id uuid primary key default gen_random_uuid(),user_id uuid,product_id uuid,name text,description text,status text,
  entitlement_type text,granted_at timestamptz,billing_provider text,provider_payment_id text,updated_at timestamptz,revoked_at timestamptz);
create unique index entitlements_user_product on user_entitlements(user_id,product_id) where product_id is not null;
create table course_enrollments(student_id uuid,course_id uuid,status text,revoked_at timestamptz,progress integer default 0,unique(student_id,course_id));
grant select,insert,update,delete on all tables in schema public to service_role;
