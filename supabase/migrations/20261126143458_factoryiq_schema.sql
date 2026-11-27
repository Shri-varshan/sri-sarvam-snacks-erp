/*
# FactoryIQ - core schema (order-to-audit system)

1. Purpose
   Create the master data, transaction and ledger tables for a small food
   manufacturer: sales loop (orders -> invoices -> dispatch -> payments) and
   production loop (purchases -> BOM production runs -> finished goods), both
   meeting at an append-only stock ledger.

2. New Tables
- `app_users`        : profiles for the 5 roles (salesman, admin, production, auditor, owner), linked to Supabase auth users.
- `settings`         : singleton company settings (name, GSTIN, home state, variance tolerance %).
- `items`            : stockable items (raw, packaging, finished) with base unit, HSN, GST rate, reorder level and running weighted-average cost.
- `products`         : sellable SKUs (pack size) pointing at a finished item, with selling price, HSN, GST rate and carton size.
- `recipes`          : BOM header per product (batch output quantity + unit).
- `recipe_lines`     : BOM lines: item, quantity per batch.
- `suppliers`, `customers` : trading partners; customers carry GSTIN + state code (place of supply).
- `purchases` / `purchase_lines`   : raw + packaging material receipts.
- `orders` / `order_lines`         : salesman orders (idempotency key, status, version for optimistic locking).
- `invoices` / `invoice_lines`     : GST tax invoices with taxable value and CGST/SGST/IGST split.
- `dispatches` / `dispatch_lines`  : dispatches against invoices (reduce finished stock).
- `payments`                       : collections against invoices.
- `production_runs` / `production_run_lines` : production runs with planned vs actual consumption and variance.
- `stock_movements`  : THE append-only ledger; every signed quantity movement with type, valuation rate and source document.
- `counters`         : per-financial-year invoice number counter (row-locked allocation).
- `audit_log`        : who did what, when, with before/after details.

3. Security
- RLS enabled on every table.
- All policies scoped `TO authenticated` (the app requires sign-in).
- Reads are allowed to any authenticated user of the factory (single-factory tenancy); business-role rules are enforced inside SECURITY DEFINER functions that write on the user's behalf.
- The ledger is append-only: UPDATE/DELETE is not granted to any role.

4. Notes
- Quantities are NUMERIC(14,3), money NUMERIC(14,2) - never floats.
- Every stock movement references its source document via source_type + source_id.
*/

-- ============ PROFILES / SETTINGS ============
create table if not exists app_users (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  full_name text not null,
  role text not null check (role in ('salesman','admin','production','auditor','owner'))
);

create table if not exists settings (
  id int primary key default 1 check (id = 1),
  company_name text not null default 'Sri Sarvam Snacks',
  gstin text not null default '33AABCS1429B1ZX',
  state_code text not null default '33',
  variance_tolerance_pct numeric(5,2) not null default 3.00,
  check (id = 1)
);

-- ============ ITEMS / PRODUCTS / BOM ============
create table if not exists items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  type text not null check (type in ('raw','packaging','finished')),
  base_unit text not null check (base_unit in ('kg','g','l','ml','pcs','packet')),
  hsn text,
  gst_rate numeric(5,2) not null default 5.00,
  reorder_level numeric(14,3) not null default 0,
  avg_cost numeric(14,4) not null default 0,
  created_at timestamptz not null default now(),
  unique (name, type)
);

create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  item_id uuid not null references items(id),
  pack_size text,
  selling_price numeric(14,2) not null,
  gst_rate numeric(5,2) not null default 5.00,
  hsn text not null default '21069099',
  carton_size int not null default 20,
  active boolean not null default true
);

create table if not exists recipes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id),
  name text not null,
  batch_output_qty numeric(14,3) not null,
  output_unit text not null default 'packet'
);

create table if not exists recipe_lines (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references recipes(id) on delete cascade,
  item_id uuid not null references items(id),
  qty_per_batch numeric(14,3) not null
);

-- ============ TRADING PARTNERS ============
create table if not exists suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  gstin text,
  phone text
);

create table if not exists customers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  type text not null check (type in ('retailer','distributor')),
  gstin text,
  state_code text not null default '33',
  phone text
);

-- ============ PURCHASES ============
create table if not exists purchases (
  id uuid primary key default gen_random_uuid(),
  purchase_date date not null default current_date,
  supplier_id uuid references suppliers(id),
  bill_no text,
  notes text,
  total_amount numeric(14,2) not null default 0,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists purchase_lines (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references purchases(id) on delete cascade,
  item_id uuid not null references items(id),
  qty numeric(14,3) not null,
  rate numeric(14,2) not null,
  amount numeric(14,2) not null
);

-- ============ ORDERS ============
create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text unique,
  salesman_id uuid not null references app_users(id),
  customer_id uuid not null references customers(id),
  status text not null default 'submitted'
    check (status in ('submitted','approved','rejected','invoiced','dispatched')),
  version int not null default 1,
  notes text,
  rejection_reason text,
  created_at timestamptz not null default now()
);

create table if not exists order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders(id) on delete cascade,
  product_id uuid not null references products(id),
  qty numeric(14,3) not null,
  rate numeric(14,2) not null
);

