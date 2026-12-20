-- =============================================================================
--  MENU4D-CR · IMPUESTOS COSTA RICA (IVA 13% + SERVICIO 10%) Y SOPORTE BILINGÜE USD
--  Archivo: supabase/migrations/202612200001_tax_and_service_config.sql
--
--  Ejecutar en: Supabase Dashboard → SQL Editor (rol postgres).
--  100% Idempotente: puede re-ejecutarse sin destruir datos existentes.
--
--  Incluye:
--   1. Columnas fiscales y tipo de cambio en `public.restaurants`:
--        - `iva_rate` (numeric(5,2), default 13.00)
--        - `service_charge_rate` (numeric(5,2), default 10.00)
--        - `prices_include_tax` (boolean, default false)
--        - `exchange_rate_usd` (numeric(8,2), default 510.00)
--   2. Columnas opcionales de traducción en `public.products`:
--        - `name_en`, `description_en`
--   3. Columnas fiscales de auditoría en `public.orders`:
--        - `subtotal_amount`, `iva_amount`, `service_amount`
--   4. Actualización de `public.create_public_order(...)` con cálculo fiscal
--      estricto en servidor (nunca confía en el cliente).
--   5. Actualización de `public.get_public_menu`, `public.get_my_context` y
--      confirmación de `private.enforce_restaurant_admin_columns()`.
-- =============================================================================

begin;

-- =============================================================================
-- 1. COLUMNAS FISCALES Y TIPO DE CAMBIO EN public.restaurants
-- =============================================================================
alter table public.restaurants
  add column if not exists iva_rate            numeric(5,2) not null default 13.00,
  add column if not exists service_charge_rate numeric(5,2) not null default 10.00,
  add column if not exists prices_include_tax  boolean      not null default false,
  add column if not exists exchange_rate_usd   numeric(8,2) not null default 510.00;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'restaurants_iva_rate_range'
  ) then
    alter table public.restaurants
      add constraint restaurants_iva_rate_range
      check (iva_rate >= 0 and iva_rate <= 50);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'restaurants_service_rate_range'
  ) then
    alter table public.restaurants
      add constraint restaurants_service_rate_range
      check (service_charge_rate >= 0 and service_charge_rate <= 50);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'restaurants_exchange_rate_range'
  ) then
    alter table public.restaurants
      add constraint restaurants_exchange_rate_range
      check (exchange_rate_usd > 0 and exchange_rate_usd <= 100000);
  end if;
end
$$;

-- =============================================================================
-- 2. TRADUCCIONES OPCIONALES EN public.products
-- =============================================================================
alter table public.products
  add column if not exists name_en        text,
  add column if not exists description_en text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'products_name_en_valid'
  ) then
    alter table public.products
      add constraint products_name_en_valid
      check (name_en is null or (char_length(name_en) <= 120 and name_en !~ '[<>]'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'products_description_en_valid'
  ) then
    alter table public.products
      add constraint products_description_en_valid
      check (description_en is null or (char_length(description_en) <= 600 and description_en !~ '[<>]'));
  end if;
end
$$;

-- =============================================================================
-- 3. DESGLOSE FISCAL EN public.orders
-- =============================================================================
alter table public.orders
  add column if not exists subtotal_amount numeric(10,2) not null default 0,
  add column if not exists iva_amount      numeric(10,2) not null default 0,
  add column if not exists service_amount  numeric(10,2) not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'orders_subtotal_range'
  ) then
    alter table public.orders
      add constraint orders_subtotal_range
      check (subtotal_amount >= 0 and subtotal_amount <= 999999.99);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'orders_iva_range'
  ) then
    alter table public.orders
      add constraint orders_iva_range
      check (iva_amount >= 0 and iva_amount <= 999999.99);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'orders_service_range'
  ) then
    alter table public.orders
      add constraint orders_service_range
      check (service_amount >= 0 and service_amount <= 999999.99);
  end if;
end
$$;

-- Backfill seguro para órdenes anteriores a esta migración
update public.orders
set subtotal_amount = total
where subtotal_amount = 0
  and iva_amount = 0
  and service_amount = 0
  and total > 0;

-- =============================================================================
-- 4. CONFIRMAR TRIGGER DE COLUMNAS EDITABLES POR restaurant_admin
--    Permite editar iva_rate, service_charge_rate, prices_include_tax y
--    exchange_rate_usd manteniendo bloqueados id, slug e is_active.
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

