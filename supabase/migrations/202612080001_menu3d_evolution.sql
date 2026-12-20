-- =============================================================================
--  MENU3D · MIGRACIÓN DE EVOLUCIÓN COMPLETA
--  Archivo: supabase/migrations/202612080001_menu3d_evolution.sql
--
--  Ejecutar en: Supabase Dashboard → SQL Editor (rol postgres).
--  100% Idempotente: puede re-ejecutarse sin perder datos existentes.
--
--  Incluye:
--   1. Columnas `table_count`, `reservations_enabled`, `sinpe_phone`,
--      `description` en `public.restaurants`.
--   2. Permisos seguros (RLS + trigger lista blanca) para que `restaurant_admin`
--      edite su propio restaurante (logo, colores, mesas, reservas) y suba
--      logos en Storage `{restaurant_id}/branding/`.
--   3. Tablas multi-tenant con FKs, CHECKs e índices:
--        - `public.orders`       (pedidos de salón y desde casa)
--        - `public.waiter_calls` (llamados al mozo y solicitudes de cuenta)
--        - `public.reservations` (reservas de mesa)
--   4. RPCs `SECURITY DEFINER` seguros para comensales anónimos:
--        - `public.create_public_order(...)` (recalcula precios en servidor)
--        - `public.create_public_waiter_call(...)`
--        - `public.create_public_reservation(...)`
--        - `public.get_public_order_status(...)`
--   5. Actualización de `get_public_menu`, `get_my_context` y
--      `get_restaurants_with_owners`.
--   6. Supabase Realtime (`postgres_changes`) habilitado para `orders`,
--      `waiter_calls` y `reservations`.
-- =============================================================================

begin;

-- =============================================================================
-- 1. NUEVAS COLUMNAS EN public.restaurants
-- =============================================================================
alter table public.restaurants
  add column if not exists table_count integer not null default 0,
  add column if not exists reservations_enabled boolean not null default false,
  add column if not exists sinpe_phone text,
  add column if not exists description text not null default '';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'restaurants_table_count_range'
  ) then
    alter table public.restaurants
      add constraint restaurants_table_count_range
      check (table_count between 0 and 200);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'restaurants_sinpe_phone_check'
  ) then
    alter table public.restaurants
      add constraint restaurants_sinpe_phone_check
      check (
        sinpe_phone is null
        or (char_length(btrim(sinpe_phone)) between 4 and 32 and sinpe_phone !~ '[<>]')
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'restaurants_description_check'
  ) then
    alter table public.restaurants
      add constraint restaurants_description_check
      check (char_length(description) <= 400 and description !~ '[<>]');
  end if;
end
$$;

-- =============================================================================
-- 2. RLS + TRIGGER PARA QUE restaurant_admin EDITE SOLO SU PROPIO RESTAURANTE
--    Protege columnas reservadas al superadmin (`id`, `slug`, `is_active`).
-- =============================================================================
create or replace function private.enforce_restaurant_admin_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.is_trusted_backend() or private.is_superadmin() then
    return new;
  end if;

  if new.id is distinct from old.id then
    raise exception 'No autorizado: el identificador del restaurante es inmutable'
      using errcode = '42501';
  end if;

  if new.slug is distinct from old.slug then
    raise exception 'No autorizado: solo el Administrador General puede cambiar el slug'
      using errcode = '42501';
  end if;

  if new.is_active is distinct from old.is_active then
    raise exception 'No autorizado: solo el Administrador General puede pausar o activar la suscripción'
      using errcode = '42501';
  end if;

  if new.created_at is distinct from old.created_at then
    new.created_at := old.created_at;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_20_restaurants_admin_columns on public.restaurants;
create trigger trg_20_restaurants_admin_columns
  before update on public.restaurants
  for each row execute function private.enforce_restaurant_admin_columns();

drop policy if exists restaurants_tenant_update on public.restaurants;
create policy restaurants_tenant_update
  on public.restaurants
  for update
  to authenticated
  using      (id = (select private.current_restaurant_id()))
  with check (id = (select private.current_restaurant_id()));

