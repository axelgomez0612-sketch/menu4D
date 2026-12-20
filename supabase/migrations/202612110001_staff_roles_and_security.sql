-- =============================================================================
--  MENU3D · MIGRACIÓN RBAC, LOGIN POR NOMBRE DE USUARIO Y BLINDAJE DE SEGURIDAD
--  Archivo: supabase/migrations/202612110001_staff_roles_and_security.sql
--
--  Ejecutar en: Supabase Dashboard → SQL Editor (rol postgres).
--  PRERREQUISITO: Ejecutar primero `202612110000_add_staff_roles_enum.sql`
--  en una consulta separada para que PostgreSQL confirme los valores del enum.
--  100% Idempotente: puede re-ejecutarse sin destruir datos existentes.
--
--  Incluye:
--   1. Columnas `username`, `full_name` e `is_active` en `public.user_profiles`
--      con backfill seguro, UNIQUE y CHECK constraints estrictos.
--   2. Políticas RLS estrictas por rol y `restaurant_id` en `orders`,
--      `waiter_calls` y `user_profiles` (aislamiento operativo total).
--   3. Validación anti-manipulación de `?mesa=N` (`1..restaurants.table_count`)
--      en `create_public_order` y `create_public_waiter_call`.
--   4. RPCs SECURITY DEFINER (`set search_path = ''`):
--        - `public.get_my_context()`
--        - `public.assign_restaurant_owner(uuid, text, text, text)`
--        - `public.get_restaurants_with_owners()`
--        - `public.get_restaurant_staff()`
--        - `public.create_restaurant_staff(text, text, text, text)`
--        - `public.update_restaurant_staff(uuid, text, text, boolean, text)`
-- =============================================================================

begin;

-- =============================================================================
-- 2. COLUMNAS Y CONSTRAINTS EN public.user_profiles
-- =============================================================================
alter table public.user_profiles
  add column if not exists username  text,
  add column if not exists full_name text not null default '',
  add column if not exists is_active boolean not null default true;

-- Backfill seguro de `username` para perfiles preexistentes (normalizado y único)
do $$
declare
  v_rec       record;
  v_base      text;
  v_candidate text;
  v_suffix    integer;
begin
  for v_rec in
    select up.id, coalesce(u.email, '') as email, coalesce(u.raw_user_meta_data->>'full_name', '') as meta_name
    from public.user_profiles up
    left join auth.users u on u.id = up.id
    where up.username is null or btrim(up.username) = ''
  loop
    v_base := lower(split_part(v_rec.email, '@', 1));
    v_base := regexp_replace(v_base, '[^a-z0-9._-]+', '.', 'g');
    v_base := regexp_replace(v_base, '^[._-]+|[._-]+$', '', 'g');
    v_base := left(v_base, 32);

    if char_length(v_base) < 3 then
      v_base := 'usr_' || left(replace(v_rec.id::text, '-', ''), 8);
    end if;

    v_candidate := v_base;
    v_suffix := 1;
    while exists (
      select 1 from public.user_profiles where lower(username) = lower(v_candidate) and id <> v_rec.id
    ) loop
      v_suffix := v_suffix + 1;
      v_candidate := left(v_base, 34) || '_' || v_suffix::text;
    end loop;

    update public.user_profiles
    set username  = v_candidate,
        full_name = case
          when btrim(full_name) = '' and btrim(v_rec.meta_name) <> ''
            then left(regexp_replace(btrim(v_rec.meta_name), '[<>]', '', 'g'), 120)
          else full_name
        end
    where id = v_rec.id;
  end loop;
end
$$;

-- Garantiza minúsculas limpias antes de imponer constraints
update public.user_profiles
set username = lower(btrim(username))
where username is not null;

alter table public.user_profiles
  alter column username set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'user_profiles_username_key'
  ) then
    alter table public.user_profiles
      add constraint user_profiles_username_key unique (username);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'user_profiles_username_format'
  ) then
    alter table public.user_profiles
      add constraint user_profiles_username_format
      check (username ~ '^[a-z0-9._-]{3,40}$');
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'user_profiles_full_name_valid'
  ) then
    alter table public.user_profiles
      add constraint user_profiles_full_name_valid
      check (char_length(full_name) <= 120 and full_name !~ '[<>]');
  end if;
end
$$;

create unique index if not exists user_profiles_username_lower_idx
  on public.user_profiles (lower(username));

create index if not exists user_profiles_restaurant_role_idx
  on public.user_profiles (restaurant_id, role)
  where restaurant_id is not null;

-- Actualizar CHECK de alcance por rol
alter table public.user_profiles drop constraint if exists user_profiles_role_scope;
alter table public.user_profiles
  add constraint user_profiles_role_scope check (
    (role = 'superadmin' and restaurant_id is null)
    or (role in ('restaurant_admin', 'salon', 'kitchen', 'takeaway') and restaurant_id is not null)
  );

