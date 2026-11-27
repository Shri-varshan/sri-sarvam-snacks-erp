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
