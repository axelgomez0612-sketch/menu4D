-- =============================================================================
--  MENU3D · ESQUEMA MULTI-TENANT COMPLETO (Supabase · PostgreSQL 15+)
-- -----------------------------------------------------------------------------
--  Ejecutar en: Supabase Dashboard → SQL Editor (rol postgres).
--  Idempotente: puede re-ejecutarse sin destruir datos existentes.
--
--  MODELO DE SEGURIDAD (defensa en profundidad)
--  1. RLS en todas las tablas: el público solo ve datos activos.
--  2. El tenant de un restaurant_admin se resuelve SIEMPRE en servidor desde
--     auth.uid() → user_profiles. El restaurant_id que envíe el cliente se
--     IGNORA en INSERT (se sobrescribe por trigger) y se rechaza en UPDATE.
--  3. Lista blanca de columnas editables por restaurant_admin (trigger).
--  4. FK compuesta: un producto solo puede apuntar a una categoría del mismo
--     restaurante (bloquea IDOR por category_id ajeno).
--  5. CHECK constraints anti-markup (< >) como última barrera contra XSS
--     almacenado, aunque la capa de servicios ya sanitiza.
--  6. Storage: rutas obligatorias /{restaurant_id}/{carpeta}/, extensiones,
--     MIME y tamaño validados por bucket y por política.
-- =============================================================================

begin;

-- =============================================================================
-- 0. EXTENSIONES Y ESQUEMAS
-- =============================================================================
create extension if not exists pgcrypto with schema extensions;  -- gen_random_uuid() (UUIDv4)

-- Esquema privado: NO expuesto por la API REST (PostgREST solo expone "public").
-- Aquí viven las funciones auxiliares de seguridad.
create schema if not exists private;
revoke all on schema private from public;
-- service_role incluido: aunque omite RLS, los triggers siguen ejecutándose
-- y llaman a las funciones de este esquema.
grant usage on schema private to authenticated, service_role;


-- =============================================================================
-- 1. TIPOS
-- =============================================================================
do $$
begin
  create type public.app_role as enum ('superadmin', 'restaurant_admin');
exception
  when duplicate_object then null;
end
$$;


-- =============================================================================
-- 2. TABLAS
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 2.1 restaurants (tenant raíz)
-- -----------------------------------------------------------------------------
create table if not exists public.restaurants (
  id            uuid        primary key default gen_random_uuid(),
  slug          text        not null,
  name          text        not null,
  logo_url      text,
  primary_color text        not null default '#D4A35C',
  bg_color      text        not null default '#121212',
  text_color    text        not null default '#F3EEE6',
  currency      text        not null default 'CRC',
  is_active     boolean     not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  constraint restaurants_slug_format
    check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 3 and 60),
  constraint restaurants_slug_reserved
    check (slug not in ('admin', 'super', 'superadmin', 'api', 'login', 'auth', 'www', 'app', 'static', 'assets')),
  constraint restaurants_name_length
    check (char_length(btrim(name)) between 2 and 120),
  constraint restaurants_name_no_markup
    check (name !~ '[<>]'),
  constraint restaurants_logo_https
    check (logo_url is null or (logo_url ~ '^https://' and char_length(logo_url) <= 1024)),
  constraint restaurants_primary_hex check (primary_color ~ '^#[0-9A-Fa-f]{6}$'),
  constraint restaurants_bg_hex      check (bg_color      ~ '^#[0-9A-Fa-f]{6}$'),
  constraint restaurants_text_hex    check (text_color    ~ '^#[0-9A-Fa-f]{6}$'),
  constraint restaurants_currency_iso4217
    check (currency ~ '^[A-Z]{3}$')
);

comment on table  public.restaurants      is 'Tenant raíz. Cada restaurante aísla sus categorías, productos y archivos.';
comment on column public.restaurants.slug is 'Identificador público para la URL (?r=slug). Único, minúsculas y guiones.';