-- =============================================================================
-- 3. FUNCIONES AUXILIARES DE SEGURIDAD (esquema private)
-- =============================================================================

-- Valida contraseña segura: >= 10 caracteres, al menos 1 mayúscula, 1 minúscula y 1 número
create or replace function private.is_strong_password(p_password text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_password is not null
    and char_length(p_password) >= 10
    and char_length(p_password) <= 128
    and p_password ~ '[A-Z]'
    and p_password ~ '[a-z]'
    and p_password ~ '[0-9]';
$$;

-- Superadmin activo
create or replace function private.is_superadmin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_profiles up
    where up.id = (select auth.uid())
      and up.role = 'superadmin'
      and up.is_active
  );
$$;

-- Tenant del restaurant_admin ACTIVO (mantiene restaurants, categories, products,
-- reservations y Storage restringidos estrictamente a restaurant_admin)
create or replace function private.current_restaurant_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select up.restaurant_id
  from public.user_profiles up
  join public.restaurants r on r.id = up.restaurant_id
  where up.id = (select auth.uid())
    and up.role = 'restaurant_admin'
    and up.is_active
    and r.is_active
  limit 1;
$$;

-- Rol del usuario autenticado ACTIVO (null si está desactivado o si su restaurante está pausado)
create or replace function private.current_staff_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select up.role
  from public.user_profiles up
  left join public.restaurants r on r.id = up.restaurant_id
  where up.id = (select auth.uid())
    and up.is_active
    and (up.role = 'superadmin' or (r.id is not null and r.is_active))
  limit 1;
$$;

-- Tenant de cualquier cuenta operativa ACTIVA del restaurante (restaurant_admin, salon, kitchen, takeaway)
create or replace function private.current_staff_restaurant_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select up.restaurant_id
  from public.user_profiles up
  join public.restaurants r on r.id = up.restaurant_id
  where up.id = (select auth.uid())
    and up.role in ('restaurant_admin', 'salon', 'kitchen', 'takeaway')
    and up.is_active
    and r.is_active
  limit 1;
$$;

-- Trigger de aislamiento multi-tenant para tablas operativas (`orders`, `waiter_calls`)
-- Permite que `restaurant_admin`, `salon`, `kitchen` y `takeaway` actualicen sus registros
-- sin poder cambiar nunca `restaurant_id`, mientras RLS valida el alcance exacto de cada rol.
create or replace function private.enforce_operational_tenant_scope()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_tenant uuid;
begin
  if private.is_trusted_backend() or private.is_superadmin() then
    return new;
  end if;

  v_tenant := private.current_staff_restaurant_id();

  if v_tenant is null then
    raise exception 'No autorizado: sin restaurante activo o cuenta desactivada'
      using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    new.restaurant_id := v_tenant;
  elsif new.restaurant_id is distinct from old.restaurant_id then
    raise exception 'No autorizado: restaurant_id es inmutable'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function private.is_strong_password(text)             from public, anon;
revoke all on function private.current_staff_role()                 from public, anon;
revoke all on function private.current_staff_restaurant_id()        from public, anon;
revoke all on function private.enforce_operational_tenant_scope()   from public, anon;

grant execute on function private.is_strong_password(text)          to authenticated, service_role;
grant execute on function private.is_superadmin()                   to authenticated, service_role;
grant execute on function private.current_restaurant_id()           to authenticated, service_role;
grant execute on function private.current_staff_role()              to authenticated, service_role;
grant execute on function private.current_staff_restaurant_id()     to authenticated, service_role;

-- Reasignar triggers de `orders` y `waiter_calls` al trigger operativo
drop trigger if exists trg_10_orders_tenant on public.orders;
create trigger trg_10_orders_tenant
  before insert or update on public.orders
  for each row execute function private.enforce_operational_tenant_scope();

drop trigger if exists trg_10_waiter_calls_tenant on public.waiter_calls;
create trigger trg_10_waiter_calls_tenant
  before insert or update on public.waiter_calls
  for each row execute function private.enforce_operational_tenant_scope();

-- =============================================================================
-- 4. POLÍTICAS RLS ESTRICTAS POR ROL Y TENANT
-- =============================================================================

-- 4.1 public.user_profiles
-- Solo lectura propia si está activo; solo superadmin gestiona por RLS.
-- Ningún rol operativo puede leer ni editar perfiles de otros usuarios.
drop policy if exists user_profiles_self_read      on public.user_profiles;
drop policy if exists user_profiles_superadmin_all on public.user_profiles;

create policy user_profiles_self_read
  on public.user_profiles
  for select
  to authenticated
  using (id = (select auth.uid()) and is_active);