-- Permitir que restaurant_admin también gestione el logo en {restaurant_id}/branding/
drop policy if exists "m3d_images_insert_managers" on storage.objects;
create policy "m3d_images_insert_managers"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'menu-images'
    and array_length(storage.foldername(name), 1) = 2
    and lower(storage.extension(name)) = 'webp'
    and (storage.foldername(name))[2] in ('products', 'branding')
    and (
      (
        (select private.is_superadmin())
        and exists (
          select 1 from public.restaurants r
          where r.id::text = (storage.foldername(name))[1]
        )
      )
      or (storage.foldername(name))[1] = (select private.current_restaurant_id())::text
    )
  );

drop policy if exists "m3d_images_update_managers" on storage.objects;
create policy "m3d_images_update_managers"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'menu-images'
    and (
      (select private.is_superadmin())
      or (
        (storage.foldername(name))[1] = (select private.current_restaurant_id())::text
        and (storage.foldername(name))[2] in ('products', 'branding')
      )
    )
  )
  with check (
    bucket_id = 'menu-images'
    and array_length(storage.foldername(name), 1) = 2
    and lower(storage.extension(name)) = 'webp'
    and (storage.foldername(name))[2] in ('products', 'branding')
    and (
      (select private.is_superadmin())
      or (storage.foldername(name))[1] = (select private.current_restaurant_id())::text
    )
  );

drop policy if exists "m3d_images_delete_managers" on storage.objects;
create policy "m3d_images_delete_managers"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'menu-images'
    and (
      (select private.is_superadmin())
      or (
        (storage.foldername(name))[1] = (select private.current_restaurant_id())::text
        and (storage.foldername(name))[2] in ('products', 'branding')
      )
    )
  );

-- =============================================================================
-- 3. TABLA public.orders (Pedidos de Salón y Pedidos desde Casa)
-- =============================================================================
create table if not exists public.orders (
  id               uuid          primary key default gen_random_uuid(),
  restaurant_id    uuid          not null references public.restaurants (id) on delete cascade,
  order_code       text          not null default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6)),
  order_type       text          not null,
  table_number     text,
  customer_name    text          not null default '',
  customer_phone   text          not null default '',
  customer_address text          not null default '',
  notes            text          not null default '',
  items            jsonb         not null default '[]'::jsonb,
  total            numeric(10,2) not null default 0,
  status           text          not null default 'pending_acceptance',
  accepted_at      timestamptz,
  preparing_at     timestamptz,
  ready_at         timestamptz,
  delivered_at     timestamptz,
  created_at       timestamptz   not null default now(),
  updated_at       timestamptz   not null default now(),

  constraint orders_type_valid
    check (order_type in ('dine_in', 'takeaway')),
  constraint orders_status_valid
    check (status in ('pending_acceptance', 'accepted', 'preparing', 'ready', 'delivered', 'cancelled')),
  constraint orders_table_valid
    check (table_number is null or (char_length(btrim(table_number)) between 1 and 20 and table_number !~ '[<>]')),
  constraint orders_customer_name_valid
    check (char_length(customer_name) <= 120 and customer_name !~ '[<>]'),
  constraint orders_customer_phone_valid
    check (char_length(customer_phone) <= 32 and customer_phone !~ '[<>]'),
  constraint orders_customer_address_valid
    check (char_length(customer_address) <= 300 and customer_address !~ '[<>]'),
  constraint orders_notes_valid
    check (char_length(notes) <= 500 and notes !~ '[<>]'),
  constraint orders_items_non_empty_array
    check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) > 0),
  constraint orders_total_range
    check (total >= 0 and total <= 999999.99),
  constraint orders_origin_requirements
    check (
      (order_type = 'dine_in' and table_number is not null)
      or (order_type = 'takeaway' and char_length(btrim(customer_name)) >= 2)
    )
);

comment on table public.orders is 'Pedidos en tiempo real. Entran siempre en pending_acceptance en /salon o /pedidos-casa antes de pasar a /cocina.';

create index if not exists orders_tenant_status_created_idx
  on public.orders (restaurant_id, status, created_at desc);