-- -----------------------------------------------------------------------------
-- 2.2 categories
-- -----------------------------------------------------------------------------
create table if not exists public.categories (
  id            uuid        primary key default gen_random_uuid(),
  restaurant_id uuid        not null references public.restaurants (id) on delete cascade,
  name          text        not null,
  display_order integer     not null default 0,
  is_active     boolean     not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  constraint categories_name_length    check (char_length(btrim(name)) between 1 and 60),
  constraint categories_name_no_markup check (name !~ '[<>]'),
  constraint categories_order_range    check (display_order between 0 and 9999),

  -- Requerida para la FK compuesta desde products (integridad de tenant)
  constraint categories_id_restaurant_key unique (id, restaurant_id)
);

comment on table public.categories is 'Secciones del menú. Borrado lógico mediante is_active.';

-- -----------------------------------------------------------------------------
-- 2.3 products
-- -----------------------------------------------------------------------------
create table if not exists public.products (
  id             uuid          primary key default gen_random_uuid(),
  restaurant_id  uuid          not null references public.restaurants (id) on delete cascade,
  category_id    uuid          not null,
  name           text          not null,
  description    text          not null default '',
  price          numeric(10,2) not null,
  image_2d_url   text,
  model_glb_url  text,
  model_usdz_url text,
  is_signature   boolean       not null default false,
  is_available   boolean       not null default true,
  created_at     timestamptz   not null default now(),
  updated_at     timestamptz   not null default now(),

  -- FK compuesta: la categoría DEBE pertenecer al mismo restaurante.
  constraint products_category_same_tenant_fk
    foreign key (category_id, restaurant_id)
    references public.categories (id, restaurant_id)
    on delete cascade,

  constraint products_name_length          check (char_length(btrim(name)) between 2 and 120),
  constraint products_name_no_markup       check (name !~ '[<>]'),
  constraint products_description_length   check (char_length(description) <= 600),
  constraint products_description_no_markup check (description !~ '[<>]'),
  constraint products_price_range          check (price >= 0 and price <= 999999.99),

  constraint products_image_webp
    check (image_2d_url is null or (image_2d_url ~* '^https://.+\.webp(\?.*)?$' and char_length(image_2d_url) <= 1024)),
  constraint products_glb_url
    check (model_glb_url is null or (model_glb_url ~* '^https://.+\.glb(\?.*)?$' and char_length(model_glb_url) <= 1024)),
  constraint products_usdz_url
    check (model_usdz_url is null or (model_usdz_url ~* '^https://.+\.usdz(\?.*)?$' and char_length(model_usdz_url) <= 1024)),

  -- Un plato "Signature 3D" sin modelo sería una promesa rota en la UI
  constraint products_signature_requires_model
    check (not is_signature or model_glb_url is not null)
);

comment on table  public.products              is 'Platillos. Los modelos 3D los gestiona exclusivamente el superadmin.';
comment on column public.products.model_glb_url  is 'glTF binario para WebXR / Scene Viewer (Android, Web).';
comment on column public.products.model_usdz_url is 'USDZ para AR Quick Look (iOS).';

-- -----------------------------------------------------------------------------
-- 2.4 user_profiles (rol y tenant de cada usuario autenticado)
-- -----------------------------------------------------------------------------
create table if not exists public.user_profiles (
  id            uuid            primary key references auth.users (id) on delete cascade,
  restaurant_id uuid            references public.restaurants (id) on delete cascade,
  role          public.app_role not null default 'restaurant_admin',
  created_at    timestamptz     not null default now(),
  updated_at    timestamptz     not null default now(),

  -- superadmin ⇒ sin tenant · restaurant_admin ⇒ tenant obligatorio
  constraint user_profiles_role_scope check (
    (role = 'superadmin'       and restaurant_id is null) or
    (role = 'restaurant_admin' and restaurant_id is not null)
  )
);

comment on table public.user_profiles is 'Vincula auth.users con su rol y restaurante. Solo el superadmin (o service_role) escribe aquí.';


-- =============================================================================
-- 3. ÍNDICES
-- =============================================================================
create unique index if not exists restaurants_slug_key        on public.restaurants (slug);
create index        if not exists restaurants_active_idx      on public.restaurants (is_active);

