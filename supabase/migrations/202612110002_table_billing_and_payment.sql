-- =============================================================================
--  MENU3D · CONTROL DE COBRO POR MESA Y VALIDACIÓN DE PAGOS
--  Archivo: supabase/migrations/202612110002_table_billing_and_payment.sql
--
--  Ejecutar en: Supabase Dashboard → SQL Editor (rol postgres).
--  100% Idempotente: puede re-ejecutarse sin destruir datos existentes.
--
--  Incluye:
--   1. Columnas `payment_status` ('unpaid' | 'paid'), `payment_method`
--      ('card' | 'cash' | 'sinpe') y `paid_at` en `public.orders`.
--   2. RPC `public.mark_table_paid(p_table_number, p_payment_method)` para
--      cerrar y validar el cobro total de una mesa desde `/salon` (y marcar
--      automáticamente como atendidas sus solicitudes pendientes de cuenta).
--   3. RPC `public.mark_order_paid(p_order_id, p_payment_method)` para
--      registrar el pago de un pedido individual (salón o pedidos casa).
-- =============================================================================

begin;

-- =============================================================================
-- 1. COLUMNAS DE PAGO EN public.orders
-- =============================================================================
alter table public.orders
  add column if not exists payment_status text not null default 'unpaid',
  add column if not exists payment_method text,
  add column if not exists paid_at        timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'orders_payment_status_valid'
  ) then
    alter table public.orders
      add constraint orders_payment_status_valid
      check (payment_status in ('unpaid', 'paid'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'orders_payment_method_valid'
  ) then
    alter table public.orders
      add constraint orders_payment_method_valid
      check (
        payment_method is null
        or payment_method in ('card', 'cash', 'sinpe')
      );
  end if;
end
$$;

create index if not exists orders_tenant_payment_idx
  on public.orders (restaurant_id, order_type, payment_status, created_at desc)
  where status <> 'cancelled';

-- =============================================================================
-- 2. RPC: COBRAR Y CERRAR MESA COMPLETA (restaurant_admin o salon)
-- =============================================================================
create or replace function public.mark_table_paid(
  p_table_number   text,
  p_payment_method text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant      uuid := private.current_staff_restaurant_id();
  v_role        public.app_role := private.current_staff_role();
  v_clean_table text := btrim(coalesce(p_table_number, ''));
  v_method      text := lower(btrim(coalesce(p_payment_method, '')));
  v_paid_at     timestamptz := now();
  v_count       integer := 0;
  v_total_paid  numeric(10,2) := 0;
begin
  if v_tenant is null or v_role not in ('restaurant_admin', 'salon') then
    raise exception 'No autorizado: solo Salón o Administración pueden cobrar mesas.'
      using errcode = '42501';
  end if;

  if char_length(v_clean_table) < 1 then
    raise exception 'Indica el número de mesa a cobrar.' using errcode = '22023';
  end if;

  if v_method not in ('card', 'cash', 'sinpe') then
    raise exception 'Selecciona un método de pago válido (Tarjeta, Efectivo o SINPE).'
      using errcode = '22023';
  end if;

  with updated_orders as (
    update public.orders
    set payment_status = 'paid',
        payment_method = v_method,
        paid_at        = v_paid_at,
        status         = case when status = 'ready' then 'delivered' else status end,
        delivered_at   = case when status = 'ready' and delivered_at is null then v_paid_at else delivered_at end,
        updated_at     = v_paid_at
    where restaurant_id  = v_tenant
      and order_type     = 'dine_in'
      and table_number   = v_clean_table
      and status        <> 'cancelled'
      and payment_status = 'unpaid'
    returning total
  )
  select count(*)::integer, coalesce(sum(total), 0)::numeric(10,2)
    into v_count, v_total_paid
  from updated_orders;

  -- Marca automáticamente como atendidas las solicitudes de cuenta pendientes de esa mesa
  update public.waiter_calls
  set status      = 'attended',
      attended_at = v_paid_at,
      updated_at  = v_paid_at
  where restaurant_id = v_tenant
    and table_number  = v_clean_table
    and call_type     = 'bill'
    and status        = 'pending';

  return jsonb_build_object(
    'table_number',   v_clean_table,
    'orders_paid',    v_count,
    'total_paid',     v_total_paid,
    'payment_method', v_method,
    'paid_at',        v_paid_at
  );
end;
$$;

revoke all on function public.mark_table_paid(text, text) from public, anon;
grant execute on function public.mark_table_paid(text, text) to authenticated;

-- =============================================================================
-- 3. RPC: REGISTRAR PAGO DE UN PEDIDO INDIVIDUAL (restaurant_admin, salon, takeaway)
-- =============================================================================
create or replace function public.mark_order_paid(
  p_order_id       uuid,
  p_payment_method text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant  uuid := private.current_staff_restaurant_id();
  v_role    public.app_role := private.current_staff_role();
  v_method  text := lower(btrim(coalesce(p_payment_method, '')));
  v_paid_at timestamptz := now();
  v_order   public.orders%rowtype;
begin
  if v_tenant is null or v_role not in ('restaurant_admin', 'salon', 'takeaway') then
    raise exception 'No autorizado para registrar pagos.' using errcode = '42501';
  end if;

  if v_method not in ('card', 'cash', 'sinpe') then
    raise exception 'Selecciona un método de pago válido (Tarjeta, Efectivo o SINPE).'
      using errcode = '22023';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
    and restaurant_id = v_tenant
    and status <> 'cancelled'
  limit 1;

  if not found then
    raise exception 'No se encontró el pedido en tu restaurante.' using errcode = 'P0002';
  end if;

  if v_role = 'salon' and v_order.order_type <> 'dine_in' then
    raise exception 'Solo puedes cobrar pedidos de salón.' using errcode = '42501';
  end if;

  if v_role = 'takeaway' and v_order.order_type <> 'takeaway' then
    raise exception 'Solo puedes cobrar pedidos a domicilio o retiro.' using errcode = '42501';
  end if;

  update public.orders
  set payment_status = 'paid',
      payment_method = v_method,
      paid_at        = v_paid_at,
      updated_at     = v_paid_at
  where id = p_order_id
  returning * into v_order;

  return jsonb_build_object(
    'id',             v_order.id,
    'order_code',     v_order.order_code,
    'payment_status', v_order.payment_status,
    'payment_method', v_order.payment_method,
    'paid_at',        v_order.paid_at,
    'total',          v_order.total
  );
end;
$$;

revoke all on function public.mark_order_paid(uuid, text) from public, anon;
grant execute on function public.mark_order_paid(uuid, text) to authenticated;

commit;
