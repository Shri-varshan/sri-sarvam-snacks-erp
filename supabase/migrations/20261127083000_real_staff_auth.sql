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