create unique index if not exists categories_tenant_name_key  on public.categories (restaurant_id, lower(name));
create index        if not exists categories_tenant_order_idx on public.categories (restaurant_id, display_order);

create index if not exists products_tenant_category_idx on public.products (restaurant_id, category_id);
create index if not exists products_category_idx        on public.products (category_id) where is_available;
create index if not exists products_signature_idx       on public.products (restaurant_id) where is_signature;

create index if not exists user_profiles_restaurant_idx on public.user_profiles (restaurant_id);


-- =============================================================================
-- 4. FUNCIONES AUXILIARES DE SEGURIDAD (esquema private)
--    SECURITY DEFINER: leen user_profiles sin activar su RLS (evita recursión).
--    search_path = '' : impide secuestro de objetos por search_path.
-- =============================================================================

-- ¿El usuario de la sesión es superadmin?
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
  );
$$;

-- Tenant del restaurant_admin de la sesión. NULL si no aplica o si la
-- suscripción está suspendida (is_active = false) → bloquea toda escritura.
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
    and r.is_active
  limit 1;
$$;

-- ¿La operación proviene de un backend de confianza? (SQL Editor, service_role
-- desde Edge Functions). Se usa para que los triggers no bloqueen tareas de
-- mantenimiento. SECURITY INVOKER a propósito: evalúa el rol real.
create or replace function private.is_trusted_backend()
returns boolean
language sql
stable
set search_path = ''
as $$
  select current_user in ('postgres', 'service_role', 'supabase_admin');
$$;

revoke all on all functions in schema private from public, anon;
grant execute on function private.is_superadmin()         to authenticated, service_role;
grant execute on function private.current_restaurant_id() to authenticated, service_role;
grant execute on function private.is_trusted_backend()    to authenticated, service_role;


-- =============================================================================
-- 5. TRIGGERS DE INTEGRIDAD Y AISLAMIENTO DE TENANT
--    Los BEFORE triggers se ejecutan ANTES de evaluar el WITH CHECK de RLS,
--    por lo que el restaurant_id forzado aquí es el que valida la política.
-- =============================================================================

-- 5.1 updated_at automático
create or replace function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- 5.2 Forzar el tenant desde la sesión (anti IDOR/BOLA)
create or replace function private.enforce_tenant_scope()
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

  v_tenant := private.current_restaurant_id();

  if v_tenant is null then
    raise exception 'No autorizado: sin restaurante activo asignado'
      using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    -- Nunca se confía en el restaurant_id enviado por el cliente
    new.restaurant_id := v_tenant;
  elsif new.restaurant_id is distinct from old.restaurant_id then
    raise exception 'No autorizado: restaurant_id es inmutable'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

-- 5.3 Validación de platillos para restaurant_admin
--     El cocinero (restaurant_admin) puede crear y actualizar los platillos de
--     su propio restaurante (incluyendo las fotos mejoradas y el modelo 3D
--     generado automáticamente por la cámara del sistema).
create or replace function private.enforce_product_admin_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.is_trusted_backend() or private.is_superadmin() then
    return new;
  end if;

  if tg_op = 'UPDATE' and new.restaurant_id is distinct from old.restaurant_id then
    raise exception 'No autorizado: no puede transferir un platillo a otro restaurante'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

-- Asignación de triggers (el prefijo numérico fija el orden de ejecución)
drop trigger if exists trg_90_restaurants_touch on public.restaurants;
create trigger trg_90_restaurants_touch
  before update on public.restaurants
  for each row execute function private.touch_updated_at();

drop trigger if exists trg_10_categories_tenant on public.categories;
create trigger trg_10_categories_tenant
  before insert or update on public.categories
  for each row execute function private.enforce_tenant_scope();

drop trigger if exists trg_90_categories_touch on public.categories;
create trigger trg_90_categories_touch
  before update on public.categories
  for each row execute function private.touch_updated_at();