create policy user_profiles_superadmin_all
  on public.user_profiles
  for all
  to authenticated
  using ((select private.is_superadmin()))
  with check ((select private.is_superadmin()));

-- 4.2 public.orders
drop policy if exists orders_tenant_select  on public.orders;
drop policy if exists orders_tenant_insert  on public.orders;
drop policy if exists orders_tenant_update  on public.orders;
drop policy if exists orders_tenant_delete  on public.orders;
drop policy if exists orders_admin_all      on public.orders;
drop policy if exists orders_salon_select   on public.orders;
drop policy if exists orders_salon_update   on public.orders;
drop policy if exists orders_kitchen_select on public.orders;
drop policy if exists orders_kitchen_update on public.orders;
drop policy if exists orders_takeaway_select on public.orders;
drop policy if exists orders_takeaway_update on public.orders;
drop policy if exists orders_superadmin_all on public.orders;

-- Superadmin: control total
create policy orders_superadmin_all
  on public.orders for all to authenticated
  using      ((select private.is_superadmin()))
  with check ((select private.is_superadmin()));

-- restaurant_admin: acceso completo a los pedidos de su propio restaurante
create policy orders_admin_all
  on public.orders for all to authenticated
  using      (restaurant_id = (select private.current_restaurant_id()))
  with check (restaurant_id = (select private.current_restaurant_id()));

-- salon: solo lectura/actualización en pedidos dine_in de su restaurante
create policy orders_salon_select
  on public.orders for select to authenticated
  using (
    restaurant_id = (select private.current_staff_restaurant_id())
    and (select private.current_staff_role()) = 'salon'
    and order_type = 'dine_in'
  );

create policy orders_salon_update
  on public.orders for update to authenticated
  using (
    restaurant_id = (select private.current_staff_restaurant_id())
    and (select private.current_staff_role()) = 'salon'
    and order_type = 'dine_in'
  )
  with check (
    restaurant_id = (select private.current_staff_restaurant_id())
    and (select private.current_staff_role()) = 'salon'
    and order_type = 'dine_in'
  );

-- kitchen: solo lectura/actualización en pedidos con estado accepted, preparing o ready
create policy orders_kitchen_select
  on public.orders for select to authenticated
  using (
    restaurant_id = (select private.current_staff_restaurant_id())
    and (select private.current_staff_role()) = 'kitchen'
    and status in ('accepted', 'preparing', 'ready')
  );

create policy orders_kitchen_update
  on public.orders for update to authenticated
  using (
    restaurant_id = (select private.current_staff_restaurant_id())
    and (select private.current_staff_role()) = 'kitchen'
    and status in ('accepted', 'preparing', 'ready')
  )
  with check (
    restaurant_id = (select private.current_staff_restaurant_id())
    and (select private.current_staff_role()) = 'kitchen'
    and status in ('accepted', 'preparing', 'ready')
  );

-- takeaway: solo lectura/actualización en pedidos takeaway de su restaurante
create policy orders_takeaway_select
  on public.orders for select to authenticated
  using (
    restaurant_id = (select private.current_staff_restaurant_id())
    and (select private.current_staff_role()) = 'takeaway'
    and order_type = 'takeaway'
  );

create policy orders_takeaway_update
  on public.orders for update to authenticated
  using (
    restaurant_id = (select private.current_staff_restaurant_id())
    and (select private.current_staff_role()) = 'takeaway'
    and order_type = 'takeaway'
  )
  with check (
    restaurant_id = (select private.current_staff_restaurant_id())
    and (select private.current_staff_role()) = 'takeaway'
    and order_type = 'takeaway'
  );

-- 4.3 public.waiter_calls
drop policy if exists waiter_calls_tenant_select  on public.waiter_calls;
drop policy if exists waiter_calls_tenant_insert  on public.waiter_calls;
drop policy if exists waiter_calls_tenant_update  on public.waiter_calls;
drop policy if exists waiter_calls_tenant_delete  on public.waiter_calls;
drop policy if exists waiter_calls_admin_all      on public.waiter_calls;
drop policy if exists waiter_calls_salon_select   on public.waiter_calls;
drop policy if exists waiter_calls_salon_update   on public.waiter_calls;
drop policy if exists waiter_calls_superadmin_all on public.waiter_calls;

create policy waiter_calls_superadmin_all
  on public.waiter_calls for all to authenticated
  using      ((select private.is_superadmin()))
  with check ((select private.is_superadmin()));

create policy waiter_calls_admin_all
  on public.waiter_calls for all to authenticated
  using      (restaurant_id = (select private.current_restaurant_id()))
  with check (restaurant_id = (select private.current_restaurant_id()));

create policy waiter_calls_salon_select
  on public.waiter_calls for select to authenticated
  using (
    restaurant_id = (select private.current_staff_restaurant_id())
    and (select private.current_staff_role()) = 'salon'
  );