create index if not exists orders_tenant_type_status_idx
  on public.orders (restaurant_id, order_type, status, created_at desc);
create index if not exists orders_tenant_created_idx
  on public.orders (restaurant_id, created_at desc);

drop trigger if exists trg_10_orders_tenant on public.orders;
create trigger trg_10_orders_tenant
  before insert or update on public.orders
  for each row execute function private.enforce_tenant_scope();

drop trigger if exists trg_90_orders_touch on public.orders;
create trigger trg_90_orders_touch
  before update on public.orders
  for each row execute function private.touch_updated_at();

revoke all on public.orders from anon, authenticated;
grant select, insert, update, delete on public.orders to authenticated;

alter table public.orders enable row level security;
alter table public.orders replica identity full;

drop policy if exists orders_tenant_select  on public.orders;
drop policy if exists orders_tenant_insert  on public.orders;
drop policy if exists orders_tenant_update  on public.orders;
drop policy if exists orders_tenant_delete  on public.orders;
drop policy if exists orders_superadmin_all on public.orders;

create policy orders_tenant_select
  on public.orders for select to authenticated
  using (restaurant_id = (select private.current_restaurant_id()));

create policy orders_tenant_insert
  on public.orders for insert to authenticated
  with check (restaurant_id = (select private.current_restaurant_id()));

create policy orders_tenant_update
  on public.orders for update to authenticated
  using      (restaurant_id = (select private.current_restaurant_id()))
  with check (restaurant_id = (select private.current_restaurant_id()));

create policy orders_tenant_delete
  on public.orders for delete to authenticated
  using (restaurant_id = (select private.current_restaurant_id()));

create policy orders_superadmin_all
  on public.orders for all to authenticated
  using      ((select private.is_superadmin()))
  with check ((select private.is_superadmin()));

-- =============================================================================
-- 4. TABLA public.waiter_calls (Llamados al Mozo y Solicitudes de Cuenta)
-- =============================================================================
create table if not exists public.waiter_calls (
  id             uuid        primary key default gen_random_uuid(),
  restaurant_id  uuid        not null references public.restaurants (id) on delete cascade,
  table_number   text        not null,
  call_type      text        not null,
  payment_method text,
  note           text        not null default '',
  status         text        not null default 'pending',
  attended_at    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint waiter_calls_table_valid
    check (char_length(btrim(table_number)) between 1 and 20 and table_number !~ '[<>]'),
  constraint waiter_calls_type_valid
    check (call_type in ('waiter', 'bill')),
  constraint waiter_calls_payment_valid
    check (
      (call_type = 'waiter' and payment_method is null)
      or (call_type = 'bill' and payment_method in ('card', 'cash', 'sinpe'))
    ),
  constraint waiter_calls_note_valid
    check (char_length(note) <= 300 and note !~ '[<>]'),
  constraint waiter_calls_status_valid
    check (status in ('pending', 'attended', 'dismissed'))
);

comment on table public.waiter_calls is 'Alertas en vivo de salón: llamar al mozo o pedir la cuenta (Tarjeta/Efectivo/SINPE).';

create index if not exists waiter_calls_tenant_status_idx
  on public.waiter_calls (restaurant_id, status, created_at desc);

drop trigger if exists trg_10_waiter_calls_tenant on public.waiter_calls;
create trigger trg_10_waiter_calls_tenant
  before insert or update on public.waiter_calls
  for each row execute function private.enforce_tenant_scope();

drop trigger if exists trg_90_waiter_calls_touch on public.waiter_calls;
create trigger trg_90_waiter_calls_touch
  before update on public.waiter_calls
  for each row execute function private.touch_updated_at();

revoke all on public.waiter_calls from anon, authenticated;
grant select, insert, update, delete on public.waiter_calls to authenticated;

alter table public.waiter_calls enable row level security;
alter table public.waiter_calls replica identity full;

