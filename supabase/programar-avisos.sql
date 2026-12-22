-- Avisos automáticos de WhatsApp: el día 11 de cada mes a las 10:00 (hora de Argentina).
-- Antes de correrlo:
--   1. En Database > Extensions, activá pg_cron y pg_net.
--   2. Reemplazá TU-PROYECTO, TU-CLAVE-ANON-PUBLICA y TU-CRON-SECRET
--      (el mismo valor que cargaste como secreto CRON_SECRET en Edge Functions).
-- Para cambiar el día: '0 13 11 * *' significa minuto 0, hora 13 UTC (10 en Argentina), día 11.

select cron.schedule(
  'avisos-whatsapp-mensuales',
  '0 13 11 * *',
  $$
  select net.http_post(
    url     := 'https://TU-PROYECTO.supabase.co/functions/v1/whatsapp',
    headers := jsonb_build_object(
      'Content-Type',  'application/json',
      'Authorization', 'Bearer TU-CLAVE-ANON-PUBLICA',
      'x-cron-secret', 'TU-CRON-SECRET'
    ),
    body    := '{"accion":"avisos_todos"}'::jsonb
  );
  $$
);

-- Para ver lo programado:     select * from cron.job;
-- Para dejar de mandarlos:    select cron.unschedule('avisos-whatsapp-mensuales');