-- ============ INVOICES ============
create table if not exists invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_no text unique not null,
  fy text not null,
  order_id uuid references orders(id),
  customer_id uuid not null references customers(id),
  place_of_supply text not null,
  taxable numeric(14,2) not null,
  cgst numeric(14,2) not null default 0,
  sgst numeric(14,2) not null default 0,
  igst numeric(14,2) not null default 0,
  total numeric(14,2) not null,
  status text not null default 'issued' check (status in ('issued','dispatched','cancelled')),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id) on delete cascade,
  product_id uuid not null references products(id),
  hsn text not null,
  qty numeric(14,3) not null,
  rate numeric(14,2) not null,
  taxable numeric(14,2) not null,
  cgst numeric(14,2) not null default 0,
  sgst numeric(14,2) not null default 0,
  igst numeric(14,2) not null default 0
);

-- ============ DISPATCH ============
create table if not exists dispatches (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id),
  dispatch_date date not null default current_date,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists dispatch_lines (
  id uuid primary key default gen_random_uuid(),
  dispatch_id uuid not null references dispatches(id) on delete cascade,
  product_id uuid not null references products(id),
  qty numeric(14,3) not null
);

-- ============ PAYMENTS ============
create table if not exists payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id),
  customer_id uuid not null references customers(id),
  amount numeric(14,2) not null,
  mode text not null default 'cash' check (mode in ('cash','upi','bank','cheque')),
  payment_date date not null default current_date,
  notes text,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);

-- ============ PRODUCTION ============
create table if not exists production_runs (
  id uuid primary key default gen_random_uuid(),
  run_no text unique not null,
  batch_no text,
  product_id uuid not null references products(id),
  recipe_id uuid not null references recipes(id),
  run_date date not null default current_date,
  expected_output numeric(14,3) not null,
  actual_good_output numeric(14,3) not null,
  damaged_packets numeric(14,3) not null default 0,
  cartons_used numeric(14,3) not null default 0,
  labour_cost numeric(14,2) not null default 0,
  power_gas_cost numeric(14,2) not null default 0,
  other_cost numeric(14,2) not null default 0,
  material_cost numeric(14,2) not null default 0,
  total_cost numeric(14,2) not null default 0,
  cost_per_packet numeric(14,2) not null default 0,
  status text not null default 'completed' check (status in ('completed','draft')),
  version int not null default 1,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);

create table if not exists production_run_lines (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references production_runs(id) on delete cascade,
  item_id uuid not null references items(id),
  planned_qty numeric(14,3) not null,
  actual_qty numeric(14,3) not null,
  variance_qty numeric(14,3) not null,
  variance_pct numeric(9,4) not null,
  flagged boolean not null default false
);

-- ============ STOCK LEDGER (append-only) ============
create table if not exists stock_movements (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references items(id),
  qty numeric(14,3) not null,
  rate numeric(14,4) not null default 0,
  movement_type text not null check (movement_type in
    ('opening','purchase','production_issue','production_receipt','sale_dispatch','adjustment','credit_note_return')),
  source_type text not null,
  source_id uuid,
  batch_no text,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now()
);

create index if not exists idx_movements_item on stock_movements(item_id, created_at);
create index if not exists idx_movements_source on stock_movements(source_type, source_id);

-- ============ COUNTERS / AUDIT ============
create table if not exists counters (
  fy text primary key,
  last_invoice int not null default 0
);

create table if not exists audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  action text not null,
  entity text not null,
  entity_id uuid,
  details jsonb,
  created_at timestamptz not null default now()
);

-- ============ RLS ============
alter table app_users enable row level security;
alter table settings enable row level security;
alter table items enable row level security;
alter table products enable row level security;
alter table recipes enable row level security;
alter table recipe_lines enable row level security;
alter table suppliers enable row level security;
alter table customers enable row level security;
alter table purchases enable row level security;
alter table purchase_lines enable row level security;
alter table orders enable row level security;
alter table order_lines enable row level security;
alter table invoices enable row level security;
alter table invoice_lines enable row level security;
alter table dispatches enable row level security;
alter table dispatch_lines enable row level security;
alter table payments enable row level security;
alter table production_runs enable row level security;
alter table production_run_lines enable row level security;
alter table stock_movements enable row level security;
alter table counters enable row level security;
alter table audit_log enable row level security;

-- Read: any signed-in factory user. Writes: through SECURITY DEFINER functions.
drop policy if exists "authenticated read app_users" on app_users;
create policy "authenticated read app_users" on app_users for select to authenticated using (true);
drop policy if exists "users insert own profile" on app_users;
create policy "users insert own profile" on app_users for insert to authenticated with check (auth.uid() = id);

drop policy if exists "authenticated read settings" on settings;
create policy "authenticated read settings" on settings for select to authenticated using (true);

-- blanket read policies for business tables
do $$ declare t text;
begin
  foreach t in array array['items','products','recipes','recipe_lines','suppliers','customers',
    'purchases','purchase_lines','orders','order_lines','invoices','invoice_lines',
    'dispatches','dispatch_lines','payments','production_runs','production_run_lines',
    'stock_movements','counters','audit_log']
  loop
    execute format('drop policy if exists "authenticated read %1$s" on %1$s;', t);
    execute format('create policy "authenticated read %1$s" on %1$s for select to authenticated using (true);', t);
  end loop;
end $$;

-- ============ GRANTS ============
grant select on all tables in schema public to authenticated;
grant insert on app_users to authenticated;
grant usage on schema public to authenticated;