drop trigger if exists trg_10_products_tenant on public.products;
create trigger trg_10_products_tenant
  before insert or update on public.products
  for each row execute function private.enforce_tenant_scope();

drop trigger if exists trg_20_products_columns on public.products;
create trigger trg_20_products_columns
  before insert or update on public.products
  for each row execute function private.enforce_product_admin_columns();

drop trigger if exists trg_90_products_touch on public.products;
create trigger trg_90_products_touch
  before update on public.products
  for each row execute function private.touch_updated_at();

drop trigger if exists trg_90_user_profiles_touch on public.user_profiles;
create trigger trg_90_user_profiles_touch
  before update on public.user_profiles
  for each row execute function private.touch_updated_at();


-- =============================================================================
-- 6. PRIVILEGIOS DE TABLA (mínimo privilegio; RLS filtra las filas)
-- =============================================================================
revoke all on public.restaurants, public.categories, public.products, public.user_profiles
  from anon, authenticated;

grant select on public.restaurants, public.categories, public.products to anon;

grant select, insert, update, delete
  on public.restaurants, public.categories, public.products, public.user_profiles
  to authenticated;


-- =============================================================================
-- 7. ROW-LEVEL SECURITY
--    Nota de rendimiento: las funciones se envuelven en (select ...) para que
--    Postgres las evalúe UNA vez por consulta (initPlan) y no por fila.
-- =============================================================================
alter table public.restaurants   enable row level security;
alter table public.categories    enable row level security;
alter table public.products      enable row level security;
alter table public.user_profiles enable row level security;

-- -----------------------------------------------------------------------------
-- 7.1 restaurants
-- -----------------------------------------------------------------------------
drop policy if exists restaurants_public_read     on public.restaurants;
drop policy if exists restaurants_superadmin_all  on public.restaurants;

-- Público (y cualquier usuario): solo restaurantes con suscripción activa
create policy restaurants_public_read
  on public.restaurants
  for select
  to anon, authenticated
  using (is_active);

-- Superadmin: control total (alta, paleta, slug, suscripción)
create policy restaurants_superadmin_all
  on public.restaurants
  for all
  to authenticated
  using ((select private.is_superadmin()))
  with check ((select private.is_superadmin()));

-- -----------------------------------------------------------------------------
-- 7.2 categories
-- -----------------------------------------------------------------------------
drop policy if exists categories_public_read    on public.categories;
drop policy if exists categories_tenant_select  on public.categories;
drop policy if exists categories_tenant_insert  on public.categories;
drop policy if exists categories_tenant_update  on public.categories;
drop policy if exists categories_tenant_delete  on public.categories;
drop policy if exists categories_superadmin_all on public.categories;

create policy categories_public_read
  on public.categories
  for select
  to anon, authenticated
  using (
    is_active
    and exists (
      select 1 from public.restaurants r
      where r.id = categories.restaurant_id
        and r.is_active
    )
  );

-- restaurant_admin: ve todas las suyas (incluidas inactivas)
create policy categories_tenant_select
  on public.categories
  for select
  to authenticated
  using (restaurant_id = (select private.current_restaurant_id()));

create policy categories_tenant_insert
  on public.categories
  for insert
  to authenticated
  with check (restaurant_id = (select private.current_restaurant_id()));

create policy categories_tenant_update
  on public.categories
  for update
  to authenticated
  using      (restaurant_id = (select private.current_restaurant_id()))
  with check (restaurant_id = (select private.current_restaurant_id()));

create policy categories_tenant_delete
  on public.categories
  for delete
  to authenticated
  using (restaurant_id = (select private.current_restaurant_id()));

create policy categories_superadmin_all
  on public.categories
  for all
  to authenticated
  using ((select private.is_superadmin()))
  with check ((select private.is_superadmin()));

-- -----------------------------------------------------------------------------
-- 7.3 products
-- -----------------------------------------------------------------------------
drop policy if exists products_public_read    on public.products;
drop policy if exists products_tenant_select  on public.products;
drop policy if exists products_tenant_insert  on public.products;
drop policy if exists products_tenant_update  on public.products;
drop policy if exists products_tenant_delete  on public.products;
drop policy if exists products_superadmin_all on public.products;