create policy waiter_calls_salon_update
  on public.waiter_calls for update to authenticated
  using (
    restaurant_id = (select private.current_staff_restaurant_id())
    and (select private.current_staff_role()) = 'salon'
  )
  with check (
    restaurant_id = (select private.current_staff_restaurant_id())
    and (select private.current_staff_role()) = 'salon'
  );

-- =============================================================================
-- 5. VALIDACIÓN ANTI-MANIPULACIÓN DE URL EN RPCs PÚBLICOS
--    Si es pedido/llamado en mesa, exige `1 <= table_number <= restaurants.table_count`.
-- =============================================================================

create or replace function public.create_public_order(
  p_restaurant_id    uuid,
  p_order_type       text,
  p_items            jsonb,
  p_table_number     text default null,
  p_customer_name    text default '',
  p_customer_phone   text default '',
  p_customer_address text default '',
  p_notes            text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rest_rec     record;
  v_item         jsonb;
  v_prod_id      uuid;
  v_qty          integer;
  v_item_note    text;
  v_prod_rec     record;
  v_clean_items  jsonb := '[]'::jsonb;
  v_total        numeric(10,2) := 0;
  v_clean_table  text;
  v_table_int    integer;
  v_clean_name   text;
  v_clean_phone  text;
  v_clean_addr   text;
  v_clean_notes  text;
  v_created      public.orders%rowtype;
begin
  if p_order_type not in ('dine_in', 'takeaway') then
    raise exception 'Tipo de pedido inválido.' using errcode = '22023';
  end if;

  select r.id, r.table_count
    into v_rest_rec
  from public.restaurants r
  where r.id = p_restaurant_id
    and r.is_active
  limit 1;

  if not found then
    raise exception 'El restaurante no está activo o no existe.' using errcode = 'P0002';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Agrega al menos un platillo a tu pedido.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_items) > 40 then
    raise exception 'Un pedido no puede exceder 40 líneas de platillos.' using errcode = '22023';
  end if;

  v_clean_table := nullif(btrim(regexp_replace(coalesce(p_table_number, ''), '[<>]', '', 'g')), '');
  v_clean_name  := left(btrim(regexp_replace(coalesce(p_customer_name, ''), '[<>]', '', 'g')), 120);
  v_clean_phone := left(btrim(regexp_replace(coalesce(p_customer_phone, ''), '[<>]', '', 'g')), 32);
  v_clean_addr  := left(btrim(regexp_replace(coalesce(p_customer_address, ''), '[<>]', '', 'g')), 300);
  v_clean_notes := left(btrim(regexp_replace(coalesce(p_notes, ''), '[<>]', '', 'g')), 500);

  if p_order_type = 'dine_in' then
    if v_clean_table is null or v_clean_table !~ '^[0-9]+$' then
      raise exception 'El número de mesa no es válido.' using errcode = '22023';
    end if;

    v_table_int := v_clean_table::integer;
    if coalesce(v_rest_rec.table_count, 0) < 1 or v_table_int < 1 or v_table_int > v_rest_rec.table_count then
      raise exception 'La mesa % no está habilitada para este restaurante.', v_table_int using errcode = '22023';
    end if;
    v_clean_table := v_table_int::text;
  else
    v_clean_table := null;
    if char_length(v_clean_name) < 2 then
      raise exception 'Ingresa tu nombre para confirmar el pedido desde casa.' using errcode = '22023';
    end if;
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_prod_id := (v_item->>'product_id')::uuid;
    v_qty := coalesce((v_item->>'quantity')::integer, 0);
    v_item_note := left(btrim(regexp_replace(coalesce(v_item->>'notes', ''), '[<>]', '', 'g')), 160);

    if v_qty < 1 or v_qty > 50 then
      raise exception 'Cantidad inválida en uno de los platillos.' using errcode = '22023';
    end if;

    select p.id, p.name, p.price, p.is_available
      into v_prod_rec
    from public.products p
    join public.categories c on c.id = p.category_id
    where p.id = v_prod_id
      and p.restaurant_id = p_restaurant_id
      and c.is_active
    limit 1;

    if not found then
      raise exception 'Uno de los platillos seleccionados ya no existe en esta carta.' using errcode = 'P0002';
    end if;

    if not v_prod_rec.is_available then
      raise exception 'El platillo "%" está agotado en este momento.', v_prod_rec.name using errcode = '22023';
    end if;

    v_total := v_total + (v_prod_rec.price * v_qty);
    v_clean_items := v_clean_items || jsonb_build_array(
      jsonb_build_object(
        'product_id', v_prod_rec.id,
        'name',       v_prod_rec.name,
        'unit_price', v_prod_rec.price,
        'quantity',   v_qty,
        'subtotal',   round((v_prod_rec.price * v_qty)::numeric, 2),
        'notes',      v_item_note
      )
    );
  end loop;

  insert into public.orders (
    restaurant_id,
    order_type,
    table_number,
    customer_name,
    customer_phone,
    customer_address,
    notes,
    items,
    total,
    status
  )
  values (
    p_restaurant_id,
    p_order_type,
    v_clean_table,
    v_clean_name,
    v_clean_phone,
    v_clean_addr,
    v_clean_notes,
    v_clean_items,
    round(v_total, 2),
    'pending_acceptance'
  )
  returning * into v_created;

  return jsonb_build_object(
    'id',           v_created.id,
    'order_code',   v_created.order_code,
    'order_type',   v_created.order_type,
    'table_number', v_created.table_number,
    'status',       v_created.status,
    'items',        v_created.items,
    'total',        v_created.total,
    'created_at',   v_created.created_at
  );
