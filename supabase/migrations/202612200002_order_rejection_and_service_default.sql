-- =============================================================================
--  MENU4D-CR · MOTIVO DE RECHAZO DE PEDIDOS + SERVICIO EN MESA 0% POR DEFECTO
--  Archivo: supabase/migrations/202612200002_order_rejection_and_service_default.sql
--
--  Ejecutar en: Supabase Dashboard → SQL Editor (rol postgres).
--  100% Idempotente: puede re-ejecutarse sin afectar datos existentes.
--
--  Incluye:
--   1. Columna `rejection_reason` (text nullable) en `public.orders` con
--      validación segura (<= 300 caracteres, sin `<` ni `>`).
--   2. Actualización de `public.get_public_order_status` para exponer
--      `rejection_reason` al comensal cuando su pedido sea rechazado.
--   3. Cambio de default de `public.restaurants.service_charge_rate` a `0.00`
--      (desactivado por defecto) y actualización de registros existentes con
--      el default previo de `10.00`.
--   4. Actualización de `public.create_public_order` para usar fallback `0.00`
--      en `service_charge_rate`.
--   5. Limpieza preventiva de textos literales `'null'` / `'undefined'` en
--      campos opcionales (`sinpe_phone`, `description`, `description_en`).
-- =============================================================================

begin;

-- =============================================================================
-- 1. COLUMNA rejection_reason EN public.orders
-- =============================================================================
alter table public.orders
  add column if not exists rejection_reason text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'orders_rejection_reason_valid'
  ) then
    alter table public.orders
      add constraint orders_rejection_reason_valid
      check (
        rejection_reason is null
        or (char_length(rejection_reason) <= 300 and rejection_reason !~ '[<>]')
      );
  end if;
end
$$;

comment on column public.orders.rejection_reason is
  'Motivo obligatorio escrito por Salón o Pedidos Casa al rechazar un pedido (status = cancelled).';

-- =============================================================================
-- 2. EXPONER rejection_reason EN public.get_public_order_status
-- =============================================================================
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
    'id',               o.id,
    'order_code',       o.order_code,
    'status',           o.status,
    'rejection_reason', nullif(btrim(coalesce(o.rejection_reason, '')), ''),
    'updated_at',       o.updated_at
  )
  from public.orders o
  where o.id = p_order_id
    and o.restaurant_id = p_restaurant_id
  limit 1;
$$;

revoke all on function public.get_public_order_status(uuid, uuid) from public;
grant execute on function public.get_public_order_status(uuid, uuid) to anon, authenticated;

-- =============================================================================
-- 3. IMPUESTO DE SERVICIO DESACTIVADO (0.00%) POR DEFECTO
-- =============================================================================
alter table public.restaurants
  alter column service_charge_rate set default 0.00;

update public.restaurants
set service_charge_rate = 0.00
where service_charge_rate = 10.00;

-- =============================================================================
-- 4. ACTUALIZAR FALLBACK DE service_charge_rate EN public.create_public_order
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
    coalesce(r.service_charge_rate, 0.00) as service_charge_rate,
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
-- 5. LIMPIEZA PREVENTIVA DE TEXTOS LITERALES 'null' / 'undefined'
-- =============================================================================
update public.restaurants
set sinpe_phone = null
where sinpe_phone is not null
  and lower(btrim(sinpe_phone)) in ('', 'null', 'undefined');

update public.restaurants
set description = ''
where description is not null
  and lower(btrim(description)) in ('null', 'undefined');

update public.products
set description = ''
where description is not null
  and lower(btrim(description)) in ('null', 'undefined');

update public.products
set description_en = null
where description_en is not null
  and lower(btrim(description_en)) in ('', 'null', 'undefined');

commit;
