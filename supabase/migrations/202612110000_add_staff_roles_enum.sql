-- =============================================================================
--  MENU3D · PASO 1 DE MIGRACIÓN RBAC: AMPLIAR ENUM public.app_role
--  Archivo: supabase/migrations/202612110000_add_staff_roles_enum.sql
--
--  IMPORTANTE (PostgreSQL 55P04):
--  Ejecuta este archivo PRIMERO en Supabase SQL Editor (de forma independiente)
--  para confirmar los nuevos valores del enum antes de ejecutar
--  `202612110001_staff_roles_and_security.sql`.
-- =============================================================================

alter type public.app_role add value if not exists 'salon';
alter type public.app_role add value if not exists 'kitchen';
alter type public.app_role add value if not exists 'takeaway';