end;
$$;

revoke all on function public.create_public_order(uuid, text, jsonb, text, text, text, text, text) from public;
grant execute on function public.create_public_order(uuid, text, jsonb, text, text, text, text, text) to anon, authenticated;

create or replace function public.create_public_waiter_call(
  p_restaurant_id  uuid,
  p_table_number   text,
  p_call_type      text,
  p_payment_method text default null,
  p_note           text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rest_rec    record;
  v_clean_table text;
  v_table_int   integer;
  v_clean_note  text;
  v_method      text;
  v_created     public.waiter_calls%rowtype;
begin
  select r.id, r.table_count
    into v_rest_rec
  from public.restaurants r
  where r.id = p_restaurant_id
    and r.is_active
  limit 1;

  if not found then
    raise exception 'El restaurante no está activo o no existe.' using errcode = 'P0002';
  end if;

  v_clean_table := btrim(regexp_replace(coalesce(p_table_number, ''), '[<>]', '', 'g'));
  if v_clean_table !~ '^[0-9]+$' then
    raise exception 'El número de mesa no es válido.' using errcode = '22023';
  end if;

  v_table_int := v_clean_table::integer;
  if coalesce(v_rest_rec.table_count, 0) < 1 or v_table_int < 1 or v_table_int > v_rest_rec.table_count then
    raise exception 'La mesa % no está habilitada para este restaurante.', v_table_int using errcode = '22023';
  end if;
  v_clean_table := v_table_int::text;

  if p_call_type not in ('waiter', 'bill') then
    raise exception 'Tipo de solicitud inválido.' using errcode = '22023';
  end if;

  if p_call_type = 'bill' then
    v_method := lower(btrim(coalesce(p_payment_method, '')));
    if v_method not in ('card', 'cash', 'sinpe') then
      raise exception 'Selecciona un método de pago válido (Tarjeta, Efectivo o SINPE).' using errcode = '22023';
    end if;
  else
    v_method := null;
  end if;

  v_clean_note := left(btrim(regexp_replace(coalesce(p_note, ''), '[<>]', '', 'g')), 300);

  insert into public.waiter_calls (
    restaurant_id,
    table_number,
    call_type,
    payment_method,
    note,
    status
  )
  values (
    p_restaurant_id,
    v_clean_table,
    p_call_type,
    v_method,
    v_clean_note,
    'pending'
  )
  returning * into v_created;

  return jsonb_build_object(
    'id',             v_created.id,
    'table_number',   v_created.table_number,
    'call_type',      v_created.call_type,
    'payment_method', v_created.payment_method,
    'status',         v_created.status,
    'created_at',     v_created.created_at
  );
end;
$$;

revoke all on function public.create_public_waiter_call(uuid, text, text, text, text) from public;
grant execute on function public.create_public_waiter_call(uuid, text, text, text, text) to anon, authenticated;

-- =============================================================================
-- 6. RPCs SECURITY DEFINER DE CONTEXTO, DUEÑOS Y EQUIPO (set search_path = '')
-- =============================================================================

-- 6.1 public.get_my_context(): devuelve perfil + restaurante y rechaza si is_active = false
create or replace function public.get_my_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_rec record;
begin
  if v_uid is null then
    return null;
  end if;

  select
    up.id as user_id,
    up.username,
    up.full_name,
    up.role,
    up.is_active as user_is_active,
    r.id as r_id,
    r.slug as r_slug,
    r.name as r_name,
    r.logo_url as r_logo_url,
    r.primary_color as r_primary_color,
    r.bg_color as r_bg_color,
    r.text_color as r_text_color,
    r.currency as r_currency,
    r.is_active as r_is_active,
    r.table_count as r_table_count,
    r.reservations_enabled as r_reservations_enabled,
    r.sinpe_phone as r_sinpe_phone,
    r.description as r_description
  into v_rec
  from public.user_profiles up
  left join public.restaurants r on r.id = up.restaurant_id
  where up.id = v_uid
  limit 1;

  if not found then
    return null;
  end if;

  if not v_rec.user_is_active then
    raise exception 'Tu cuenta ha sido desactivada. Comunícate con el administrador.'
      using errcode = '42501';
  end if;

  return jsonb_build_object(
    'user_id',   v_rec.user_id,
    'username',  v_rec.username,
    'full_name', v_rec.full_name,
    'role',      v_rec.role,
    'is_active', v_rec.user_is_active,
    'restaurant', case
      when v_rec.r_id is null then null
      else jsonb_build_object(
        'id',                   v_rec.r_id,
        'slug',                 v_rec.r_slug,
        'name',                 v_rec.r_name,
        'logo_url',             v_rec.r_logo_url,
        'primary_color',        v_rec.r_primary_color,
        'bg_color',             v_rec.r_bg_color,
        'text_color',           v_rec.r_text_color,
        'currency',             v_rec.r_currency,
        'is_active',            v_rec.r_is_active,
        'table_count',          v_rec.r_table_count,
        'reservations_enabled', v_rec.r_reservations_enabled,
        'sinpe_phone',          v_rec.r_sinpe_phone,
        'description',          v_rec.r_description
      )
    end
  );
end;
$$;

revoke all on function public.get_my_context() from public, anon;
grant execute on function public.get_my_context() to authenticated;

-- 6.2 public.assign_restaurant_owner(p_restaurant_id, p_username, p_full_name, p_password)
--     Solo superadmin. Mapea internamente lower(p_username) || '@menu3d.internal'.
drop function if exists public.assign_restaurant_owner(uuid, text, text);

create or replace function public.assign_restaurant_owner(
  p_restaurant_id uuid,
  p_username      text,
  p_full_name     text,
  p_password      text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username       text := lower(btrim(coalesce(p_username, '')));
  v_full_name      text := left(btrim(regexp_replace(coalesce(p_full_name, ''), '[<>]', '', 'g')), 120);
  v_internal_email text;
  v_user_id        uuid;
  v_existing_prof  record;
begin
  if not private.is_superadmin() then
    raise exception 'No autorizado: solo el SuperAdmin puede asignar cuentas de restaurante.'
      using errcode = '42501';
  end if;

  if v_username !~ '^[a-z0-9._-]{3,40}$' then
    raise exception 'El nombre de usuario debe tener entre 3 y 40 caracteres (letras minúsculas, números, ".", "_" o "-").'
      using errcode = '22023';
  end if;

  if not private.is_strong_password(p_password) then
    raise exception 'La contraseña debe tener mínimo 10 caracteres e incluir al menos una mayúscula, una minúscula y un número.'
      using errcode = '22023';
  end if;

  if not exists (select 1 from public.restaurants where id = p_restaurant_id) then
    raise exception 'El restaurante especificado no existe.'
      using errcode = 'P0002';
  end if;

  if char_length(v_full_name) < 2 then
    v_full_name := v_username;
  end if;

  v_internal_email := v_username || '@menu3d.internal';

  -- Verifica si el username ya existe en user_profiles
  select id, role, restaurant_id
    into v_existing_prof
  from public.user_profiles
  where lower(username) = v_username
  limit 1;

  if found then
    if v_existing_prof.role <> 'restaurant_admin' or v_existing_prof.restaurant_id <> p_restaurant_id then
      raise exception 'El nombre de usuario "%" ya está en uso por otra cuenta.', v_username
        using errcode = '23505';
    end if;
    v_user_id := v_existing_prof.id;
  else
    -- Verifica si ya existe en auth.users con ese correo interno
    select id into v_user_id
    from auth.users
    where lower(email) = v_internal_email
    limit 1;

    if v_user_id is not null then
      select id, role, restaurant_id into v_existing_prof
      from public.user_profiles
      where id = v_user_id
      limit 1;
      if found and (v_existing_prof.role <> 'restaurant_admin' or v_existing_prof.restaurant_id <> p_restaurant_id) then
        raise exception 'El nombre de usuario "%" ya está en uso por otra cuenta.', v_username
          using errcode = '23505';
      end if;
    end if;
  end if;

  if v_user_id is null then
    v_user_id := extensions.gen_random_uuid();

    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token
    )
    values (
      '00000000-0000-0000-0000-000000000000',
      v_user_id,
      'authenticated',
      'authenticated',
      v_internal_email,
      extensions.crypt(p_password, extensions.gen_salt('bf')),
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('username', v_username, 'full_name', v_full_name, 'restaurant_id', p_restaurant_id::text),
      now(), now(), '', '', '', ''
    );

    insert into auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    )
    values (
      extensions.gen_random_uuid(),
      v_user_id,
      v_user_id::text,
      jsonb_build_object('sub', v_user_id::text, 'email', v_internal_email, 'email_verified', true),
      'email',
      now(), now(), now()
    );
  else
    update auth.users
    set email              = v_internal_email,
        encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
        email_confirmed_at = coalesce(email_confirmed_at, now()),
        raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('username', v_username, 'full_name', v_full_name),
        updated_at         = now()
    where id = v_user_id;
  end if;

  insert into public.user_profiles (id, role, restaurant_id, username, full_name, is_active)
  values (v_user_id, 'restaurant_admin', p_restaurant_id, v_username, v_full_name, true)
  on conflict (id) do update
    set role          = 'restaurant_admin',
        restaurant_id = p_restaurant_id,
        username      = excluded.username,
        full_name     = excluded.full_name,
        is_active     = true,
        updated_at    = now();

  return jsonb_build_object(
    'user_id',       v_user_id,
    'username',      v_username,
    'full_name',     v_full_name,
    'restaurant_id', p_restaurant_id
  );