drop policy if exists waiter_calls_tenant_select  on public.waiter_calls;
drop policy if exists waiter_calls_tenant_insert  on public.waiter_calls;
drop policy if exists waiter_calls_tenant_update  on public.waiter_calls;
drop policy if exists waiter_calls_tenant_delete  on public.waiter_calls;
drop policy if exists waiter_calls_superadmin_all on public.waiter_calls;

create policy waiter_calls_tenant_select
  on public.waiter_calls for select to authenticated
  using (restaurant_id = (select private.current_restaurant_id()));

create policy waiter_calls_tenant_insert
  on public.waiter_calls for insert to authenticated
  with check (restaurant_id = (select private.current_restaurant_id()));

create policy waiter_calls_tenant_update
  on public.waiter_calls for update to authenticated
  using      (restaurant_id = (select private.current_restaurant_id()))
  with check (restaurant_id = (select private.current_restaurant_id()));

create policy waiter_calls_tenant_delete
  on public.waiter_calls for delete to authenticated
  using (restaurant_id = (select private.current_restaurant_id()));

create policy waiter_calls_superadmin_all
  on public.waiter_calls for all to authenticated
  using      ((select private.is_superadmin()))
  with check ((select private.is_superadmin()));

-- =============================================================================
-- 5. TABLA public.reservations (Reservas de Mesa)
-- =============================================================================
create table if not exists public.reservations (
  id               uuid        primary key default gen_random_uuid(),
  restaurant_id    uuid        not null references public.restaurants (id) on delete cascade,
  customer_name    text        not null,
  customer_phone   text        not null default '',
  party_size       integer     not null,
  reservation_date date        not null,
  reservation_time time        not null,
  notes            text        not null default '',
  status           text        not null default 'pending',
  arrived_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint reservations_name_valid
    check (char_length(btrim(customer_name)) between 2 and 120 and customer_name !~ '[<>]'),
  constraint reservations_phone_valid
    check (char_length(customer_phone) <= 32 and customer_phone !~ '[<>]'),
  constraint reservations_party_size_valid
    check (party_size between 1 and 50),
  constraint reservations_notes_valid
    check (char_length(notes) <= 400 and notes !~ '[<>]'),
  constraint reservations_status_valid
    check (status in ('pending', 'confirmed', 'arrived', 'cancelled', 'no_show'))
);

comment on table public.reservations is 'Reservas de mesa solicitadas desde la carta pública o creadas en /admin.';

create index if not exists reservations_tenant_datetime_idx
  on public.reservations (restaurant_id, reservation_date asc, reservation_time asc);
create index if not exists reservations_tenant_status_idx
  on public.reservations (restaurant_id, status);

drop trigger if exists trg_10_reservations_tenant on public.reservations;
create trigger trg_10_reservations_tenant
  before insert or update on public.reservations
  for each row execute function private.enforce_tenant_scope();

drop trigger if exists trg_90_reservations_touch on public.reservations;
create trigger trg_90_reservations_touch
  before update on public.reservations
  for each row execute function private.touch_updated_at();

revoke all on public.reservations from anon, authenticated;
grant select, insert, update, delete on public.reservations to authenticated;

alter table public.reservations enable row level security;
alter table public.reservations replica identity full;

drop policy if exists reservations_tenant_select  on public.reservations;
drop policy if exists reservations_tenant_insert  on public.reservations;
drop policy if exists reservations_tenant_update  on public.reservations;
drop policy if exists reservations_tenant_delete  on public.reservations;
drop policy if exists reservations_superadmin_all on public.reservations;

create policy reservations_tenant_select
  on public.reservations for select to authenticated
  using (restaurant_id = (select private.current_restaurant_id()));

create policy reservations_tenant_insert
  on public.reservations for insert to authenticated
  with check (restaurant_id = (select private.current_restaurant_id()));

create policy reservations_tenant_update
  on public.reservations for update to authenticated
  using      (restaurant_id = (select private.current_restaurant_id()))
  with check (restaurant_id = (select private.current_restaurant_id()));

create policy reservations_tenant_delete
  on public.reservations for delete to authenticated
  using (restaurant_id = (select private.current_restaurant_id()));

