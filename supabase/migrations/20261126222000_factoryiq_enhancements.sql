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