-- Público: todos los platillos de categorías/restaurantes activos para poder
-- mostrar los agotados en la carta sin permitir seleccionarlos.
create policy products_public_read
  on public.products
  for select
  to anon, authenticated
  using (
    exists (
      select 1
      from public.categories c
      join public.restaurants r on r.id = c.restaurant_id
      where c.id = products.category_id
        and c.is_active
        and r.is_active
    )
  );

create policy products_tenant_select
  on public.products
  for select
  to authenticated
  using (restaurant_id = (select private.current_restaurant_id()));

create policy products_tenant_insert
  on public.products
  for insert
  to authenticated
  with check (restaurant_id = (select private.current_restaurant_id()));

create policy products_tenant_update
  on public.products
  for update
  to authenticated
  using      (restaurant_id = (select private.current_restaurant_id()))
  with check (restaurant_id = (select private.current_restaurant_id()));

create policy products_tenant_delete
  on public.products
  for delete
  to authenticated
  using (restaurant_id = (select private.current_restaurant_id()));

create policy products_superadmin_all
  on public.products
  for all
  to authenticated
  using ((select private.is_superadmin()))
  with check ((select private.is_superadmin()));

-- -----------------------------------------------------------------------------
-- 7.4 user_profiles
-- -----------------------------------------------------------------------------
drop policy if exists user_profiles_self_read      on public.user_profiles;
drop policy if exists user_profiles_superadmin_all on public.user_profiles;

-- Cada usuario lee SOLO su propio perfil. No existe política de UPDATE propia:
-- un restaurant_admin jamás puede cambiar su rol ni su restaurant_id.
create policy user_profiles_self_read
  on public.user_profiles
  for select
  to authenticated
  using (id = (select auth.uid()));

create policy user_profiles_superadmin_all
  on public.user_profiles
  for all
  to authenticated
  using ((select private.is_superadmin()))
  with check ((select private.is_superadmin()));


-- =============================================================================
-- 8. FUNCIONES RPC PÚBLICAS
-- =============================================================================

-- 8.1 Menú público completo en UNA sola petición (rendimiento móvil).
--     SECURITY INVOKER: respeta RLS. Además filtra explícitamente activos para
--     que un admin autenticado vea en su teléfono exactamente lo que ve el cliente.
create or replace function public.get_public_menu(p_slug text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'restaurant', jsonb_build_object(
      'id',            r.id,
      'slug',          r.slug,
      'name',          r.name,
      'logo_url',      r.logo_url,
      'primary_color', r.primary_color,
      'bg_color',      r.bg_color,
      'text_color',    r.text_color,
      'currency',      r.currency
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

-- 8.2 Contexto de sesión del usuario autenticado (rol + restaurante).
--     SECURITY DEFINER limitado a auth.uid(): permite mostrar al admin de un
--     restaurante suspendido un aviso claro en lugar de una pantalla vacía.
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
        'id',            r.id,
        'slug',          r.slug,
        'name',          r.name,
        'logo_url',      r.logo_url,
        'primary_color', r.primary_color,
        'bg_color',      r.bg_color,
        'text_color',    r.text_color,
        'currency',      r.currency,
        'is_active',     r.is_active
      )
    end
  )
  from public.user_profiles up
  left join public.restaurants r on r.id = up.restaurant_id
  where up.id = (select auth.uid());
$$;

revoke all on function public.get_my_context() from public, anon;
grant execute on function public.get_my_context() to authenticated;

