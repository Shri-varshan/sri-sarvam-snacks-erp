/*
# Sri Sarvam Snacks - Real-World Snacks Catalog & Settings Management

1. Adds realistic South Indian snacks raw materials, packaging, products & BOMs:
   - Raw: Besan (Gram Flour), Raw Nendran Banana, Pure Cow Ghee, Cardamom & Jaggery Mix
   - Packaging: 500g Zip Pouch, 250g Sweet Box
   - Products + BOMs:
     - Murukku 500g (Rs 120) — shares Murukku raw recipe scaled 2.5x + 500g Zip Pouch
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