end;
$$;

revoke all on function public.assign_restaurant_owner(uuid, text, text, text) from public, anon;
grant execute on function public.assign_restaurant_owner(uuid, text, text, text) to authenticated;

-- 6.3 Actualizar get_restaurants_with_owners para incluir owner_username y owner_full_name
create or replace function public.get_restaurants_with_owners()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id',                   r.id,
        'slug',                 r.slug,
        'name',                 r.name,
        'logo_url',             r.logo_url,
        'primary_color',        r.primary_color,
        'bg_color',             r.bg_color,
        'text_color',           r.text_color,
        'currency',             r.currency,
        'is_active',            r.is_active,
        'table_count',          r.table_count,
        'reservations_enabled', r.reservations_enabled,
        'created_at',           r.created_at,
        'owner_username',       (
          select up.username
          from public.user_profiles up
          where up.restaurant_id = r.id
            and up.role = 'restaurant_admin'
          order by up.created_at desc
          limit 1
        ),
        'owner_full_name',      (
          select up.full_name
          from public.user_profiles up
          where up.restaurant_id = r.id
            and up.role = 'restaurant_admin'
          order by up.created_at desc
          limit 1
        ),
        'owner_email',          (
          select u.email
          from public.user_profiles up
          join auth.users u on u.id = up.id
          where up.restaurant_id = r.id
            and up.role = 'restaurant_admin'
          order by up.created_at desc
          limit 1
        )
      )
      order by r.created_at desc
    ),
    '[]'::jsonb
  )
  from public.restaurants r
  where private.is_superadmin();