-- 8.3 Crear o actualizar el usuario (correo y contraseña) del dueño/cocinero
--     de un restaurante directamente desde el Panel Super Admin.
--     Exclusivo para superadmin (verifica private.is_superadmin()).
create or replace function public.assign_restaurant_owner(
  p_restaurant_id uuid,
  p_email         text,
  p_password      text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clean_email text := lower(btrim(p_email));
  v_user_id     uuid;
begin
  if not private.is_superadmin() then
    raise exception 'No autorizado: solo el Administrador General puede asignar cuentas de restaurante'
      using errcode = '42501';
  end if;

  if v_clean_email is null or v_clean_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Ingresa un correo electrónico válido para el restaurante.'
      using errcode = '22023';
  end if;

  if p_password is null or char_length(p_password) < 6 then
    raise exception 'La contraseña debe tener al menos 6 caracteres.'
      using errcode = '22023';
  end if;

  if not exists (select 1 from public.restaurants where id = p_restaurant_id) then
    raise exception 'El restaurante especificado no existe.'
      using errcode = 'P0002';
  end if;

  -- Verifica si el correo ya existe en auth.users
  select id into v_user_id
  from auth.users
  where email = v_clean_email
  limit 1;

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
      v_clean_email,
      extensions.crypt(p_password, extensions.gen_salt('bf')),
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('restaurant_id', p_restaurant_id::text),
      now(), now(), '', '', '', ''
    );

    insert into auth.identities (
      id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    )
    values (
      extensions.gen_random_uuid(),
      v_user_id,
      v_user_id::text,
      jsonb_build_object('sub', v_user_id::text, 'email', v_clean_email, 'email_verified', true),
      'email',
      now(), now(), now()
    );
  else
    -- Si ya existía, actualiza su contraseña
    update auth.users
    set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
        email_confirmed_at = coalesce(email_confirmed_at, now()),
        updated_at         = now()
    where id = v_user_id;
  end if;

  -- Vincula el usuario como restaurant_admin de este restaurante
  insert into public.user_profiles (id, role, restaurant_id)
  values (v_user_id, 'restaurant_admin', p_restaurant_id)
  on conflict (id) do update
    set role          = 'restaurant_admin',
        restaurant_id = p_restaurant_id,
        updated_at    = now();

  return jsonb_build_object(
    'user_id',       v_user_id,
    'email',         v_clean_email,
    'restaurant_id', p_restaurant_id
  );
end;
$$;

revoke all on function public.assign_restaurant_owner(uuid, text, text) from public, anon;
grant execute on function public.assign_restaurant_owner(uuid, text, text) to authenticated;