create policy reservations_superadmin_all
  on public.reservations for all to authenticated
  using      ((select private.is_superadmin()))
  with check ((select private.is_superadmin()));

-- =============================================================================
-- 6. RPCs SEGUROS PARA COMENSALES ANÓNIMOS (SECURITY DEFINER)
--    Validan tenant activo, disponibilidad y recalculan totales en servidor.
-- =============================================================================

-- 6.1 Crear pedido público (siempre entra en 'pending_acceptance')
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
  v_item         jsonb;
  v_prod_id      uuid;
  v_qty          integer;
  v_item_note    text;
  v_prod_rec     record;
  v_clean_items  jsonb := '[]'::jsonb;
  v_total        numeric(10,2) := 0;
  v_clean_table  text;
  v_clean_name   text;
  v_clean_phone  text;
  v_clean_addr   text;
  v_clean_notes  text;
  v_created      public.orders%rowtype;
begin
  if p_order_type not in ('dine_in', 'takeaway') then
    raise exception 'Tipo de pedido inválido.' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.restaurants r
    where r.id = p_restaurant_id and r.is_active
  ) then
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

  if p_order_type = 'dine_in' and v_clean_table is null then
    raise exception 'Se requiere el número de mesa para pedidos en salón.' using errcode = '22023';
  end if;

  if p_order_type = 'takeaway' and char_length(v_clean_name) < 2 then
    raise exception 'Ingresa tu nombre para confirmar el pedido desde casa.' using errcode = '22023';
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

-- 6.2 Consultar estado de un pedido público sin exponer PII
create or replace function public.get_public_order_status(
  p_order_id      uuid,
  p_restaurant_id uuid
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id',         o.id,
    'order_code', o.order_code,
    'status',     o.status,
    'updated_at', o.updated_at
  )
  from public.orders o
  where o.id = p_order_id
    and o.restaurant_id = p_restaurant_id
  limit 1;
$$;

revoke all on function public.get_public_order_status(uuid, uuid) from public;
grant execute on function public.get_public_order_status(uuid, uuid) to anon, authenticated;

-- 6.3 Crear llamado al mozo o solicitud de cuenta (Tarjeta / Efectivo / SINPE)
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
  v_clean_table text;
  v_clean_note  text;
  v_method      text;
  v_created     public.waiter_calls%rowtype;
begin
  if not exists (
    select 1 from public.restaurants r
    where r.id = p_restaurant_id and r.is_active
  ) then
    raise exception 'El restaurante no está activo o no existe.' using errcode = 'P0002';
  end if;

  v_clean_table := left(btrim(regexp_replace(coalesce(p_table_number, ''), '[<>]', '', 'g')), 20);
  if char_length(v_clean_table) < 1 then
    raise exception 'Se requiere el número de mesa.' using errcode = '22023';
  end if;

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