-- =============================================================================
-- 5. RPC public.create_public_order CON CÁLCULO FISCAL EN SERVIDOR
--    - Si prices_include_tax = false:
--        subtotal = suma de ítems
--        iva_amount = round(subtotal * iva_rate / 100, 2)
--        service_amount = (dine_in ? round(subtotal * service_charge_rate / 100, 2) : 0)
--        total = subtotal + iva_amount + service_amount
--    - Si prices_include_tax = true:
--        total = suma de ítems y se desglosan internamente subtotal, IVA y servicio
--        sin cobrar doble impuesto.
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
  v_rest_rec         record;
  v_item             jsonb;
  v_prod_id          uuid;
  v_qty              integer;
  v_item_note        text;
  v_prod_rec         record;
  v_clean_items      jsonb := '[]'::jsonb;
  v_items_sum        numeric(10,2) := 0;
  v_eff_iva_rate     numeric(5,2) := 13.00;
  v_eff_service_rate numeric(5,2) := 0.00;
  v_divisor          numeric(10,6) := 1.000000;
  v_subtotal         numeric(10,2) := 0;
  v_iva_amount       numeric(10,2) := 0;
  v_service_amount   numeric(10,2) := 0;
  v_total            numeric(10,2) := 0;
  v_clean_table      text;
  v_table_int        integer;
  v_clean_name       text;
  v_clean_phone      text;
  v_clean_addr       text;
  v_clean_notes      text;
  v_created          public.orders%rowtype;
begin
  if p_order_type not in ('dine_in', 'takeaway') then
    raise exception 'Tipo de pedido inválido.' using errcode = '22023';
  end if;

  select
    r.id,
    r.table_count,
    coalesce(r.iva_rate, 13.00) as iva_rate,
    coalesce(r.service_charge_rate, 10.00) as service_charge_rate,
    coalesce(r.prices_include_tax, false) as prices_include_tax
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

    v_items_sum := v_items_sum + (v_prod_rec.price * v_qty);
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

  v_eff_iva_rate := greatest(0, v_rest_rec.iva_rate);
  v_eff_service_rate := case
    when p_order_type = 'dine_in' then greatest(0, v_rest_rec.service_charge_rate)
    else 0
  end;

  if v_rest_rec.prices_include_tax then
    v_total := round(v_items_sum, 2);
    v_divisor := 1.0 + ((v_eff_iva_rate + v_eff_service_rate) / 100.0);
    v_subtotal := round(v_total / v_divisor, 2);
    if v_eff_service_rate > 0 then
      v_iva_amount := round(v_subtotal * v_eff_iva_rate / 100.0, 2);
      v_service_amount := greatest(0, round(v_total - v_subtotal - v_iva_amount, 2));
    else
      v_service_amount := 0;
      v_iva_amount := greatest(0, round(v_total - v_subtotal, 2));
    end if;
  else
    v_subtotal := round(v_items_sum, 2);
    v_iva_amount := round(v_subtotal * v_eff_iva_rate / 100.0, 2);
    v_service_amount := round(v_subtotal * v_eff_service_rate / 100.0, 2);
    v_total := round(v_subtotal + v_iva_amount + v_service_amount, 2);
  end if;

  insert into public.orders (
    restaurant_id,
    order_type,
    table_number,
    customer_name,
    customer_phone,
    customer_address,
    notes,
    items,
    subtotal_amount,
    iva_amount,
    service_amount,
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
    v_subtotal,
    v_iva_amount,
    v_service_amount,
    v_total,
    'pending_acceptance'
  )
  returning * into v_created;

  return jsonb_build_object(
    'id',              v_created.id,
    'order_code',      v_created.order_code,
    'order_type',      v_created.order_type,
    'table_number',    v_created.table_number,
    'status',          v_created.status,
    'items',           v_created.items,
    'subtotal_amount', v_created.subtotal_amount,
    'iva_amount',      v_created.iva_amount,
    'service_amount',  v_created.service_amount,
    'total',           v_created.total,
    'created_at',      v_created.created_at
  );
end;
$$;

revoke all on function public.create_public_order(uuid, text, jsonb, text, text, text, text, text) from public;
grant execute on function public.create_public_order(uuid, text, jsonb, text, text, text, text, text) to anon, authenticated;

-- =============================================================================
-- 6. ACTUALIZAR public.get_public_menu Y public.get_my_context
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
      'description',          r.description,
      'exchange_rate_usd',    r.exchange_rate_usd,
      'iva_rate',             r.iva_rate,
      'service_charge_rate',  r.service_charge_rate,
      'prices_include_tax',   r.prices_include_tax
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
                'name_en',        p.name_en,
                'description',    p.description,
                'description_en', p.description_en,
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
    r.description as r_description,
    r.exchange_rate_usd as r_exchange_rate_usd,
    r.iva_rate as r_iva_rate,
    r.service_charge_rate as r_service_charge_rate,
    r.prices_include_tax as r_prices_include_tax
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
        'description',          v_rec.r_description,
        'exchange_rate_usd',    v_rec.r_exchange_rate_usd,
        'iva_rate',             v_rec.r_iva_rate,
        'service_charge_rate',  v_rec.r_service_charge_rate,
        'prices_include_tax',   v_rec.r_prices_include_tax
      )
    end
  );
end;
$$;

revoke all on function public.get_my_context() from public, anon;
grant execute on function public.get_my_context() to authenticated;

commit;