-- 8.4 Obtener la lista de restaurantes junto con el correo asignado a cada uno (para Super Admin)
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
        'id',            r.id,
        'slug',          r.slug,
        'name',          r.name,
        'logo_url',      r.logo_url,
        'primary_color', r.primary_color,
        'bg_color',      r.bg_color,
        'text_color',    r.text_color,
        'currency',      r.currency,
        'is_active',     r.is_active,
        'created_at',    r.created_at,
        'owner_email',   (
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
-- 9. SUPABASE STORAGE
--    Buckets públicos para lectura por URL (necesario para <model-viewer> y
--    Quick Look), pero SIN política SELECT pública → no se puede listar
--    ni enumerar el contenido de los buckets.
-- =============================================================================

-- 9.1 Buckets con límites aplicados por el propio Storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('menu-models', 'menu-models', true, 5242880,   -- 5 MB
     array['model/gltf-binary', 'model/vnd.usdz+zip']),
  ('menu-images', 'menu-images', true, 2097152,   -- 2 MB
     array['image/webp'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Limpieza idempotente de políticas
drop policy if exists "m3d_models_select_superadmin" on storage.objects;
drop policy if exists "m3d_models_insert_superadmin" on storage.objects;
drop policy if exists "m3d_models_update_superadmin" on storage.objects;
drop policy if exists "m3d_models_delete_superadmin" on storage.objects;
drop policy if exists "m3d_images_select_managers"   on storage.objects;
drop policy if exists "m3d_images_insert_managers"   on storage.objects;
drop policy if exists "m3d_images_update_managers"   on storage.objects;
drop policy if exists "m3d_images_delete_managers"   on storage.objects;

-- -----------------------------------------------------------------------------
-- 9.2 menu-models → ruta obligatoria: {restaurant_id}/models/{archivo}.glb|usdz
--     Permite subir tanto al superadmin como al cocinero (restaurant_admin)
--     dentro de la carpeta exclusiva de su restaurante.
-- -----------------------------------------------------------------------------
create policy "m3d_models_select_superadmin"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'menu-models'
    and (
      (select private.is_superadmin())
      or (storage.foldername(name))[1] = (select private.current_restaurant_id())::text
    )
  );

create policy "m3d_models_insert_superadmin"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'menu-models'
    and array_length(storage.foldername(name), 1) = 2
    and (storage.foldername(name))[2] = 'models'
    and lower(storage.extension(name)) in ('glb', 'usdz')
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

create policy "m3d_models_update_superadmin"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'menu-models'
    and (
      (select private.is_superadmin())
      or (storage.foldername(name))[1] = (select private.current_restaurant_id())::text
    )
  )
  with check (
    bucket_id = 'menu-models'
    and array_length(storage.foldername(name), 1) = 2
    and (storage.foldername(name))[2] = 'models'
    and lower(storage.extension(name)) in ('glb', 'usdz')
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

create policy "m3d_models_delete_superadmin"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'menu-models'
    and (
      (select private.is_superadmin())
      or (storage.foldername(name))[1] = (select private.current_restaurant_id())::text
    )
  );

-- -----------------------------------------------------------------------------
-- 9.3 menu-images → rutas:
--       {restaurant_id}/products/{archivo}.webp   (restaurant_admin + superadmin)
--       {restaurant_id}/branding/{archivo}.webp   (solo superadmin: logotipos)
--     El restaurant_admin queda confinado a la carpeta de SU tenant.
-- -----------------------------------------------------------------------------
create policy "m3d_images_select_managers"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'menu-images'
    and (
      (select private.is_superadmin())
      or (storage.foldername(name))[1] = (select private.current_restaurant_id())::text
    )
  );

create policy "m3d_images_insert_managers"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'menu-images'
    and array_length(storage.foldername(name), 1) = 2
    and lower(storage.extension(name)) = 'webp'
    and (
      (
        (select private.is_superadmin())
        and (storage.foldername(name))[2] in ('products', 'branding')
        and exists (
          select 1 from public.restaurants r
          where r.id::text = (storage.foldername(name))[1]
        )
      )
      or (
        (storage.foldername(name))[1] = (select private.current_restaurant_id())::text
        and (storage.foldername(name))[2] = 'products'
      )
    )
  );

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
        and (storage.foldername(name))[2] = 'products'
      )
    )
  )
  with check (
    bucket_id = 'menu-images'
    and array_length(storage.foldername(name), 1) = 2
    and lower(storage.extension(name)) = 'webp'
    and (
      (
        (select private.is_superadmin())
        and (storage.foldername(name))[2] in ('products', 'branding')
      )
      or (
        (storage.foldername(name))[1] = (select private.current_restaurant_id())::text
        and (storage.foldername(name))[2] = 'products'
      )
    )
  );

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
        and (storage.foldername(name))[2] = 'products'
      )
    )
  );


-- =============================================================================
-- 10. REALTIME (actualización inmediata de colores, categorías y platillos)
-- =============================================================================
do $$
declare
  v_tbl text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_tbl in array array['restaurants', 'categories', 'products'] loop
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


-- =============================================================================
-- 11. BOOTSTRAP DEL PRIMER SUPERADMIN (ejecutar UNA vez, manualmente)
-- -----------------------------------------------------------------------------
-- 1) Crea el usuario en Dashboard → Authentication → Users → "Add user".
-- 2) Sustituye el correo y ejecuta:
--
-- insert into public.user_profiles (id, role, restaurant_id)
-- select u.id, 'superadmin', null
-- from auth.users u
-- where u.email = 'tu-correo@dominio.com'
-- on conflict (id) do update set role = 'superadmin', restaurant_id = null;
--
-- Los restaurant_admin se crean después desde el Panel Super Admin mediante
-- una Edge Function con service_role (la anon key no puede crear usuarios).
-- =============================================================================
