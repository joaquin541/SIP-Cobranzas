-- Fotos de tickets y facturas de Gastos.
-- Carpeta privada: solo los administradores pueden subir, ver y borrar.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comprobantes', 'comprobantes', false, 10485760, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "comprobantes: ver" on storage.objects;
drop policy if exists "comprobantes: subir" on storage.objects;
drop policy if exists "comprobantes: cambiar" on storage.objects;
drop policy if exists "comprobantes: borrar" on storage.objects;
create policy "comprobantes: ver" on storage.objects for select to authenticated using (bucket_id = 'comprobantes' and public.es_admin());
create policy "comprobantes: subir" on storage.objects for insert to authenticated with check (bucket_id = 'comprobantes' and public.es_admin());
create policy "comprobantes: cambiar" on storage.objects for update to authenticated using (bucket_id = 'comprobantes' and public.es_admin()) with check (bucket_id = 'comprobantes' and public.es_admin());
create policy "comprobantes: borrar" on storage.objects for delete to authenticated using (bucket_id = 'comprobantes' and public.es_admin());
