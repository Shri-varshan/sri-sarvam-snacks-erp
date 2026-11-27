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
