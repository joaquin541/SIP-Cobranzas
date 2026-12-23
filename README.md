# SIP Cobranzas

Página de cobranzas del servicio de limpieza y mantenimiento de piletas en Rincón (Santa Fe). Sirve para anotar los pagos, ver las deudas, los gastos y la rentabilidad, y mandar avisos de pago por WhatsApp.

Para entrar hay que iniciar sesión con mail y contraseña. Solo los administradores cargados en Supabase ven los datos. La sesión queda guardada en el dispositivo, y desde el círculo con la inicial, arriba a la derecha, se puede cambiar de perfil o cerrar la sesión.

## Qué hay en el repositorio

| Archivo | Para qué sirve |
| --- | --- |
| `index.html` | La página completa |
| `logo.png`, `logo-transparente.png`, `favicon.png` | Logo de la página e icono de la pestaña |
| `agua.jpg` | Fondo de agua del inicio de sesión y del encabezado |
| `config.js` | Dirección y clave pública del proyecto de Supabase |
| `supabase/schema.sql` | Tablas, administradores y permisos |
| `supabase/functions/whatsapp` | Manda avisos de pago y respuestas por WhatsApp |
| `supabase/functions/whatsapp-webhook` | Recibe lo que escriben los clientes y si los mensajes llegaron o se leyeron |
| `supabase/programar-avisos.sql` | Programa los avisos automáticos el día 11 de cada mes |

Los datos de los clientes no están en el repositorio, porque es público. Se cargan aparte en Supabase con el archivo `datos-clientes.sql`, que no se sube a GitHub.

## Puesta en marcha

### 1. Supabase (base de datos y login)

1. Crear un proyecto gratis en [supabase.com](https://supabase.com).
2. En **SQL Editor**, pegar `supabase/schema.sql` y tocar **Run**.
3. En **SQL Editor**, pegar `datos-clientes.sql` (el archivo privado con los clientes) y tocar **Run**.
4. En **Authentication > Users > Add user > Create new user**, crear la cuenta de cada administrador (los mismos mails de la tabla `admins`) con su contraseña y con **Auto Confirm User** marcado.
5. En **Authentication > Sign In / Providers**, desactivar **Allow new users to sign up**, para que nadie más pueda crearse una cuenta.
6. `config.js` ya tiene la dirección del proyecto y la clave publicable. Si se cambia de proyecto, se copian de **Configuración > API de datos** y **Configuración > Claves API** (la clave publicable, nunca una secreta).

Para sumar otro administrador: crear su cuenta en Authentication y agregar su mail en la tabla `admins`.

### 2. Hostinger

Publicar el repositorio tal cual (es una página estática: `index.html`, `config.js` y las imágenes). Cada vez que se sube un cambio a GitHub, Hostinger lo actualiza.

### 3. WhatsApp (API oficial de Meta)

1. En [developers.facebook.com](https://developers.facebook.com), crear una app de tipo **Business** y agregarle **WhatsApp**. Hace falta una cuenta de WhatsApp Business verificada y un número que no esté usado en la app común de WhatsApp.
2. Crear la plantilla de mensaje en **WhatsApp Manager > Plantillas**:
   - Nombre: `recordatorio_pago` · Categoría: **Utilidad** · Idioma: **Español (ARG)**
   - Texto: `Hola {{1}}, ¿cómo estás? Te escribimos por el mantenimiento de la pileta. Te figura pendiente {{2}}, {{3}} en total. Cualquier consulta, respondé este mensaje. ¡Muchas gracias!`
   - {{1}} es el nombre, {{2}} los meses y {{3}} el monto. Meta tiene que aprobarla antes de usarla.
3. Generar un **token permanente** (usuario del sistema en el Business Manager, con permisos `whatsapp_business_messaging` y `whatsapp_business_management`).
4. En Supabase, **Edge Functions**, publicar las dos funciones de `supabase/functions` (con la CLI: `supabase functions deploy whatsapp --no-verify-jwt` y `supabase functions deploy whatsapp-webhook --no-verify-jwt`; o desde el editor del panel, con el mismo nombre). A las dos hay que sacarles **Verify JWT**: cada una comprueba sola quién la llama.
5. En **Edge Functions > Secrets**, cargar:

   | Secreto | Valor |
   | --- | --- |
   | `WHATSAPP_TOKEN` | El token permanente |
   | `WHATSAPP_PHONE_ID` | El *Phone number ID* del número |
   | `WHATSAPP_APP_SECRET` | El *App secret* de la app de Meta |
   | `WHATSAPP_VERIFY_TOKEN` | Una palabra inventada |
   | `CRON_SECRET` | Otra palabra inventada, para los avisos programados |
   | `WHATSAPP_TEMPLATE` | Solo si la plantilla tiene otro nombre |

6. En Meta, en **WhatsApp > Configuración > Webhook**, poner como URL `https://qtztgoafzkkvteyjibgr.supabase.co/functions/v1/whatsapp-webhook`, como token de verificación la palabra de `WHATSAPP_VERIFY_TOKEN`, y suscribirse a **messages**.
7. Para que los avisos salgan solos cada mes, activar **pg_cron** y **pg_net** en **Database > Extensions** y correr `supabase/programar-avisos.sql` con los datos completados.

### Cómo se usa WhatsApp en la página

- **Ficha de cada cliente:** muestra la conversación (avisos, respuestas y lo que escribió el cliente), con un botón para mandar el aviso de pago y un campo para responder.
- **Pestaña WhatsApp > Avisos de pago:** manda el aviso a todos los que deben, con filtros por zona y meses de deuda.
- **Respuestas libres:** WhatsApp las deja mandar solo hasta 24 horas después del último mensaje del cliente. Pasado ese plazo, hay que usar el aviso de pago (la plantilla).
- **Costo:** Meta cobra cada aviso de pago según su tarifa para Argentina.

### Gastos con foto del ticket o factura

En **Gastos > Cargar con foto** se saca una foto (o se elige un PDF) y la página completa sola la fecha, el monto, el tipo y el detalle. La foto queda guardada con el gasto en la carpeta privada `comprobantes` de Supabase (`supabase/comprobantes.sql`).

Para que la lectura funcione, cargar en **Edge Functions > Secrets** la clave `ANTHROPIC_API_KEY` (se saca en console.anthropic.com). Sin esa clave la foto se guarda igual y los datos se completan a mano.
