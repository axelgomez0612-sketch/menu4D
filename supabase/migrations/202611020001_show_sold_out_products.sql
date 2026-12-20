-- Mantiene visibles los platos agotados para que la carta pueda mostrarlos
-- atenuados y deshabilitados. Solo expone platos de restaurantes y categorías
-- activos, igual que la política pública anterior.
drop policy if exists products_public_read on public.products;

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
