-- === 20261126143458_factoryiq_schema.sql ===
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


-- === 20261126143606_factoryiq_business_logic.sql ===
/*
# FactoryIQ - business logic functions

1. Purpose
   Server-side (SECURITY DEFINER) functions enforcing all business rules:
   ledger posting with weighted-average costing, purchases, production runs
   with planned-vs-actual variance, GST invoicing with financial-year numbering,
   dispatch, payments and idempotent order creation.

2. Functions
- `current_role_app()`          : caller's app role.
- `fn_add_stock(...)`           : append a ledger movement and update the item's weighted-average cost on receipts.
- `fn_stock_balance(item)`      : balance = SUM of ledger movements.
- `fn_record_purchase(...)`     : purchase receipt; updates weighted average cost.
- `fn_create_production_run(..)`: posts raw/packaging issues + finished receipt, computes variance vs BOM with tolerance flags, computes cost per packet.
- `fn_submit_order(...)`        : idempotent order creation (returns existing order on retry).
- `fn_approve_order(...)`       : admin approve with stock-cover check (raises shortage error).
- `fn_create_invoice(order_id)` : GST invoice: CGST+SGST for home state 33, IGST otherwise; FY invoice numbering from row-locked counter.
- `fn_record_dispatch(...)`     : finished-goods issue via ledger; partial dispatch allowed.
- `fn_record_payment(...)`      : collection against invoice; validates amount.
- `fn_reject_order(...)`        : reject with reason.

3. Security
- All functions SECURITY DEFINER; execute revoked from public/anon, granted to authenticated.
- Ledger stays append-only: no direct write grants.

4. Notes
- Quantities NUMERIC(14,3), money NUMERIC(14,2), round() half-up for numeric.
- Variance tolerance default 3% from settings.
*/

-- helper: app role of caller
create or replace function current_role_app() returns text
language sql stable security definer set search_path = public as $$
  select role from app_users where id = auth.uid();
$$;

-- ============ LEDGER CORE ============
create or replace function fn_add_stock(
  p_item uuid, p_qty numeric, p_rate numeric, p_type text,
  p_source_type text, p_source_id uuid, p_batch text default null,
  p_notes text default null
) returns void
language plpgsql security definer set search_path = public as $$
begin
  -- receipts update the running weighted average cost
  if p_qty > 0 then
    update items set avg_cost = case
      when coalesce(avg_cost,0) = 0 or b.qty_on_hand <= 0 then p_rate
      else round(((b.qty_on_hand * avg_cost + p_qty * p_rate) / (b.qty_on_hand + p_qty))::numeric, 4)
    end
    from (select coalesce(sum(qty),0) as qty_on_hand from stock_movements where item_id = p_item) b
    where items.id = p_item;
  end if;

  insert into stock_movements(item_id, qty, rate, movement_type, source_type, source_id, batch_no, notes, created_by)
  values (p_item, p_qty, p_rate, p_type, p_source_type, p_source_id, p_batch, p_notes, auth.uid());
end;
$$;

create or replace function fn_stock_balance(p_item uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(qty),0) from stock_movements where item_id = p_item;
$$;

