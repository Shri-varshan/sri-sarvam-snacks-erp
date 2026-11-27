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
