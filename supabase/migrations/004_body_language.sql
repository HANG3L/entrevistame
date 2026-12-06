-- Fase 6: lenguaje corporal (solo tiempos en milisegundos; nunca video ni imágenes).
-- Pégalo en Supabase -> SQL Editor -> Run (solo una vez).

alter table public.interviews add column if not exists body_language jsonb;
