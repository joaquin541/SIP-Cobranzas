-- Cobranzas Rincón: tablas, permisos y tiempo real.
-- Pegar en Supabase > SQL Editor y tocar Run (una sola vez).

-- 1. Administradores: los únicos que pueden ver y cambiar datos.
create table if not exists public.admins (
  email text primary key
);
-- Los mails de los administradores se cargan con datos-clientes.sql (archivo privado), o así:
--   insert into public.admins (email) values ('nombre@gmail.com') on conflict do nothing;

-- 2. Datos de la página: clientes, trabajos extra, gastos y configuración.
--    Cada fila es un documento: la colección, su id y los datos en JSON.
create table if not exists public.documentos (
  coleccion  text not null,
  id         text not null,
  data       jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (coleccion, id)
);

-- 3. Mensajes de WhatsApp: avisos y respuestas mandados, y lo que escriben los clientes.
create table if not exists public.mensajes (
  id          bigint generated always as identity primary key,
  cliente_id  text,
  telefono    text not null,
  direccion   text not null check (direccion in ('entrante', 'saliente')),
  tipo        text,
  texto       text,
  wa_id       text unique,
  estado      text,
  error       text,
  leido       boolean not null default false,
  enviado_por text,
  fecha       timestamptz not null default now()
);
create index if not exists mensajes_cliente_idx on public.mensajes (cliente_id, fecha);

-- 4. ¿La persona que ingresó es administradora?
create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.admins a
    where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
$$;

-- 5. Reglas de acceso (RLS): sin ser administrador no se ve ni se cambia nada.
alter table public.admins     enable row level security;
alter table public.documentos enable row level security;
alter table public.mensajes   enable row level security;

drop policy if exists "admins: ver la propia fila" on public.admins;
create policy "admins: ver la propia fila" on public.admins
  for select to authenticated
  using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));

drop policy if exists "documentos: solo administradores" on public.documentos;
create policy "documentos: solo administradores" on public.documentos
  for all to authenticated
  using (public.es_admin()) with check (public.es_admin());

drop policy if exists "mensajes: ver" on public.mensajes;
create policy "mensajes: ver" on public.mensajes
  for select to authenticated using (public.es_admin());

drop policy if exists "mensajes: marcar leidos" on public.mensajes;
create policy "mensajes: marcar leidos" on public.mensajes
  for update to authenticated
  using (public.es_admin()) with check (public.es_admin());
-- Los mensajes los guardan solo las funciones de WhatsApp, con la clave de servicio.

-- 6. Tiempo real: la página se actualiza sola cuando otro administrador cambia algo
--    o cuando llega un mensaje de WhatsApp.
alter publication supabase_realtime add table public.documentos;
alter publication supabase_realtime add table public.mensajes;
