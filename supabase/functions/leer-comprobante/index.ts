// Función "leer-comprobante": lee la foto de un ticket o factura y devuelve los datos del gasto
// (fecha, monto total, comercio, detalle y tipo) para completar el formulario de Gastos.
//
// Secretos que hay que cargar en Supabase > Edge Functions > Secrets:
//   ANTHROPIC_API_KEY   clave de la API de Claude (console.anthropic.com)
//   ANTHROPIC_MODEL     opcional; por defecto claude-sonnet-5-5
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY ya vienen cargados.
// Se publica sin "Verify JWT": la función comprueba sola que quien llama sea administrador.

import { createClient } from "jsr:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const MODEL = Deno.env.get("ANTHROPIC_MODEL") ?? "claude-sonnet-5-5";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const TIPOS_DEF = ["Productos químicos", "Combustible", "Repuestos y equipo", "Ayudante / sueldos", "Viático", "Monotributo", "Celular", "Publicidad", "Contador", "Otro"];
const FORMATOS = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Usá POST" }, 405);

  // Solo administradores con la sesión iniciada
  const admin = createClient(SB_URL, SB_SERVICE, { auth: { persistSession: false } });
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = jwt ? await admin.auth.getUser(jwt) : { data: null };
  const email = u?.user?.email?.toLowerCase() || "";
  if (!email) return json({ error: "Tenés que iniciar sesión." }, 401);
  const { data: ad } = await admin.from("admins").select("email").ilike("email", email).limit(1);
  if (!ad || !ad.length) return json({ error: "Tu cuenta no tiene permiso." }, 403);

  if (!API_KEY) return json({ error: "Falta configurar la lectura automática: cargá ANTHROPIC_API_KEY en los secretos de Supabase." }, 503);

  let body: { archivo?: string; formato?: string; tipos?: string[]; hoy?: string };
  try { body = await req.json(); } catch { return json({ error: "Pedido inválido" }, 400); }
  const archivo = body.archivo || "", formato = body.formato || "image/jpeg";
  if (!archivo || !FORMATOS.includes(formato)) return json({ error: "Mandá una foto (JPG o PNG) o un PDF." }, 400);
  if (archivo.length > 7_000_000) return json({ error: "El archivo es muy grande. Probá con una foto más chica." }, 413);
  const tipos = Array.isArray(body.tipos) && body.tipos.length ? body.tipos.slice(0, 20).map(String) : TIPOS_DEF;
  const hoy = /^\d{4}-\d{2}-\d{2}$/.test(body.hoy || "") ? body.hoy : new Date().toISOString().slice(0, 10);

  const fuente = formato === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: formato, data: archivo } }
    : { type: "image", source: { type: "base64", media_type: formato, data: archivo } };

  const pedido = `Es un comprobante de compra (ticket, factura o recibo) de un negocio de limpieza y mantenimiento de piletas en Santa Fe, Argentina. Hoy es ${hoy}.
Leé el comprobante y devolvé SOLO un objeto JSON, sin texto alrededor, con estas claves:
- "fecha": fecha de la compra en formato AAAA-MM-DD (en Argentina las fechas se escriben día/mes/año). null si no se lee.
- "monto": el TOTAL final pagado, en pesos, como número sin separadores de miles (ej. 12345.5). null si no se lee.
- "comercio": nombre del comercio o proveedor. null si no se lee.
- "detalle": qué se compró, corto (máximo 60 caracteres), ej. "2 bidones de cloro y clarificador".
- "tipo": exactamente uno de: ${tipos.map((t) => JSON.stringify(t)).join(", ")}. Nafta o gasoil es "Combustible"; comida, peajes o pasajes en viaje de trabajo es "Viático".
- "legible": true si es un comprobante y se pudo leer, false si no.
No inventes datos: si algo no se lee, poné null.`;

  let r: Response;
  try {
    r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, max_tokens: 400, messages: [{ role: "user", content: [fuente, { type: "text", text: pedido }] }] }),
    });
  } catch {
    return json({ error: "No se pudo conectar con el servicio de lectura. Probá de nuevo." }, 502);
  }
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    const msg = j?.error?.message || ("Error " + r.status);
    return json({ error: "No se pudo leer el comprobante: " + msg }, 502);
  }
  const texto = (j?.content || []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("");
  const m = texto.match(/\{[\s\S]*\}/);
  let d: Record<string, unknown> = {};
  try { d = m ? JSON.parse(m[0]) : {}; } catch { d = {}; }

  const fecha = typeof d.fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.fecha) && d.fecha <= hoy ? d.fecha : null;
  const montoN = typeof d.monto === "number" ? d.monto : typeof d.monto === "string" ? Number(String(d.monto).replace(/[^\d.,]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".")) : NaN;
  const monto = Number.isFinite(montoN) && montoN > 0 ? Math.round(montoN) : null;
  const tipo = typeof d.tipo === "string" && tipos.includes(d.tipo) ? d.tipo : null;
  const corto = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
  return json({ legible: d.legible !== false, fecha, monto, tipo, comercio: corto(d.comercio, 60), detalle: corto(d.detalle, 80) });
});