$$;

revoke all on function public.get_restaurants_with_owners() from public, anon;
grant execute on function public.get_restaurants_with_owners() to authenticated;

-- 6.4 public.get_restaurant_staff(): solo restaurant_admin, lista su equipo operativo
create or replace function public.get_restaurant_staff()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := private.current_restaurant_id();
begin
  if v_tenant is null then
    raise exception 'No autorizado: solo el administrador del restaurante puede consultar el equipo.'
      using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'id',         up.id,
        'username',   up.username,
        'full_name',  up.full_name,
        'role',       up.role,
        'is_active',  up.is_active,
        'created_at', up.created_at,
        'updated_at', up.updated_at
      )
      order by up.created_at desc
    )
    from public.user_profiles up
    where up.restaurant_id = v_tenant
      and up.role in ('salon', 'kitchen', 'takeaway')
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.get_restaurant_staff() from public, anon;
grant execute on function public.get_restaurant_staff() to authenticated;

-- 6.5 public.create_restaurant_staff(p_full_name, p_username, p_password, p_role)
create or replace function public.create_restaurant_staff(
  p_full_name text,
  p_username  text,
  p_password  text,
  p_role      text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant         uuid := private.current_restaurant_id();
  v_username       text := lower(btrim(coalesce(p_username, '')));
  v_full_name      text := left(btrim(regexp_replace(coalesce(p_full_name, ''), '[<>]', '', 'g')), 120);
  v_role_clean     text := lower(btrim(coalesce(p_role, '')));
  v_internal_email text;
  v_user_id        uuid;
  v_created_at     timestamptz := now();
begin
  if v_tenant is null then
    raise exception 'No autorizado: solo el administrador del restaurante puede crear cuentas de equipo.'
      using errcode = '42501';
  end if;

  if char_length(v_full_name) < 2 then
    raise exception 'Ingresa el nombre completo del colaborador (mínimo 2 caracteres).'
      using errcode = '22023';
  end if;

  if v_username !~ '^[a-z0-9._-]{3,40}$' then
    raise exception 'El nombre de usuario debe tener entre 3 y 40 caracteres (minúsculas, números, ".", "_" o "-").'
      using errcode = '22023';
  end if;

  if v_role_clean not in ('salon', 'kitchen', 'takeaway') then
    raise exception 'Rol operativo inválido. Debe ser salon, kitchen o takeaway.'
      using errcode = '22023';
  end if;

  if not private.is_strong_password(p_password) then
    raise exception 'La contraseña debe tener mínimo 10 caracteres e incluir al menos una mayúscula, una minúscula y un número.'
      using errcode = '22023';
  end if;

  v_internal_email := v_username || '@menu3d.internal';

  if exists (select 1 from public.user_profiles where lower(username) = v_username)
     or exists (select 1 from auth.users where lower(email) = v_internal_email) then
    raise exception 'El nombre de usuario "%" ya está registrado. Elige otro.', v_username
      using errcode = '23505';
  end if;

  v_user_id := extensions.gen_random_uuid();

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token
  )
  values (
    '00000000-0000-0000-0000-000000000000',
    v_user_id,
    'authenticated',
    'authenticated',
    v_internal_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')),
    v_created_at,
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('username', v_username, 'full_name', v_full_name, 'restaurant_id', v_tenant::text),
    v_created_at, v_created_at, '', '', '', ''
  );

  insert into auth.identities (
    id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  )
  values (
    extensions.gen_random_uuid(),
    v_user_id,
    v_user_id::text,
    jsonb_build_object('sub', v_user_id::text, 'email', v_internal_email, 'email_verified', true),
    'email',
    v_created_at, v_created_at, v_created_at
  );

  insert into public.user_profiles (id, role, restaurant_id, username, full_name, is_active, created_at, updated_at)
  values (v_user_id, v_role_clean::public.app_role, v_tenant, v_username, v_full_name, true, v_created_at, v_created_at);

  return jsonb_build_object(
    'id',         v_user_id,
    'username',   v_username,
    'full_name',  v_full_name,
    'role',       v_role_clean,
    'is_active',  true,
    'created_at', v_created_at,
    'updated_at', v_created_at
  );