-- 6.4 Crear reserva pública (solo si el restaurante tiene reservations_enabled = true)
create or replace function public.create_public_reservation(
  p_restaurant_id    uuid,
  p_customer_name    text,
  p_customer_phone   text,
  p_party_size       integer,
  p_reservation_date date,
  p_reservation_time time,
  p_notes            text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean_name  text;
  v_clean_phone text;
  v_clean_notes text;
  v_created     public.reservations%rowtype;
begin
  if not exists (
    select 1 from public.restaurants r
    where r.id = p_restaurant_id
      and r.is_active
      and r.reservations_enabled
  ) then
    raise exception 'Las reservas en línea no están habilitadas para este restaurante.' using errcode = '42501';
  end if;

  v_clean_name  := left(btrim(regexp_replace(coalesce(p_customer_name, ''), '[<>]', '', 'g')), 120);
  v_clean_phone := left(btrim(regexp_replace(coalesce(p_customer_phone, ''), '[<>]', '', 'g')), 32);
  v_clean_notes := left(btrim(regexp_replace(coalesce(p_notes, ''), '[<>]', '', 'g')), 400);

  if char_length(v_clean_name) < 2 then
    raise exception 'Escribe tu nombre completo para la reserva.' using errcode = '22023';
  end if;

  if p_party_size is null or p_party_size < 1 or p_party_size > 50 then
    raise exception 'La cantidad de personas debe estar entre 1 y 50.' using errcode = '22023';
  end if;

  if p_reservation_date is null or p_reservation_date < current_date - 1 then
    raise exception 'Selecciona una fecha válida para tu reserva.' using errcode = '22023';
  end if;

  if p_reservation_time is null then
    raise exception 'Selecciona la hora de tu reserva.' using errcode = '22023';
  end if;

  insert into public.reservations (
    restaurant_id,
    customer_name,
    customer_phone,
    party_size,
    reservation_date,
    reservation_time,
    notes,
    status
  )
  values (
    p_restaurant_id,
    v_clean_name,
    v_clean_phone,
    p_party_size,
    p_reservation_date,
    p_reservation_time,
    v_clean_notes,
    'pending'
  )
  returning * into v_created;

  return jsonb_build_object(
    'id',               v_created.id,
    'customer_name',    v_created.customer_name,
    'party_size',       v_created.party_size,
    'reservation_date', v_created.reservation_date,
    'reservation_time', v_created.reservation_time,
    'status',           v_created.status,
    'created_at',       v_created.created_at
  );
end;
$$;

revoke all on function public.create_public_reservation(uuid, text, text, integer, date, time, text) from public;
grant execute on function public.create_public_reservation(uuid, text, text, integer, date, time, text) to anon, authenticated;

-- =============================================================================
-- 7. ACTUALIZACIÓN DE RPCs EXISTENTES CON LOS NUEVOS CAMPOS DE RESTAURANTE
-- =============================================================================
create or replace function public.get_public_menu(p_slug text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'restaurant', jsonb_build_object(
      'id',                   r.id,
      'slug',                 r.slug,
      'name',                 r.name,
      'logo_url',             r.logo_url,
      'primary_color',        r.primary_color,
      'bg_color',             r.bg_color,
      'text_color',           r.text_color,
      'currency',             r.currency,
      'table_count',          r.table_count,
      'reservations_enabled', r.reservations_enabled,
      'sinpe_phone',          r.sinpe_phone,
      'description',          r.description
    ),
    'categories', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id',            c.id,
          'name',          c.name,
          'display_order', c.display_order,
          'products', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'id',             p.id,
                'name',           p.name,
                'description',    p.description,
                'price',          p.price,
                'image_2d_url',   p.image_2d_url,
                'model_glb_url',  p.model_glb_url,
                'model_usdz_url', p.model_usdz_url,
                'is_signature',   p.is_signature,
                'is_available',   p.is_available
              )
              order by p.is_signature desc, p.name
            )
            from public.products p
            where p.category_id = c.id
          ), '[]'::jsonb)
        )
        order by c.display_order, c.name
      )
      from public.categories c
      where c.restaurant_id = r.id
        and c.is_active
    ), '[]'::jsonb)
  )
  from public.restaurants r
  where r.slug = lower(btrim(p_slug))
    and r.is_active
  limit 1;
$$;

revoke all on function public.get_public_menu(text) from public;
grant execute on function public.get_public_menu(text) to anon, authenticated;

create or replace function public.get_my_context()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'user_id', up.id,
    'role',    up.role,
    'restaurant', case
      when r.id is null then null
      else jsonb_build_object(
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
        'sinpe_phone',          r.sinpe_phone,
        'description',          r.description
      )
    end
  )
  from public.user_profiles up
  left join public.restaurants r on r.id = up.restaurant_id
  where up.id = (select auth.uid());
$$;

revoke all on function public.get_my_context() from public, anon;
grant execute on function public.get_my_context() to authenticated;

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

-- =============================================================================
-- 8. SUPABASE REALTIME (postgres_changes) PARA OPERACIÓN EN VIVO
-- =============================================================================
do $$
declare
  v_tbl text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_tbl in array array[
      'restaurants',
      'categories',
      'products',
      'orders',
      'waiter_calls',
      'reservations'
    ] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_tbl
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_tbl);
      end if;
    end loop;
  end if;
end
$$;

commit;