-- ============ PURCHASE ============
create or replace function fn_record_purchase(
  p_supplier uuid, p_bill_no text, p_notes text,
  p_lines jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_purchase uuid; v_line jsonb; v_total numeric(14,2) := 0; v_item uuid; v_qty numeric; v_rate numeric; v_amount numeric(14,2);
begin
  if current_role_app() not in ('admin','production','owner') then
    raise exception 'Only admin or production staff can record purchases';
  end if;
  if p_lines is null or jsonb_array_length(p_lines) = 0 then
    raise exception 'Purchase must have at least one line';
  end if;

  insert into purchases(supplier_id, bill_no, notes) values (p_supplier, p_bill_no, p_notes) returning id into v_purchase;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_item := (v_line->>'item_id')::uuid;
    v_qty := (v_line->>'qty')::numeric;
    v_rate := (v_line->>'rate')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantity must be positive'; end if;
    if v_rate is null or v_rate < 0 then raise exception 'Rate must not be negative'; end if;
    v_amount := round(v_qty * v_rate, 2);
    v_total := v_total + v_amount;
    insert into purchase_lines(purchase_id, item_id, qty, rate, amount) values (v_purchase, v_item, v_qty, v_rate, v_amount);
    perform fn_add_stock(v_item, v_qty, v_rate, 'purchase', 'purchase', v_purchase);
  end loop;

  update purchases set total_amount = v_total where id = v_purchase;
  insert into audit_log(user_id, action, entity, entity_id, details)
    values (auth.uid(), 'create', 'purchase', v_purchase, jsonb_build_object('total', v_total));
  return v_purchase;
end;
$$;

-- ============ PRODUCTION RUN ============
create or replace function fn_create_production_run(
  p_product uuid, p_run_date date, p_actual_output numeric, p_damaged numeric,
  p_cartons numeric, p_labour numeric, p_power_gas numeric, p_other numeric,
  p_actuals jsonb,
  p_batch_no text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_recipe uuid; v_expected numeric; v_run uuid; v_line record;
  v_actual numeric; v_planned numeric; v_var_qty numeric; v_var_pct numeric; v_tolerance numeric;
  v_flagged boolean; v_material numeric(14,2) := 0; v_total numeric(14,2);
  v_fg_item uuid; v_cost_pp numeric(14,2); v_run_no text; v_seq int;
begin
  if current_role_app() not in ('admin','production','owner') then
    raise exception 'Only production staff or admin can record production runs';
  end if;
  if p_actual_output is null or p_actual_output < 0 then raise exception 'Actual output must not be negative'; end if;

  select r.id, r.batch_output_qty into v_recipe, v_expected
    from recipes r where r.product_id = p_product limit 1;
  if v_recipe is null then raise exception 'No BOM (recipe) defined for this product'; end if;
  select variance_tolerance_pct into v_tolerance from settings where id = 1;

  select coalesce(max(substring(run_no from '[0-9]+$')::int), 0) + 1 into v_seq
    from production_runs where run_no like 'RUN-' || to_char(p_run_date,'YYYY') || '-%';
  v_run_no := 'RUN-' || to_char(p_run_date,'YYYY') || '-' || lpad(v_seq::text, 4, '0');

  insert into production_runs(run_no, batch_no, product_id, recipe_id, run_date, expected_output,
      actual_good_output, damaged_packets, cartons_used, labour_cost, power_gas_cost, other_cost)
    values (v_run_no, coalesce(p_batch_no, 'BATCH-' || to_char(p_run_date,'YYYYMMDD') || '-' || lpad(v_seq::text, 3, '0')),
      p_product, v_recipe, p_run_date, v_expected, p_actual_output, coalesce(p_damaged,0), coalesce(p_cartons,0),
      coalesce(p_labour,0), coalesce(p_power_gas,0), coalesce(p_other,0))
    returning id into v_run;

  for v_line in select rl.item_id, rl.qty_per_batch from recipe_lines rl where rl.recipe_id = v_recipe loop
    v_actual := (select coalesce(sum((l->>'actual_qty')::numeric),0)
      from jsonb_array_elements(p_actuals) l where (l->>'item_id')::uuid = v_line.item_id);
    v_planned := v_line.qty_per_batch;
    v_var_qty := v_actual - v_planned;
    v_var_pct := case when v_planned = 0 then 0 else round(((v_actual - v_planned) / v_planned * 100)::numeric, 2) end;
    v_flagged := abs(v_var_pct) > v_tolerance;
    insert into production_run_lines(run_id, item_id, planned_qty, actual_qty, variance_qty, variance_pct, flagged)
      values (v_run, v_line.item_id, v_planned, v_actual, v_var_qty, v_var_pct, v_flagged);

    v_material := v_material + round(v_actual * (select avg_cost from items where id = v_line.item_id), 2);
    perform fn_add_stock(v_line.item_id, -v_actual, (select avg_cost from items where id = v_line.item_id),
      'production_issue', 'production_run', v_run);
  end loop;

  v_total := v_material + coalesce(p_labour,0) + coalesce(p_power_gas,0) + coalesce(p_other,0);
  v_cost_pp := case when p_actual_output > 0 then round(v_total / p_actual_output, 2) else 0 end;
  select item_id into v_fg_item from products where id = p_product;
  perform fn_add_stock(v_fg_item, p_actual_output, v_cost_pp, 'production_receipt', 'production_run', v_run);

  update production_runs set material_cost = v_material, total_cost = v_total, cost_per_packet = v_cost_pp
    where id = v_run;
  return v_run;
end;
$$;

-- ============ ORDERS ============
create or replace function fn_submit_order(
  p_customer uuid, p_lines jsonb, p_idempotency_key text, p_notes text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_order uuid; v_line jsonb; v_role text; v_existing uuid;
  v_prod uuid; v_qty numeric; v_rate numeric;
begin
  select id into v_existing from orders where idempotency_key = p_idempotency_key;
  if v_existing is not null then return v_existing; end if;

  v_role := current_role_app();
  if v_role not in ('salesman','admin','owner') then
    raise exception 'Only salesmen can submit orders';
  end if;

  if p_lines is null or jsonb_array_length(p_lines) = 0 then
    raise exception 'Order must have at least one line';
  end if;

  insert into orders(salesman_id, customer_id, idempotency_key, notes)
    values (auth.uid(), p_customer, p_idempotency_key, p_notes) returning id into v_order;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_prod := (v_line->>'product_id')::uuid;
    v_qty := (v_line->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantity must be positive'; end if;
    select selling_price into v_rate from products where id = v_prod;
    if v_rate is null then raise exception 'Unknown product'; end if;
    insert into order_lines(order_id, product_id, qty, rate) values (v_order, v_prod, v_qty, v_rate);
  end loop;
  return v_order;
end;
$$;

create or replace function fn_approve_order(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_status text; v_prod uuid; v_need numeric; v_have numeric; v_fg uuid; v_short numeric;
begin
  if current_role_app() not in ('admin','owner') then raise exception 'Only admin can approve orders'; end if;
  select status into v_status from orders where id = p_order for update;
  if v_status is null then raise exception 'Order not found'; end if;
  if v_status <> 'submitted' then raise exception 'Only submitted orders can be approved'; end if;

  for v_prod, v_need in select product_id, qty from order_lines where order_id = p_order loop
    select item_id into v_fg from products where id = v_prod;
    v_have := fn_stock_balance(v_fg);
    if v_have < v_need then
      v_short := v_need - v_have;
      raise exception 'Insufficient stock: need % packets, only % available. Shortage: % packets', v_need, v_have, v_short;
    end if;
  end loop;

  update orders set status='approved', version = version + 1 where id = p_order;
end;
$$;

create or replace function fn_reject_order(p_order uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if current_role_app() not in ('admin','owner') then raise exception 'Only admin can reject orders'; end if;
  update orders set status='rejected', rejection_reason = p_reason, version = version + 1
    where id = p_order and status = 'submitted';
  if not found then raise exception 'Order not found or not in submitted state'; end if;
end;
$$;

-- ============ INVOICING (GST) ============
create or replace function fn_create_invoice(p_order uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_customer uuid; v_state text; v_status text;
  v_invoice uuid; v_line record;
  v_taxable numeric(14,2) := 0; v_cgst numeric(14,2) := 0; v_sgst numeric(14,2) := 0; v_igst numeric(14,2) := 0;
  v_tax numeric(14,2); v_taxable_line numeric(14,2);
  v_fy text; v_next int; v_invoice_no text; v_month int;
  v_is_local boolean;
begin
  if current_role_app() not in ('admin','owner') then raise exception 'Only admin can raise invoices'; end if;

  select o.status, c.state_code into v_status, v_state
    from orders o join customers c on c.id = o.customer_id
    where o.id = p_order for update of o;
  if v_state is null then raise exception 'Order not found'; end if;
  if v_status not in ('approved','invoiced') then raise exception 'Order must be approved before invoicing'; end if;
  if exists (select 1 from invoices where order_id = p_order and status <> 'cancelled') then
    raise exception 'An active invoice already exists for this order';
  end if;

  select customer_id into v_customer from orders where id = p_order;

  v_month := extract(month from current_date);
  v_fy := case when v_month >= 4
    then extract(year from current_date)::text || '-' || substring((extract(year from current_date)+1)::text, 3)
    else (extract(year from current_date)-1)::text || '-' || substring(extract(year from current_date)::text, 3) end;

  insert into counters(fy, last_invoice) values (v_fy, 1)
    on conflict (fy) do update set last_invoice = counters.last_invoice + 1
    returning last_invoice into v_next;
  v_invoice_no := v_fy || '/' || lpad(v_next::text, 4, '0');

  v_is_local := (v_state = (select state_code from settings where id = 1));

  insert into invoices(invoice_no, fy, order_id, customer_id, place_of_supply, status)
    values (v_invoice_no, v_fy, p_order, v_customer, v_state, 'issued')
    returning id into v_invoice;

  for v_line in select ol.product_id, ol.qty, ol.rate, p.gst_rate, p.hsn from order_lines ol
      join products p on p.id = ol.product_id where ol.order_id = p_order loop
    v_taxable_line := round(v_line.qty * v_line.rate, 2);
    v_tax := round(v_taxable_line * v_line.gst_rate / 100, 2);
    v_taxable := v_taxable + v_taxable_line;
    if v_is_local then
      v_cgst := v_cgst + round(v_tax / 2, 2);
      v_sgst := v_sgst + round(v_tax / 2, 2);
    else
      v_igst := v_igst + v_tax;
    end if;
    insert into invoice_lines(invoice_id, product_id, hsn, qty, rate, taxable, cgst, sgst, igst)
      values (v_invoice, v_line.product_id, v_line.hsn, v_line.qty, v_line.rate, v_taxable_line,
        case when v_is_local then round(v_tax/2,2) else 0 end,
        case when v_is_local then round(v_tax/2,2) else 0 end,
        case when not v_is_local then v_tax else 0 end);
  end loop;

  update invoices set taxable = v_taxable, cgst = v_cgst, sgst = v_sgst, igst = v_igst,
      total = v_taxable + v_cgst + v_sgst + v_igst
    where id = v_invoice;
  update orders set status = 'invoiced' where id = p_order;

  insert into audit_log(user_id, action, entity, entity_id, details)
    values (auth.uid(), 'create', 'invoice', v_invoice, jsonb_build_object('invoice_no', v_invoice_no, 'order_id', p_order));
  return v_invoice;
end;
$$;

-- ============ DISPATCH ============
create or replace function fn_record_dispatch(p_invoice uuid, p_lines jsonb default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_dispatch uuid; v_inv_status text;
  v_rec record; v_prod uuid; v_inv_qty numeric; v_fg uuid;
  v_dispatched numeric; v_qty numeric; v_cost numeric;
  v_lines jsonb := p_lines;
begin
  if current_role_app() not in ('admin','owner') then raise exception 'Only admin can record dispatch'; end if;
  select status into v_inv_status from invoices where id = p_invoice for update;
  if v_inv_status is null then raise exception 'Invoice not found'; end if;
  if v_inv_status = 'cancelled' then raise exception 'Cannot dispatch a cancelled invoice'; end if;

  if v_lines is null then
    select coalesce(jsonb_agg(jsonb_build_object('product_id', il.product_id, 'qty', il.qty)), '[]'::jsonb)
      into v_lines from invoice_lines il where il.invoice_id = p_invoice;
  end if;

  insert into dispatches(invoice_id) values (p_invoice) returning id into v_dispatch;

  for v_rec in
    select (e->>'product_id')::uuid as pid, (e->>'qty')::numeric as q
    from jsonb_array_elements(v_lines) e
  loop
    select il.qty, il.product_id into v_inv_qty, v_prod
      from invoice_lines il where il.invoice_id = p_invoice and il.product_id = v_rec.pid;
    if v_inv_qty is null then raise exception 'Product % is not on this invoice', v_rec.pid; end if;
    select item_id into v_fg from products where id = v_prod;
    v_qty := v_rec.q;
    if v_qty is null or v_qty <= 0 then raise exception 'Dispatch quantity must be positive'; end if;
    v_dispatched := (select coalesce(sum(dl.qty),0) from dispatch_lines dl
      join dispatches d on d.id = dl.dispatch_id
      where d.invoice_id = p_invoice and dl.product_id = v_prod);
    if v_dispatched + v_qty > v_inv_qty then
      raise exception 'Cannot dispatch more than invoiced (invoiced %, already dispatched %)', v_inv_qty, v_dispatched;
    end if;
    v_cost := (select avg_cost from items where id = v_fg);
    perform fn_add_stock(v_fg, -v_qty, v_cost, 'sale_dispatch', 'dispatch', v_dispatch);
    insert into dispatch_lines(dispatch_id, product_id, qty) values (v_dispatch, v_prod, v_qty);
  end loop;

  update invoices set status = 'dispatched' where id = p_invoice;
  return v_dispatch;
end;
$$;

-- ============ PAYMENTS ============
create or replace function fn_record_payment(p_invoice uuid, p_amount numeric, p_mode text, p_notes text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_total numeric; v_paid numeric; v_id uuid; v_cust uuid;
begin
  if current_role_app() not in ('admin','owner') then raise exception 'Only admin can record payments'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Payment must be positive'; end if;
  select total, customer_id into v_total, v_cust from invoices where id = p_invoice;
  if v_total is null then raise exception 'Invoice not found'; end if;
  v_paid := (select coalesce(sum(amount),0) from payments where invoice_id = p_invoice);
  if v_paid + p_amount > v_total then
    raise exception 'Payment exceeds invoice total (total %, already received %)', v_total, v_paid;
  end if;
  insert into payments(invoice_id, customer_id, amount, mode, notes) values (p_invoice, v_cust, round(p_amount,2), p_mode, p_notes)
    returning id into v_id;
  return v_id;
end;
$$;

-- ============ INTEGRITY ============
create or replace function fn_ledger_integrity() returns table(item_name text, balance numeric)
language sql security definer set search_path = public as $$
  select i.name, coalesce(sum(m.qty),0) from items i
  left join stock_movements m on m.item_id = i.id
  group by i.name order by i.name;
$$;

-- ============ PERMISSIONS ============
revoke execute on function current_role_app() from public, anon;
grant execute on function current_role_app() to authenticated;
revoke execute on function fn_add_stock(uuid,numeric,numeric,text,text,uuid,text,text) from public, anon;
grant execute on function fn_add_stock(uuid,numeric,numeric,text,text,uuid,text,text) to authenticated;
revoke execute on function fn_stock_balance(uuid) from public, anon;
grant execute on function fn_stock_balance(uuid) to authenticated;
revoke execute on function fn_record_purchase(uuid,text,text,jsonb) from public, anon;
grant execute on function fn_record_purchase(uuid,text,text,jsonb) to authenticated;
revoke execute on function fn_create_production_run(uuid,date,numeric,numeric,numeric,numeric,numeric,numeric,jsonb,text) from public, anon;
grant execute on function fn_create_production_run(uuid,date,numeric,numeric,numeric,numeric,numeric,numeric,jsonb,text) to authenticated;
revoke execute on function fn_submit_order(uuid,jsonb,text,text) from public, anon;
grant execute on function fn_submit_order(uuid,jsonb,text,text) to authenticated;
revoke execute on function fn_approve_order(uuid) from public, anon;
grant execute on function fn_approve_order(uuid) to authenticated;
revoke execute on function fn_reject_order(uuid,text) from public, anon;
grant execute on function fn_reject_order(uuid,text) to authenticated;
revoke execute on function fn_create_invoice(uuid) from public, anon;
grant execute on function fn_create_invoice(uuid) to authenticated;
revoke execute on function fn_record_dispatch(uuid,jsonb) from public, anon;
grant execute on function fn_record_dispatch(uuid,jsonb) to authenticated;
revoke execute on function fn_record_payment(uuid,numeric,text,text) from public, anon;
grant execute on function fn_record_payment(uuid,numeric,text,text) to authenticated;
revoke execute on function fn_ledger_integrity() from public, anon;
grant execute on function fn_ledger_integrity() to authenticated;


-- === 20261126143633_factoryiq_seed_benchmark.sql ===
/*
# FactoryIQ - benchmark seed data (section 5 of the problem statement)

1. Purpose
   Load exactly the master data required by the benchmark scenario: items,
   BOM for Murukku 200 g, opening stock via ledger entries, supplier,
   customers (Retailer A - Tamil Nadu, Distributor B - Karnataka), and five
   demo login accounts (one per role).

2. Data
- Settings row (company, GSTIN, TN state 33, 3% variance tolerance).
- Items: Flour, Cooking oil, Salt & spice mix (raw); 200 g pouch, Carton (packaging);
  Murukku 200 g (finished).
- Product "Murukku 200 g" at Rs 50, GST 5%, HSN 21069099, carton of 20.
- Recipe: 1 batch = 200 packets; 40 kg flour, 10 L oil, 1.2 kg spice,
  200 pouches, 10 cartons.
- Opening stock (ledger 'opening' entries at the given benchmark rates);
  finished goods opened at an assumed standard cost of Rs 30.00/packet
  (documented assumption).
- Supplier "SV Traders"; customers Retailer A (state 33) and Distributor B (state 29).
- Demo users in auth.users (password: factoryiq123) with profiles in app_users:
  salesman_a, salesman_b, admin, production, auditor, owner.

3. Security
- Ledger inserts run as SECURITY DEFINER in this migration context.
- auth.users rows are seeded with bcrypt-hashed passwords via crypt().
*/

insert into settings(id, company_name, gstin, state_code, variance_tolerance_pct)
values (1, 'Sri Sarvam Snacks', '33AABCS1429B1ZX', '33', 3.00)
on conflict (id) do nothing;

-- ============ ITEMS ============
insert into items(name, type, base_unit, hsn, gst_rate, reorder_level, avg_cost) values
  ('Flour', 'raw', 'kg', '1101', 5, 50, 42),
  ('Cooking oil', 'raw', 'l', '1511', 5, 10, 140),
  ('Salt and spice mix', 'raw', 'kg', '2103', 5, 2, 200),
  ('200g pouch', 'packaging', 'pcs', '3923', 18, 100, 2.50),
  ('Carton (20 packets)', 'packaging', 'pcs', '4819', 12, 10, 15),
  ('Murukku 200g', 'finished', 'packet', '21069099', 5, 40, 30)
on conflict (name, type) do nothing;

-- ============ PRODUCT + BOM ============
insert into products(name, item_id, pack_size, selling_price, gst_rate, hsn, carton_size)
select 'Murukku 200g', i.id, '200 g', 50.00, 5, '21069099', 20
from items i where i.name = 'Murukku 200g' and i.type = 'finished'
and not exists (select 1 from products p where p.name = 'Murukku 200g');

insert into recipes(product_id, name, batch_output_qty, output_unit)
select p.id, 'Murukku 200g standard batch', 200, 'packet'
from products p where p.name = 'Murukku 200g'
and not exists (select 1 from recipes r where r.product_id = p.id);

insert into recipe_lines(recipe_id, item_id, qty_per_batch)
select r.id, i.id, v.qty
from recipes r
join (values
  ('Flour', 40), ('Cooking oil', 10), ('Salt and spice mix', 1.2),
  ('200g pouch', 200), ('Carton (20 packets)', 10)
) as v(name, qty) on true
join items i on i.name = v.name
where r.name = 'Murukku 200g standard batch'
and not exists (select 1 from recipe_lines rl where rl.recipe_id = r.id and rl.item_id = i.id);

-- ============ OPENING STOCK (ledger entries) ============
do $$
declare
  r record; v_item uuid; v_fg_item uuid; v_idx int := 0; v_base timestamptz := now();
begin
  if not exists (select 1 from stock_movements where movement_type = 'opening') then
    for r in select * from (values
      ('Flour', 100, 42.00),
      ('Cooking oil', 30, 140.00),
      ('Salt and spice mix', 5, 200.00),
      ('200g pouch', 500, 2.50),
      ('Carton (20 packets)', 30, 15.00)
    ) as t(name, qty, rate)
    loop
      select id into v_item from items where name = r.name and type in ('raw','packaging');
      insert into stock_movements(item_id, qty, rate, movement_type, source_type, source_id, notes, created_by, created_at)
      values (v_item, r.qty, r.rate, 'opening', 'opening', null, 'Benchmark opening stock', null, v_base + (v_idx * interval '1 millisecond'));
      v_idx := v_idx + 1;
    end loop;

    -- finished goods opening: 50 packets at assumed standard cost 30.00
    select p.item_id into v_fg_item from products p where p.name = 'Murukku 200g';
    insert into stock_movements(item_id, qty, rate, movement_type, source_type, source_id, notes, created_by, created_at)
    values (v_fg_item, 50, 30.00, 'opening', 'opening', null, 'Benchmark opening stock (standard cost 30.00)', null, v_base + (v_idx * interval '1 millisecond'));
  end if;
end $$;

-- ============ SUPPLIER + CUSTOMERS ============
insert into suppliers(name, gstin, phone) values ('SV Traders', '33AAECS1234F1Z5', '9876500011')
on conflict do nothing;

insert into customers(name, type, gstin, state_code, phone) values
  ('Retailer A', 'retailer', '33AABCR9876K1Z2', '33', '9876500021'),
  ('Distributor B', 'distributor', '29AADCB4567L1ZP', '29', '9876500022')
on conflict do nothing;

-- ============ DEMO USERS ============
create extension if not exists pgcrypto;

do $$
declare
  u uuid;
  rec record;
begin
  perform set_config('search_path', 'public, extensions, auth', true);
  for rec in select * from (values
    ('salesman_a', 'Salesman A', 'salesman', 'salesman_a@factoryiq.test'),
    ('salesman_b', 'Salesman B', 'salesman', 'salesman_b@factoryiq.test'),
    ('admin', 'Factory Admin', 'admin', 'admin@factoryiq.test'),
    ('production', 'Production Supervisor', 'production', 'production@factoryiq.test'),
    ('auditor', 'Accountant / Auditor', 'auditor', 'auditor@factoryiq.test'),
    ('owner', 'Owner', 'owner', 'owner@factoryiq.test')
  ) as t(username, full_name, role, email)
  loop
    if not exists (select 1 from auth.users where email = rec.email) then
      u := gen_random_uuid();
      insert into auth.users(
        instance_id, id, aud, role, email, encrypted_password,
        email_confirmed_at, confirmation_token, recovery_token, email_change_token_new, email_change,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at
      )
      values (
        '00000000-0000-0000-0000-000000000000', u, 'authenticated', 'authenticated',
        rec.email, crypt('factoryiq123', gen_salt('bf')),
        now(), '', '', '', '',
        '{"provider":"email","providers":["email"]}', '{}', now(), now()
      );
      insert into auth.identities(
        id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
      )
      values (
        gen_random_uuid(), u, u::text,
        jsonb_build_object('sub', u::text, 'email', rec.email),
        'email', now(), now(), now()
      );
      insert into app_users(id, username, full_name, role) values (u, rec.username, rec.full_name, rec.role);
    end if;
  end loop;
end $$;


-- === 20261126222000_factoryiq_enhancements.sql ===
/*
# FactoryIQ - Enhancements Migration
Adds:
1. `fn_update_order(p_order, p_lines)` for admin order quantity/rate verification edits with audit logging.
*/

create or replace function fn_update_order(p_order uuid, p_lines jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_status text;
  v_line jsonb;
  v_line_id uuid;
  v_qty numeric;
  v_rate numeric;
  v_before jsonb;
begin
  if current_role_app() not in ('admin','owner') then
    raise exception 'Only admin can edit orders';
  end if;
  select status into v_status from orders where id = p_order for update;
  if v_status is null then raise exception 'Order not found'; end if;
  if v_status <> 'submitted' then
    raise exception 'Only submitted orders can be edited';
  end if;
  if p_lines is null or jsonb_array_length(p_lines) = 0 then
    raise exception 'Order must have at least one line';
  end if;

  select jsonb_agg(jsonb_build_object('id', id, 'product_id', product_id, 'qty', qty, 'rate', rate))
    into v_before from order_lines where order_id = p_order;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_line_id := (v_line->>'id')::uuid;
    v_qty := (v_line->>'qty')::numeric;
    v_rate := (v_line->>'rate')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantity must be positive'; end if;
    if v_rate is null or v_rate < 0 then raise exception 'Rate must not be negative'; end if;
    update order_lines set qty = v_qty, rate = v_rate
      where id = v_line_id and order_id = p_order;
    if not found then
      raise exception 'Order line % not found on order', v_line_id;
    end if;
  end loop;

  update orders set version = version + 1 where id = p_order;

  insert into audit_log(user_id, action, entity, entity_id, details)
    values (auth.uid(), 'update', 'order', p_order, jsonb_build_object('before', v_before, 'after', p_lines));
end;
$$;

revoke execute on function fn_update_order(uuid, jsonb) from public, anon;
grant execute on function fn_update_order(uuid, jsonb) to authenticated;

-- 2. Batch expiry dates on production_runs and stock_movements
alter table production_runs add column if not exists batch_count numeric(10,3) not null default 1;
alter table production_runs add column if not exists expiry_date date;
alter table stock_movements add column if not exists expiry_date date;

-- 3. Credit notes for invoice cancellation (audit-safe, never delete posted invoices)
create table if not exists credit_notes (
  id uuid primary key default gen_random_uuid(),
  credit_note_no text unique not null,
  invoice_id uuid not null references invoices(id),
  customer_id uuid not null references customers(id),
  reason text not null,
  total numeric(14,2) not null,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);

alter table credit_notes enable row level security;
drop policy if exists "authenticated read credit_notes" on credit_notes;
create policy "authenticated read credit_notes" on credit_notes for select to authenticated using (true);
grant select on credit_notes to authenticated;

-- 4. Enhanced fn_add_stock (with optional expiry_date) and fn_create_production_run (batch_count scaling, expiry_date, audit log)
drop function if exists fn_add_stock(uuid,numeric,numeric,text,text,uuid,text,text);

create or replace function fn_add_stock(
  p_item uuid, p_qty numeric, p_rate numeric, p_type text,
  p_source_type text, p_source_id uuid, p_batch text default null,
  p_notes text default null, p_expiry_date date default null
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_qty > 0 then
    update items set avg_cost = case
      when coalesce(avg_cost,0) = 0 or b.qty_on_hand <= 0 then p_rate
      else round(((b.qty_on_hand * avg_cost + p_qty * p_rate) / (b.qty_on_hand + p_qty))::numeric, 4)
    end
    from (select coalesce(sum(qty),0) as qty_on_hand from stock_movements where item_id = p_item) b
    where items.id = p_item;
  end if;

  insert into stock_movements(item_id, qty, rate, movement_type, source_type, source_id, batch_no, notes, expiry_date, created_by)
  values (p_item, p_qty, p_rate, p_type, p_source_type, p_source_id, p_batch, p_notes, p_expiry_date, auth.uid());
end;
$$;

revoke execute on function fn_add_stock(uuid,numeric,numeric,text,text,uuid,text,text,date) from public, anon;
grant execute on function fn_add_stock(uuid,numeric,numeric,text,text,uuid,text,text,date) to authenticated;

drop function if exists fn_create_production_run(uuid,date,numeric,numeric,numeric,numeric,numeric,numeric,jsonb,text);

create or replace function fn_create_production_run(
  p_product uuid, p_run_date date, p_actual_output numeric, p_damaged numeric,
  p_cartons numeric, p_labour numeric, p_power_gas numeric, p_other numeric,
  p_actuals jsonb,
  p_batch_no text default null,
  p_batch_count numeric default 1,
  p_expiry_date date default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_recipe uuid; v_expected numeric; v_run uuid; v_line record;
  v_actual numeric; v_planned numeric; v_var_qty numeric; v_var_pct numeric; v_tolerance numeric;
  v_flagged boolean; v_material numeric(14,2) := 0; v_total numeric(14,2);
  v_fg_item uuid; v_cost_pp numeric(14,2); v_run_no text; v_seq int;
  v_batch_no text; v_batches numeric := coalesce(p_batch_count, 1);
begin
  if current_role_app() not in ('admin','production','owner') then
    raise exception 'Only production staff or admin can record production runs';
  end if;
  if p_actual_output is null or p_actual_output < 0 then raise exception 'Actual output must not be negative'; end if;
  if v_batches <= 0 then raise exception 'Batch count must be positive'; end if;

  select r.id, r.batch_output_qty * v_batches into v_recipe, v_expected
    from recipes r where r.product_id = p_product limit 1;
  if v_recipe is null then raise exception 'No BOM (recipe) defined for this product'; end if;
  select variance_tolerance_pct into v_tolerance from settings where id = 1;

  select coalesce(max(substring(run_no from '[0-9]+$')::int), 0) + 1 into v_seq
    from production_runs where run_no like 'RUN-' || to_char(p_run_date,'YYYY') || '-%';
  v_run_no := 'RUN-' || to_char(p_run_date,'YYYY') || '-' || lpad(v_seq::text, 4, '0');
  v_batch_no := coalesce(p_batch_no, 'BATCH-' || to_char(p_run_date,'YYYYMMDD') || '-' || lpad(v_seq::text, 3, '0'));

  insert into production_runs(run_no, batch_no, batch_count, expiry_date, product_id, recipe_id, run_date, expected_output,
      actual_good_output, damaged_packets, cartons_used, labour_cost, power_gas_cost, other_cost)
    values (v_run_no, v_batch_no, v_batches, p_expiry_date,
      p_product, v_recipe, p_run_date, v_expected, p_actual_output, coalesce(p_damaged,0), coalesce(p_cartons,0),
      coalesce(p_labour,0), coalesce(p_power_gas,0), coalesce(p_other,0))
    returning id into v_run;

  for v_line in select rl.item_id, rl.qty_per_batch from recipe_lines rl where rl.recipe_id = v_recipe loop
    v_actual := (select coalesce(sum((l->>'actual_qty')::numeric),0)
      from jsonb_array_elements(p_actuals) l where (l->>'item_id')::uuid = v_line.item_id);
    v_planned := round(v_line.qty_per_batch * v_batches, 3);
    v_var_qty := v_actual - v_planned;
    v_var_pct := case when v_planned = 0 then 0 else round(((v_actual - v_planned) / v_planned * 100)::numeric, 2) end;
    v_flagged := abs(v_var_pct) > v_tolerance;
    insert into production_run_lines(run_id, item_id, planned_qty, actual_qty, variance_qty, variance_pct, flagged)
      values (v_run, v_line.item_id, v_planned, v_actual, v_var_qty, v_var_pct, v_flagged);

    v_material := v_material + round(v_actual * (select avg_cost from items where id = v_line.item_id), 2);
    perform fn_add_stock(v_line.item_id, -v_actual, (select avg_cost from items where id = v_line.item_id),
      'production_issue', 'production_run', v_run, v_batch_no);
  end loop;

  v_total := v_material + coalesce(p_labour,0) + coalesce(p_power_gas,0) + coalesce(p_other,0);
  v_cost_pp := case when p_actual_output > 0 then round(v_total / p_actual_output, 2) else 0 end;
  select item_id into v_fg_item from products where id = p_product;
  perform fn_add_stock(v_fg_item, p_actual_output, v_cost_pp, 'production_receipt', 'production_run', v_run, v_batch_no, null, p_expiry_date);

  update production_runs set material_cost = v_material, total_cost = v_total, cost_per_packet = v_cost_pp
    where id = v_run;

  insert into audit_log(user_id, action, entity, entity_id, details)
    values (auth.uid(), 'create', 'production_run', v_run,
      jsonb_build_object('run_no', v_run_no, 'batch_count', v_batches, 'good_output', p_actual_output, 'cost_per_packet', v_cost_pp));
  return v_run;
end;
$$;

revoke execute on function fn_create_production_run(uuid,date,numeric,numeric,numeric,numeric,numeric,numeric,jsonb,text,numeric,date) from public, anon;
grant execute on function fn_create_production_run(uuid,date,numeric,numeric,numeric,numeric,numeric,numeric,jsonb,text,numeric,date) to authenticated;

-- 5. Cancel invoice with Credit Note
create or replace function fn_cancel_invoice(p_invoice uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_inv record;
  v_paid numeric;
  v_cn_id uuid;
  v_cn_no text;
  v_seq int;
  v_dl record;
  v_fg uuid;
  v_cost numeric;
begin
  if current_role_app() not in ('admin','owner') then
    raise exception 'Only admin can cancel invoices';
  end if;
  select * into v_inv from invoices where id = p_invoice for update;
  if v_inv.id is null then raise exception 'Invoice not found'; end if;
  if v_inv.status = 'cancelled' then raise exception 'Invoice is already cancelled'; end if;

  select coalesce(sum(amount), 0) into v_paid from payments where invoice_id = p_invoice;
  if v_paid > 0 then
    raise exception 'Cannot cancel an invoice with recorded payments (Rs % received)', v_paid;
  end if;

  select coalesce(count(*), 0) + 1 into v_seq from credit_notes;
  v_cn_no := 'CN-' || v_inv.fy || '/' || lpad(v_seq::text, 4, '0');

  insert into credit_notes(credit_note_no, invoice_id, customer_id, reason, total)
    values (v_cn_no, v_inv.id, v_inv.customer_id, coalesce(nullif(trim(p_reason), ''), 'Cancelled via credit note'), v_inv.total)
    returning id into v_cn_id;

  -- Reverse any dispatched stock back into the ledger
  for v_dl in
    select dl.product_id, sum(dl.qty) as qty
    from dispatch_lines dl
    join dispatches d on d.id = dl.dispatch_id
    where d.invoice_id = p_invoice
    group by dl.product_id
  loop
    select item_id into v_fg from products where id = v_dl.product_id;
    select avg_cost into v_cost from items where id = v_fg;
    perform fn_add_stock(v_fg, v_dl.qty, v_cost, 'credit_note_return', 'credit_note', v_cn_id);
  end loop;

  update invoices set status = 'cancelled' where id = p_invoice;

  insert into audit_log(user_id, action, entity, entity_id, details)
    values (auth.uid(), 'cancel', 'invoice', p_invoice, jsonb_build_object('credit_note_no', v_cn_no, 'reason', p_reason));
  return v_cn_id;
end;
$$;

revoke execute on function fn_cancel_invoice(uuid,text) from public, anon;
grant execute on function fn_cancel_invoice(uuid,text) to authenticated;

-- 6. Cryptographic SHA-256 hash chain + immutability trigger on stock_movements
create extension if not exists pgcrypto;

alter table stock_movements add column if not exists prev_hash text;
alter table stock_movements add column if not exists row_hash text;

create or replace function fn_hash_stock_movement() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_prev text;
  v_payload text;
begin
  new.created_at := date_trunc('milliseconds', coalesce(new.created_at, now()));
  select row_hash into v_prev
    from stock_movements
    where row_hash is not null
    order by created_at desc, id desc
    limit 1;
  new.prev_hash := coalesce(v_prev, 'GENESIS');
  v_payload := new.prev_hash || '|' ||
    new.item_id::text || '|' ||
    to_char(round(new.qty::numeric, 3), 'FM99999999990.000') || '|' ||
    to_char(round(new.rate::numeric, 4), 'FM99999999990.0000') || '|' ||
    new.movement_type || '|' ||
    new.source_type || '|' ||
    coalesce(new.source_id::text, '') || '|' ||
    to_char(new.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  new.row_hash := encode(digest(v_payload, 'sha256'), 'hex');
  return new;
end;
$$;

drop trigger if exists trg_stock_movement_hash on stock_movements;
create trigger trg_stock_movement_hash
  before insert on stock_movements
  for each row execute function fn_hash_stock_movement();

-- Backfill any pre-trigger seeded movements before enabling the immutability trigger
drop trigger if exists trg_stock_movement_immutable on stock_movements;
do $$
declare
  rec record;
  v_prev text := 'GENESIS';
  v_payload text;
  v_hash text;
  v_ts timestamptz;
begin
  perform set_config('search_path', 'public, extensions', true);
  if exists (select 1 from stock_movements where row_hash is null) then
    for rec in select * from stock_movements order by created_at asc, id asc loop
      v_ts := date_trunc('milliseconds', rec.created_at);
      v_payload := v_prev || '|' ||
        rec.item_id::text || '|' ||
        to_char(round(rec.qty::numeric, 3), 'FM99999999990.000') || '|' ||
        to_char(round(rec.rate::numeric, 4), 'FM99999999990.0000') || '|' ||
        rec.movement_type || '|' ||
        rec.source_type || '|' ||
        coalesce(rec.source_id::text, '') || '|' ||
        to_char(v_ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
      v_hash := encode(digest(v_payload, 'sha256'), 'hex');
      update stock_movements set created_at = v_ts, prev_hash = v_prev, row_hash = v_hash where id = rec.id;
      v_prev := v_hash;
    end loop;
  end if;
end $$;

create or replace function fn_block_ledger_mutation() returns trigger
language plpgsql as $$
begin
  raise exception 'Stock ledger is append-only and cannot be modified or deleted';
end;
$$;

create trigger trg_stock_movement_immutable
  before update or delete on stock_movements
  for each row execute function fn_block_ledger_mutation();


-- === 20261127073000_factoryiq_reliability.sql ===
/*
# FactoryIQ - Reliability, Accountability & Database Hardening

1. Complete Audit Trail:
   - Log fn_submit_order, fn_approve_order, fn_reject_order, fn_record_dispatch, and fn_record_payment into audit_log.
   - Enforce append-only immutability on audit_log via trigger.
2. Raw/Packaging Stock Guard:
   - Prevent negative consumption or issuing more raw/packaging material than available in stock during fn_create_production_run.
3. Database-level Role Isolation & Integrity Constraints:
   - Restrict salesman SELECT on orders / order_lines to their own salesman_id.
   - Add positive-quantity / non-negative-rate CHECK constraints on transactional tables.
*/

-- ============ 1. IMMUTABLE AUDIT LOG ============
drop trigger if exists trg_audit_log_immutable on audit_log;
create trigger trg_audit_log_immutable
  before update or delete on audit_log
  for each row execute function fn_block_ledger_mutation();

-- ============ 2. TIGHTEN SALESMAN RLS ============
drop policy if exists "authenticated read orders" on orders;
create policy "authenticated read orders" on orders for select to authenticated
  using (current_role_app() <> 'salesman' or salesman_id = auth.uid());

drop policy if exists "authenticated read order_lines" on order_lines;
create policy "authenticated read order_lines" on order_lines for select to authenticated
  using (
    current_role_app() <> 'salesman'
    or exists (select 1 from orders o where o.id = order_lines.order_id and o.salesman_id = auth.uid())
  );

-- ============ 3. CHECK CONSTRAINTS ============
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'chk_purchase_lines_pos') then
    alter table purchase_lines add constraint chk_purchase_lines_pos check (qty > 0 and rate >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'chk_order_lines_pos') then
    alter table order_lines add constraint chk_order_lines_pos check (qty > 0 and rate >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'chk_invoice_lines_pos') then
    alter table invoice_lines add constraint chk_invoice_lines_pos check (qty > 0 and rate >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'chk_dispatch_lines_pos') then
    alter table dispatch_lines add constraint chk_dispatch_lines_pos check (qty > 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'chk_payments_pos') then
    alter table payments add constraint chk_payments_pos check (amount > 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'chk_recipe_lines_pos') then
    alter table recipe_lines add constraint chk_recipe_lines_pos check (qty_per_batch > 0);
  end if;
end $$;

-- ============ 4. COMPLETE AUDIT LOGGING & RAW STOCK GUARD ============
create or replace function fn_submit_order(
  p_customer uuid, p_lines jsonb, p_idempotency_key text, p_notes text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_order uuid; v_line jsonb; v_role text; v_existing uuid;
  v_prod uuid; v_qty numeric; v_rate numeric;
begin
  select id into v_existing from orders where idempotency_key = p_idempotency_key;
  if v_existing is not null then return v_existing; end if;

  v_role := current_role_app();
  if v_role not in ('salesman','admin','owner') then
    raise exception 'Only salesmen can submit orders';
  end if;

  if p_lines is null or jsonb_array_length(p_lines) = 0 then
    raise exception 'Order must have at least one line';
  end if;

  insert into orders(salesman_id, customer_id, idempotency_key, notes)
    values (auth.uid(), p_customer, p_idempotency_key, p_notes) returning id into v_order;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_prod := (v_line->>'product_id')::uuid;
    v_qty := (v_line->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantity must be positive'; end if;
    select selling_price into v_rate from products where id = v_prod;
    if v_rate is null then raise exception 'Unknown product'; end if;
    insert into order_lines(order_id, product_id, qty, rate) values (v_order, v_prod, v_qty, v_rate);
  end loop;

  insert into audit_log(user_id, action, entity, entity_id, details)
    values (auth.uid(), 'create', 'order', v_order, jsonb_build_object('customer_id', p_customer, 'lines', jsonb_array_length(p_lines)));
  return v_order;
end;
$$;

create or replace function fn_approve_order(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_status text; v_prod uuid; v_need numeric; v_have numeric; v_fg uuid; v_short numeric;
begin
  if current_role_app() not in ('admin','owner') then raise exception 'Only admin can approve orders'; end if;
  select status into v_status from orders where id = p_order for update;
  if v_status is null then raise exception 'Order not found'; end if;
  if v_status <> 'submitted' then raise exception 'Only submitted orders can be approved'; end if;

  for v_prod, v_need in select product_id, qty from order_lines where order_id = p_order loop
    select item_id into v_fg from products where id = v_prod;
    v_have := fn_stock_balance(v_fg);
    if v_have < v_need then
      v_short := v_need - v_have;
      raise exception 'Insufficient stock: need % packets, only % available. Shortage: % packets', v_need, v_have, v_short;
    end if;
  end loop;

  update orders set status='approved', version = version + 1 where id = p_order;

  insert into audit_log(user_id, action, entity, entity_id, details)
    values (auth.uid(), 'approve', 'order', p_order, jsonb_build_object('status', 'approved'));
end;
$$;

create or replace function fn_reject_order(p_order uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if current_role_app() not in ('admin','owner') then raise exception 'Only admin can reject orders'; end if;
  update orders set status='rejected', rejection_reason = p_reason, version = version + 1
    where id = p_order and status = 'submitted';
  if not found then raise exception 'Order not found or not in submitted state'; end if;

  insert into audit_log(user_id, action, entity, entity_id, details)
    values (auth.uid(), 'reject', 'order', p_order, jsonb_build_object('reason', p_reason));
end;
$$;

create or replace function fn_record_dispatch(p_invoice uuid, p_lines jsonb default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_dispatch uuid; v_inv_status text; v_inv_no text;
  v_rec record; v_prod uuid; v_inv_qty numeric; v_fg uuid;
  v_dispatched numeric; v_qty numeric; v_cost numeric;
  v_lines jsonb := p_lines;
begin
  if current_role_app() not in ('admin','owner') then raise exception 'Only admin can record dispatch'; end if;
  select status, invoice_no into v_inv_status, v_inv_no from invoices where id = p_invoice for update;
  if v_inv_status is null then raise exception 'Invoice not found'; end if;
  if v_inv_status = 'cancelled' then raise exception 'Cannot dispatch a cancelled invoice'; end if;

  if v_lines is null then
    select coalesce(jsonb_agg(jsonb_build_object('product_id', il.product_id, 'qty', il.qty)), '[]'::jsonb)
      into v_lines from invoice_lines il where il.invoice_id = p_invoice;
  end if;

  insert into dispatches(invoice_id) values (p_invoice) returning id into v_dispatch;

  for v_rec in
    select (e->>'product_id')::uuid as pid, (e->>'qty')::numeric as q
    from jsonb_array_elements(v_lines) e
  loop
    select il.qty, il.product_id into v_inv_qty, v_prod
      from invoice_lines il where il.invoice_id = p_invoice and il.product_id = v_rec.pid;
    if v_inv_qty is null then raise exception 'Product % is not on this invoice', v_rec.pid; end if;
    select item_id into v_fg from products where id = v_prod;
    v_qty := v_rec.q;
    if v_qty is null or v_qty <= 0 then raise exception 'Dispatch quantity must be positive'; end if;
    v_dispatched := (select coalesce(sum(dl.qty),0) from dispatch_lines dl
      join dispatches d on d.id = dl.dispatch_id
      where d.invoice_id = p_invoice and dl.product_id = v_prod);
    if v_dispatched + v_qty > v_inv_qty then
      raise exception 'Cannot dispatch more than invoiced (invoiced %, already dispatched %)', v_inv_qty, v_dispatched;
    end if;
    v_cost := (select avg_cost from items where id = v_fg);
    perform fn_add_stock(v_fg, -v_qty, v_cost, 'sale_dispatch', 'dispatch', v_dispatch);
    insert into dispatch_lines(dispatch_id, product_id, qty) values (v_dispatch, v_prod, v_qty);
  end loop;

  update invoices set status = 'dispatched' where id = p_invoice;

  insert into audit_log(user_id, action, entity, entity_id, details)
    values (auth.uid(), 'dispatch', 'invoice', p_invoice, jsonb_build_object('dispatch_id', v_dispatch, 'invoice_no', v_inv_no));
  return v_dispatch;
end;
$$;

create or replace function fn_record_payment(p_invoice uuid, p_amount numeric, p_mode text, p_notes text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_total numeric; v_paid numeric; v_id uuid; v_cust uuid; v_inv_no text;
begin
  if current_role_app() not in ('admin','owner') then raise exception 'Only admin can record payments'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Payment must be positive'; end if;
  select total, customer_id, invoice_no into v_total, v_cust, v_inv_no from invoices where id = p_invoice;
  if v_total is null then raise exception 'Invoice not found'; end if;
  v_paid := (select coalesce(sum(amount),0) from payments where invoice_id = p_invoice);
  if v_paid + p_amount > v_total then
    raise exception 'Payment exceeds invoice total (total %, already received %)', v_total, v_paid;
  end if;
  insert into payments(invoice_id, customer_id, amount, mode, notes) values (p_invoice, v_cust, round(p_amount,2), p_mode, p_notes)
    returning id into v_id;

  insert into audit_log(user_id, action, entity, entity_id, details)
    values (auth.uid(), 'create', 'payment', v_id, jsonb_build_object('invoice_no', v_inv_no, 'amount', round(p_amount,2), 'mode', p_mode));
  return v_id;
end;
$$;

create or replace function fn_create_production_run(
  p_product uuid, p_run_date date, p_actual_output numeric, p_damaged numeric,
  p_cartons numeric, p_labour numeric, p_power_gas numeric, p_other numeric,
  p_actuals jsonb,
  p_batch_no text default null,
  p_batch_count numeric default 1,
  p_expiry_date date default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_recipe uuid; v_expected numeric; v_run uuid; v_line record;
  v_actual numeric; v_planned numeric; v_var_qty numeric; v_var_pct numeric; v_tolerance numeric;
  v_flagged boolean; v_material numeric(14,2) := 0; v_total numeric(14,2);
  v_fg_item uuid; v_cost_pp numeric(14,2); v_run_no text; v_seq int;
  v_batch_no text; v_batches numeric := coalesce(p_batch_count, 1);
  v_have numeric; v_item_name text; v_item_unit text;
begin
  if current_role_app() not in ('admin','production','owner') then
    raise exception 'Only production staff or admin can record production runs';
  end if;
  if p_actual_output is null or p_actual_output < 0 then raise exception 'Actual output must not be negative'; end if;
  if v_batches <= 0 then raise exception 'Batch count must be positive'; end if;

  select r.id, r.batch_output_qty * v_batches into v_recipe, v_expected
    from recipes r where r.product_id = p_product limit 1;
  if v_recipe is null then raise exception 'No BOM (recipe) defined for this product'; end if;
  select variance_tolerance_pct into v_tolerance from settings where id = 1;

  -- Lock & validate raw/packaging stock cover before issuing
  for v_line in select rl.item_id from recipe_lines rl where rl.recipe_id = v_recipe loop
    v_actual := (select coalesce(sum((l->>'actual_qty')::numeric),0)
      from jsonb_array_elements(p_actuals) l where (l->>'item_id')::uuid = v_line.item_id);
    if v_actual < 0 then
      raise exception 'Actual material quantity must not be negative';
    end if;
    select name, base_unit into v_item_name, v_item_unit from items where id = v_line.item_id for update;
    v_have := fn_stock_balance(v_line.item_id);
    if v_have < v_actual then
      raise exception 'Insufficient raw/packaging stock for %: need % %, only % % available',
        v_item_name, v_actual, v_item_unit, v_have, v_item_unit;
    end if;
  end loop;

  select coalesce(max(substring(run_no from '[0-9]+$')::int), 0) + 1 into v_seq
    from production_runs where run_no like 'RUN-' || to_char(p_run_date,'YYYY') || '-%';
  v_run_no := 'RUN-' || to_char(p_run_date,'YYYY') || '-' || lpad(v_seq::text, 4, '0');
  v_batch_no := coalesce(p_batch_no, 'BATCH-' || to_char(p_run_date,'YYYYMMDD') || '-' || lpad(v_seq::text, 3, '0'));

  insert into production_runs(run_no, batch_no, batch_count, expiry_date, product_id, recipe_id, run_date, expected_output,
      actual_good_output, damaged_packets, cartons_used, labour_cost, power_gas_cost, other_cost)
    values (v_run_no, v_batch_no, v_batches, p_expiry_date,
      p_product, v_recipe, p_run_date, v_expected, p_actual_output, coalesce(p_damaged,0), coalesce(p_cartons,0),
      coalesce(p_labour,0), coalesce(p_power_gas,0), coalesce(p_other,0))
    returning id into v_run;

  for v_line in select rl.item_id, rl.qty_per_batch from recipe_lines rl where rl.recipe_id = v_recipe loop
    v_actual := (select coalesce(sum((l->>'actual_qty')::numeric),0)
      from jsonb_array_elements(p_actuals) l where (l->>'item_id')::uuid = v_line.item_id);
    v_planned := round(v_line.qty_per_batch * v_batches, 3);
    v_var_qty := v_actual - v_planned;
    v_var_pct := case when v_planned = 0 then 0 else round(((v_actual - v_planned) / v_planned * 100)::numeric, 2) end;
    v_flagged := abs(v_var_pct) > v_tolerance;
    insert into production_run_lines(run_id, item_id, planned_qty, actual_qty, variance_qty, variance_pct, flagged)
      values (v_run, v_line.item_id, v_planned, v_actual, v_var_qty, v_var_pct, v_flagged);

    v_material := v_material + round(v_actual * (select avg_cost from items where id = v_line.item_id), 2);
    perform fn_add_stock(v_line.item_id, -v_actual, (select avg_cost from items where id = v_line.item_id),
      'production_issue', 'production_run', v_run, v_batch_no);
  end loop;

  v_total := v_material + coalesce(p_labour,0) + coalesce(p_power_gas,0) + coalesce(p_other,0);
  v_cost_pp := case when p_actual_output > 0 then round(v_total / p_actual_output, 2) else 0 end;
  select item_id into v_fg_item from products where id = p_product;
  perform fn_add_stock(v_fg_item, p_actual_output, v_cost_pp, 'production_receipt', 'production_run', v_run, v_batch_no, null, p_expiry_date);

  update production_runs set material_cost = v_material, total_cost = v_total, cost_per_packet = v_cost_pp
    where id = v_run;

  insert into audit_log(user_id, action, entity, entity_id, details)
    values (auth.uid(), 'create', 'production_run', v_run,
      jsonb_build_object('run_no', v_run_no, 'batch_count', v_batches, 'good_output', p_actual_output, 'cost_per_packet', v_cost_pp));
  return v_run;
end;
$$;


-- === 20261127080000_sarvam_snacks_catalog.sql ===
/*
# Sri Sarvam Snacks - Real-World Snacks Catalog & Settings Management

1. Adds realistic South Indian snacks raw materials, packaging, products & BOMs:
   - Raw: Besan (Gram Flour), Raw Nendran Banana, Pure Cow Ghee, Cardamom & Jaggery Mix
   - Packaging: 500g Zip Pouch, 250g Sweet Box
   - Products + BOMs:
     - Murukku 500g (Rs 120) â€” shares Murukku raw recipe scaled 2.5x + 500g Zip Pouch
     - Madras Mixture 200g (Rs 55)
     - Nendran Banana Chips 200g (Rs 70)
     - Ghee Mysore Pak 250g (Rs 140)
   - Additional suppliers & Tamil Nadu / Karnataka customers
   - Opening stock ledger movements (chained via trg_stock_movement_hash)
2. Adds `fn_update_settings` so Admin/Owner can update shop profile in the UI.
*/

-- ============ ADDITIONAL RAW & PACKAGING ITEMS ============
insert into items(name, type, base_unit, hsn, gst_rate, reorder_level, avg_cost) values
  ('Besan (Gram Flour)', 'raw', 'kg', '1106', 5, 30, 78.00),
  ('Raw Nendran Banana', 'raw', 'kg', '0803', 0, 25, 55.00),
  ('Pure Cow Ghee', 'raw', 'l', '0405', 12, 8, 580.00),
  ('Cardamom & Jaggery Mix', 'raw', 'kg', '1701', 5, 5, 160.00),
  ('500g Zip Pouch', 'packaging', 'pcs', '3923', 18, 80, 4.50),
  ('250g Sweet Box', 'packaging', 'pcs', '4819', 12, 60, 9.00),
  ('Murukku 500g', 'finished', 'packet', '21069099', 5, 20, 74.00),
  ('Madras Mixture 200g', 'finished', 'packet', '21069099', 5, 30, 34.00),
  ('Nendran Banana Chips 200g', 'finished', 'packet', '21069099', 5, 25, 42.00),
  ('Ghee Mysore Pak 250g', 'finished', 'packet', '21069099', 5, 15, 86.00)
on conflict (name, type) do nothing;

-- ============ PRODUCTS ============
insert into products(name, item_id, pack_size, selling_price, gst_rate, hsn, carton_size)
select v.name, i.id, v.pack_size, v.price, 5, '21069099', v.carton_size
from (values
  ('Murukku 500g', '500 g', 120.00, 10),
  ('Madras Mixture 200g', '200 g', 55.00, 20),
  ('Nendran Banana Chips 200g', '200 g', 70.00, 20),
  ('Ghee Mysore Pak 250g', '250 g', 140.00, 12)
) as v(name, pack_size, price, carton_size)
join items i on i.name = v.name and i.type = 'finished'
where not exists (select 1 from products p where p.name = v.name);

-- ============ RECIPES (BOMs) ============
insert into recipes(product_id, name, batch_output_qty, output_unit)
select p.id, p.name || ' standard batch', v.batch_qty, 'packet'
from (values
  ('Murukku 500g', 80),
  ('Madras Mixture 200g', 200),
  ('Nendran Banana Chips 200g', 150),
  ('Ghee Mysore Pak 250g', 100)
) as v(name, batch_qty)
join products p on p.name = v.name
where not exists (select 1 from recipes r where r.product_id = p.id);

-- Murukku 500g BOM (shares Murukku raw recipe for 40 kg flour -> 80 x 500g packets)
insert into recipe_lines(recipe_id, item_id, qty_per_batch)
select r.id, i.id, v.qty
from recipes r
join (values
  ('Flour', 40.0), ('Cooking oil', 10.0), ('Salt and spice mix', 1.2),
  ('500g Zip Pouch', 80.0), ('Carton (20 packets)', 8.0)
) as v(name, qty) on true
join items i on i.name = v.name
where r.name = 'Murukku 500g standard batch'
and not exists (select 1 from recipe_lines rl where rl.recipe_id = r.id and rl.item_id = i.id);

-- Madras Mixture 200g BOM
insert into recipe_lines(recipe_id, item_id, qty_per_batch)
select r.id, i.id, v.qty
from recipes r
join (values
  ('Besan (Gram Flour)', 28.0), ('Flour', 6.0), ('Cooking oil', 11.0), ('Salt and spice mix', 2.0),
  ('200g pouch', 200.0), ('Carton (20 packets)', 10.0)
) as v(name, qty) on true
join items i on i.name = v.name
where r.name = 'Madras Mixture 200g standard batch'
and not exists (select 1 from recipe_lines rl where rl.recipe_id = r.id and rl.item_id = i.id);

-- Nendran Banana Chips 200g BOM
insert into recipe_lines(recipe_id, item_id, qty_per_batch)
select r.id, i.id, v.qty
from recipes r
join (values
  ('Raw Nendran Banana', 45.0), ('Cooking oil', 9.0), ('Salt and spice mix', 0.8),
  ('200g pouch', 150.0), ('Carton (20 packets)', 8.0)
) as v(name, qty) on true
join items i on i.name = v.name
where r.name = 'Nendran Banana Chips 200g standard batch'
and not exists (select 1 from recipe_lines rl where rl.recipe_id = r.id and rl.item_id = i.id);

-- Ghee Mysore Pak 250g BOM
insert into recipe_lines(recipe_id, item_id, qty_per_batch)
select r.id, i.id, v.qty
from recipes r
join (values
  ('Besan (Gram Flour)', 10.0), ('Pure Cow Ghee', 8.0), ('Cardamom & Jaggery Mix', 12.0),
  ('250g Sweet Box', 100.0), ('Carton (20 packets)', 8.0)
) as v(name, qty) on true
join items i on i.name = v.name
where r.name = 'Ghee Mysore Pak 250g standard batch'
and not exists (select 1 from recipe_lines rl where rl.recipe_id = r.id and rl.item_id = i.id);

-- ============ OPENING STOCK FOR EXTENDED CATALOG ============
do $$
declare
  r record; v_item uuid; v_idx int := 0; v_base timestamptz := now() + interval '50 milliseconds';
begin
  for r in select * from (values
    ('Besan (Gram Flour)', 80.0, 78.00),
    ('Raw Nendran Banana', 60.0, 55.00),
    ('Pure Cow Ghee', 15.0, 580.00),
    ('Cardamom & Jaggery Mix', 12.0, 160.00),
    ('500g Zip Pouch', 250.0, 4.50),
    ('250g Sweet Box', 200.0, 9.00),
    ('Murukku 500g', 30.0, 74.00),
    ('Madras Mixture 200g', 60.0, 34.00),
    ('Nendran Banana Chips 200g', 45.0, 42.00),
    ('Ghee Mysore Pak 250g', 25.0, 86.00)
  ) as t(name, qty, rate)
  loop
    select id into v_item from items where name = r.name limit 1;
    if v_item is not null and not exists (select 1 from stock_movements m where m.item_id = v_item) then
      insert into stock_movements(item_id, qty, rate, movement_type, source_type, source_id, notes, created_by, created_at)
      values (v_item, r.qty, r.rate, 'opening', 'opening', null, 'Sri Sarvam Snacks opening catalog stock', null, v_base + (v_idx * interval '1 millisecond'));
      v_idx := v_idx + 1;
    end if;
  end loop;
end $$;

-- ============ REALISTIC SUPPLIERS & CUSTOMERS ============
insert into suppliers(name, gstin, phone)
select v.name, v.gstin, v.phone
from (values
  ('Kaveri Agro Mills', '33AABCK4421M1Z8', '9842211001'),
  ('Thanjavur Oil Depot', '33AAACT7812P1Z4', '9842211002'),
  ('Madurai PackTech', '33AAACM9011K1Z1', '9842211003')
) as v(name, gstin, phone)
where not exists (select 1 from suppliers s where s.name = v.name);

insert into customers(name, type, gstin, state_code, phone)
select v.name, v.type, v.gstin, v.state_code, v.phone
from (values
  ('Anbu Super Market (Trichy)', 'retailer', '33AABCA5512H1Z9', '33', '9843022101'),
  ('Kaveri Agencies (Madurai)', 'distributor', '33AAACK8841J1Z3', '33', '9843022102'),
  ('Metro Wholesale Mart (Bengaluru)', 'distributor', '29AABCM7721E1Z7', '29', '9845099201')
) as v(name, type, gstin, state_code, phone)
where not exists (select 1 from customers c where c.name = v.name);

-- ============ SHOP SETTINGS UPDATE RPC ============
create or replace function fn_update_settings(
  p_company_name text, p_gstin text, p_state_code text, p_tolerance numeric
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if current_role_app() not in ('admin','owner') then
    raise exception 'Only admin or owner can update shop settings';
  end if;
  if p_tolerance is null or p_tolerance < 0 or p_tolerance > 50 then
    raise exception 'Variance tolerance must be between 0 and 50';
  end if;
  update settings set
    company_name = coalesce(nullif(trim(p_company_name), ''), company_name),
    gstin = coalesce(nullif(trim(p_gstin), ''), gstin),
    state_code = coalesce(nullif(trim(p_state_code), ''), state_code),
    variance_tolerance_pct = p_tolerance
  where id = 1;

  insert into audit_log(user_id, action, entity, entity_id, details)
    values (auth.uid(), 'update', 'settings', null,
      jsonb_build_object('company_name', p_company_name, 'gstin', p_gstin, 'state_code', p_state_code, 'tolerance', p_tolerance));
end;
$$;

revoke execute on function fn_update_settings(text,text,text,numeric) from public, anon;
grant execute on function fn_update_settings(text,text,text,numeric) to authenticated;


-- === 20261127083000_real_staff_auth.sql ===
/*
# Sri Sarvam Snacks - Real Staff Authentication & Credential Provisioning

1. Upgrades `app_users` with real account lifecycle fields:
   - `email` (login email synced with auth.users)
   - `active` (false disables login & revokes RPC access via current_role_app())
   - `must_change_password` (true forces newly onboarded/reset staff to choose a private password on login)
   - `created_at`
2. Migrates the 6 shop department accounts to `@sarvamsnacks.in` with distinct strong passwords
   (replacing the shared benchmark demo password).
3. Adds server-side staff provisioning & password reset RPCs restricted to Owner / Admin:
   - `fn_create_staff(p_username, p_full_name, p_role, p_email, p_temp_password)`
   - `fn_reset_staff_password(p_user_id, p_temp_password)`
   - `fn_toggle_staff_active(p_user_id, p_active)`
   - `fn_clear_must_change_password()`
*/

alter table app_users
  add column if not exists email text,
  add column if not exists active boolean not null default true,
  add column if not exists must_change_password boolean not null default false,
  add column if not exists created_at timestamptz not null default now();

create or replace function current_role_app() returns text
language sql stable security definer set search_path = public as $$
  select role from app_users where id = auth.uid() and coalesce(active, true) = true;
$$;

-- ============ MIGRATE INITIAL SHOP STAFF ACCOUNTS ============
create extension if not exists pgcrypto;

do $$
declare
  rec record;
  v_uid uuid;
begin
  perform set_config('search_path', 'public, extensions, auth', true);
  for rec in select * from (values
    ('salesman_a', 'Salesman A (TN)', 'salesman', 'salesman_a@factoryiq.test', 'salesman_a@sarvamsnacks.in', 'Sarvam@SalesTN#26'),
    ('salesman_b', 'Salesman B (KA)', 'salesman', 'salesman_b@factoryiq.test', 'salesman_b@sarvamsnacks.in', 'Sarvam@SalesKA#26'),
    ('admin', 'Factory Admin', 'admin', 'admin@factoryiq.test', 'admin@sarvamsnacks.in', 'Sarvam@Admin#26'),
    ('production', 'Production Supervisor', 'production', 'production@factoryiq.test', 'production@sarvamsnacks.in', 'Sarvam@Kitchen#26'),
    ('auditor', 'Chartered Accountant / Auditor', 'auditor', 'auditor@factoryiq.test', 'auditor@sarvamsnacks.in', 'Sarvam@Audit#26'),
    ('owner', 'Shop Owner', 'owner', 'owner@factoryiq.test', 'owner@sarvamsnacks.in', 'Sarvam@Owner#26')
  ) as t(username, full_name, role, old_email, new_email, pw)
  loop
    select id into v_uid from app_users where username = rec.username;
    if v_uid is null then
      select id into v_uid from auth.users where email in (rec.old_email, rec.new_email) limit 1;
    end if;

    if v_uid is not null then
      update auth.users
      set email = rec.new_email,
          encrypted_password = crypt(rec.pw, gen_salt('bf')),
          email_confirmed_at = coalesce(email_confirmed_at, now()),
          banned_until = null,
          updated_at = now()
      where id = v_uid;

      update auth.identities
      set identity_data = jsonb_build_object('sub', v_uid::text, 'email', rec.new_email),
          updated_at = now()
      where user_id = v_uid and provider = 'email';

      insert into app_users(id, username, full_name, role, email, active, must_change_password)
      values (v_uid, rec.username, rec.full_name, rec.role, rec.new_email, true, false)
      on conflict (id) do update set
        full_name = excluded.full_name,
        email = excluded.email,
        active = true,
        must_change_password = false;
    else
      v_uid := gen_random_uuid();
      insert into auth.users(
        instance_id, id, aud, role, email, encrypted_password,
        email_confirmed_at, confirmation_token, recovery_token, email_change_token_new, email_change,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at
      )
      values (
        '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated',
        rec.new_email, crypt(rec.pw, gen_salt('bf')),
        now(), '', '', '', '',
        '{"provider":"email","providers":["email"]}', '{}', now(), now()
      );
      insert into auth.identities(
        id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
      )
      values (
        gen_random_uuid(), v_uid, v_uid::text,
        jsonb_build_object('sub', v_uid::text, 'email', rec.new_email),
        'email', now(), now(), now()
      );
      insert into app_users(id, username, full_name, role, email, active, must_change_password)
      values (v_uid, rec.username, rec.full_name, rec.role, rec.new_email, true, false);
    end if;
  end loop;
end $$;

-- ============ STAFF PROVISIONING RPCs ============
create or replace function fn_create_staff(
  p_username text,
  p_full_name text,
  p_role text,
  p_email text,
  p_temp_password text
) returns uuid
language plpgsql security definer set search_path = public, extensions, auth as $$
declare
  v_caller_role text;
  v_username text;
  v_email text;
  v_name text;
  v_uid uuid;
begin
  v_caller_role := current_role_app();
  if v_caller_role not in ('owner','admin') then
    raise exception 'Only owner or admin can create staff accounts';
  end if;
  if p_role not in ('salesman','admin','production','auditor','owner') then
    raise exception 'Invalid role: %', p_role;
  end if;
  if p_role in ('owner','admin') and v_caller_role <> 'owner' then
    raise exception 'Only the owner can create admin or owner accounts';
  end if;

  v_username := lower(trim(coalesce(p_username, '')));
  v_name := trim(coalesce(p_full_name, ''));
  v_email := lower(trim(coalesce(nullif(p_email, ''), v_username || '@sarvamsnacks.in')));

  if v_username !~ '^[a-z0-9_]{3,30}$' then
    raise exception 'Staff ID must be 3-30 lowercase letters, numbers, or underscores';
  end if;
  if v_name = '' then
    raise exception 'Full name is required';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Valid email address is required';
  end if;
  if length(coalesce(p_temp_password, '')) < 8 then
    raise exception 'Temporary password must be at least 8 characters';
  end if;
  if exists (select 1 from app_users where username = v_username) then
    raise exception 'Staff ID "%" is already in use', v_username;
  end if;
  if exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'Email "%" is already registered', v_email;
  end if;

  v_uid := gen_random_uuid();
  insert into auth.users(
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, confirmation_token, recovery_token, email_change_token_new, email_change,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  )
  values (
    '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated',
    v_email, crypt(p_temp_password, gen_salt('bf')),
    now(), '', '', '', '',
    '{"provider":"email","providers":["email"]}',
    jsonb_build_object('username', v_username, 'full_name', v_name),
    now(), now()
  );

  insert into auth.identities(
    id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  )
  values (
    gen_random_uuid(), v_uid, v_uid::text,
    jsonb_build_object('sub', v_uid::text, 'email', v_email),
    'email', now(), now(), now()
  );

  insert into app_users(id, username, full_name, role, email, active, must_change_password)
  values (v_uid, v_username, v_name, p_role, v_email, true, true);

  insert into audit_log(user_id, action, entity, entity_id, details)
  values (auth.uid(), 'create_staff', 'app_users', v_uid,
    jsonb_build_object('username', v_username, 'role', p_role, 'email', v_email));

  return v_uid;
end;
$$;

create or replace function fn_reset_staff_password(
  p_user_id uuid,
  p_temp_password text
) returns void
language plpgsql security definer set search_path = public, extensions, auth as $$
declare
  v_caller_role text;
  v_target app_users;
begin
  v_caller_role := current_role_app();
  if v_caller_role not in ('owner','admin') then
    raise exception 'Only owner or admin can reset passwords';
  end if;
  select * into v_target from app_users where id = p_user_id;
  if not found then
    raise exception 'Staff account not found';
  end if;
  if v_target.role in ('owner','admin') and v_caller_role <> 'owner' and v_target.id <> auth.uid() then
    raise exception 'Only the owner can reset admin or owner passwords';
  end if;
  if length(coalesce(p_temp_password, '')) < 8 then
    raise exception 'Temporary password must be at least 8 characters';
  end if;

  update auth.users
  set encrypted_password = crypt(p_temp_password, gen_salt('bf')),
      updated_at = now()
  where id = p_user_id;

  update app_users set must_change_password = true where id = p_user_id;

  insert into audit_log(user_id, action, entity, entity_id, details)
  values (auth.uid(), 'reset_password', 'app_users', p_user_id,
    jsonb_build_object('username', v_target.username));
end;
$$;

create or replace function fn_toggle_staff_active(
  p_user_id uuid,
  p_active boolean
) returns void
language plpgsql security definer set search_path = public, auth as $$
declare
  v_caller_role text;
  v_target app_users;
begin
  v_caller_role := current_role_app();
  if v_caller_role not in ('owner','admin') then
    raise exception 'Only owner or admin can enable or disable staff accounts';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'You cannot deactivate your own active session';
  end if;
  select * into v_target from app_users where id = p_user_id;
  if not found then
    raise exception 'Staff account not found';
  end if;
  if v_target.role in ('owner','admin') and v_caller_role <> 'owner' then
    raise exception 'Only the owner can modify admin or owner accounts';
  end if;

  update app_users set active = coalesce(p_active, true) where id = p_user_id;
  update auth.users
  set banned_until = case when coalesce(p_active, true) then null else '2099-12-31T00:00:00Z'::timestamptz end,
      updated_at = now()
  where id = p_user_id;

  insert into audit_log(user_id, action, entity, entity_id, details)
  values (auth.uid(), case when coalesce(p_active, true) then 'enable_staff' else 'disable_staff' end,
    'app_users', p_user_id, jsonb_build_object('username', v_target.username));
end;
$$;

create or replace function fn_clear_must_change_password() returns void
language plpgsql security definer set search_path = public as $$
begin
  update app_users set must_change_password = false where id = auth.uid();
end;
$$;

revoke execute on function fn_create_staff(text,text,text,text,text) from public, anon;
grant execute on function fn_create_staff(text,text,text,text,text) to authenticated;

revoke execute on function fn_reset_staff_password(uuid,text) from public, anon;
grant execute on function fn_reset_staff_password(uuid,text) to authenticated;

revoke execute on function fn_toggle_staff_active(uuid,boolean) from public, anon;
grant execute on function fn_toggle_staff_active(uuid,boolean) to authenticated;

revoke execute on function fn_clear_must_change_password() from public, anon;
grant execute on function fn_clear_must_change_password() to authenticated;