end;
$$;

revoke all on function public.create_restaurant_staff(text, text, text, text) from public, anon;
grant execute on function public.create_restaurant_staff(text, text, text, text) to authenticated;

-- 6.6 public.update_restaurant_staff(p_user_id, p_full_name, p_role, p_is_active, p_new_password)
create or replace function public.update_restaurant_staff(
  p_user_id      uuid,
  p_full_name    text,
  p_role         text,
  p_is_active    boolean,
  p_new_password text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant     uuid := private.current_restaurant_id();
  v_full_name  text := left(btrim(regexp_replace(coalesce(p_full_name, ''), '[<>]', '', 'g')), 120);
  v_role_clean text := lower(btrim(coalesce(p_role, '')));
  v_target     public.user_profiles%rowtype;
begin
  if v_tenant is null then
    raise exception 'No autorizado: solo el administrador del restaurante puede editar el equipo.'
      using errcode = '42501';
  end if;

  if p_user_id is null then
    raise exception 'Identificador de colaborador requerido.' using errcode = '22023';
  end if;

  select * into v_target
  from public.user_profiles
  where id = p_user_id
    and restaurant_id = v_tenant
    and role in ('salon', 'kitchen', 'takeaway')
  limit 1;

  if not found then
    raise exception 'No se encontró este colaborador dentro de tu restaurante.'
      using errcode = 'P0002';
  end if;

  if char_length(v_full_name) < 2 then
    raise exception 'El nombre completo debe tener al menos 2 caracteres.'
      using errcode = '22023';
  end if;

  if v_role_clean not in ('salon', 'kitchen', 'takeaway') then
    raise exception 'Rol operativo inválido. Debe ser salon, kitchen o takeaway.'
      using errcode = '22023';
  end if;

  if p_new_password is not null and btrim(p_new_password) <> '' then
    if not private.is_strong_password(p_new_password) then
      raise exception 'La nueva contraseña debe tener mínimo 10 caracteres e incluir mayúscula, minúscula y número.'
        using errcode = '22023';
    end if;

    update auth.users
    set encrypted_password = extensions.crypt(p_new_password, extensions.gen_salt('bf')),
        updated_at         = now()
    where id = p_user_id;
  end if;

  update public.user_profiles
  set full_name  = v_full_name,
      role       = v_role_clean::public.app_role,
      is_active  = coalesce(p_is_active, v_target.is_active),
      updated_at = now()
  where id = p_user_id
  returning * into v_target;

  return jsonb_build_object(
    'id',         v_target.id,
    'username',   v_target.username,
    'full_name',  v_target.full_name,
    'role',       v_target.role,
    'is_active',  v_target.is_active,
    'created_at', v_target.created_at,
    'updated_at', v_target.updated_at
  );
end;
$$;

revoke all on function public.update_restaurant_staff(uuid, text, text, boolean, text) from public, anon;
grant execute on function public.update_restaurant_staff(uuid, text, text, boolean, text) to authenticated;

commit;
