-- =============================================================================
--  MENU3D · DATOS SEMILLA DE CATÁLOGO (SIN CREDENCIALES EN EL REPOSITORIO)
--  Ejecutar en: Supabase Dashboard → SQL Editor DESPUÉS de `supabase/schema.sql`
--  y las migraciones en `supabase/migrations/`.
--
--  SEGURIDAD:
--   - Este archivo NO crea cuentas ni contraseñas por defecto.
--   - Crea tu usuario `superadmin` manualmente en Supabase SQL Editor y
--     gestiona administradores y equipo operativo desde `/superadmin` y `/admin`.
-- =============================================================================

begin;

-- =============================================================================
-- 1. RESTAURANTE DE DEMOSTRACIÓN: Ferretto's Rest (?r=ferrettos-rest&mesa=4)
-- =============================================================================
insert into public.restaurants (
  id,
  slug,
  name,
  logo_url,
  primary_color,
  bg_color,
  text_color,
  currency,
  table_count,
  reservations_enabled,
  is_active
)
values (
  '00000000-0000-4000-8000-000000000001',
  'ferrettos-rest',
  'Ferretto''s Rest',
  null,
  '#8A3A13',
  '#F8F5F0',
  '#1F1A16',
  'CRC',
  12,
  true,
  true
)
on conflict (slug) do update
  set name                 = excluded.name,
      primary_color        = excluded.primary_color,
      bg_color             = excluded.bg_color,
      text_color           = excluded.text_color,
      currency             = excluded.currency,
      table_count          = greatest(public.restaurants.table_count, excluded.table_count),
      reservations_enabled = excluded.reservations_enabled,
      is_active            = excluded.is_active;

-- =============================================================================
-- 2. CATEGORÍAS
-- =============================================================================
insert into public.categories (id, restaurant_id, name, display_order, is_active)
values
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000001', 'Entradas para compartir', 1, true),
  ('00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000001', 'Pasta artesanal', 2, true),
  ('00000000-0000-4000-8000-000000000103', '00000000-0000-4000-8000-000000000001', 'Cocina de fuego', 3, true),
  ('00000000-0000-4000-8000-000000000104', '00000000-0000-4000-8000-000000000001', 'Vegetales y ensaladas', 4, true),
  ('00000000-0000-4000-8000-000000000105', '00000000-0000-4000-8000-000000000001', 'Postres de la casa', 5, true),
  ('00000000-0000-4000-8000-000000000106', '00000000-0000-4000-8000-000000000001', 'Bar y mixología', 6, true)
on conflict (id) do nothing;

-- =============================================================================
-- 3. PLATILLOS DE MUESTRA (los modelos 3D reales se cargan desde el panel)
-- =============================================================================
insert into public.products (
  id,
  restaurant_id,
  category_id,
  name,
  description,
  price,
  image_2d_url,
  model_glb_url,
  model_usdz_url,
  is_signature,
  is_available
)
values
  (
    '00000000-0000-4000-8000-000000001001',
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000101',
    'Wagyu Brioche y Trufa Negra',
    'Corte sellado a la brasa de encino, mantequilla noisette de trufa, yema curada en shoyu y pan brioche artesanal.',
    16500.00,
    null,
    null,
    null,
    false,
    true
  ),
  (
    '00000000-0000-4000-8000-000000001002',
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000101',
    'Esfera de Cacao Criollo 78%',
    'Ganache montada de cacao de Talamanca, praliné crujiente de avellana tostada y notas ahumadas de romero.',
    8900.00,
    null,
    null,
    null,
    false,
    true
  ),
  (
    '00000000-0000-4000-8000-000000001003',
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000102',
    'Tiradito de Kampachi al Yuzu',
    'Láminas de kampachi del Pacífico madurado 4 días, kosho cítrico, aceite de hoja de higuera y flor de sal.',
    11200.00,
    null,
    null,
    null,
    false,
    true
  )
on conflict (id) do update
  set price       = excluded.price,
      description = excluded.description;

commit;
