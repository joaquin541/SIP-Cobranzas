// Función "whatsapp": manda avisos de pago y respuestas por la API oficial de WhatsApp (Meta).
// La llama la página (con la sesión de un administrador) o la programación mensual (con CRON_SECRET).
//
// Secretos que hay que cargar en Supabase > Edge Functions > Secrets:
//   WHATSAPP_TOKEN          token permanente de la app de Meta
//   WHATSAPP_PHONE_ID       "Phone number ID" del número de WhatsApp Business
//   WHATSAPP_TEMPLATE       nombre de la plantilla aprobada (por defecto: recordatorio_pago)
//   WHATSAPP_TEMPLATE_LANG  idioma de la plantilla (por defecto: es_AR)
//   CRON_SECRET             una clave inventada, la misma que va en programar-avisos.sql
// SUPABASE_URL, SUPABASE_ANON_KEY y SUPABASE_SERVICE_ROLE_KEY ya vienen cargados.

import { createClient } from "jsr:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SB_SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const TOKEN = Deno.env.get("WHATSAPP_TOKEN") ?? "";
const PHONE_ID = Deno.env.get("WHATSAPP_PHONE_ID") ?? "";
const TEMPLATE = Deno.env.get("WHATSAPP_TEMPLATE") ?? "recordatorio_pago";
const LANG = Deno.env.get("WHATSAPP_TEMPLATE_LANG") ?? "es_AR";
const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";
const GRAPH = "https://graph.facebook.com/v21.0";

// Texto de la plantilla, igual al que se aprueba en Meta. Se guarda en la conversación.
const PLANTILLA = (nombre: string, meses: string, monto: string) =>
  `Hola ${nombre}, ¿cómo estás? Te escribimos por el mantenimiento de la pileta. ` +
  `Te figura pendiente ${meses}, ${monto} en total. Cualquier consulta, respondé este mensaje. ¡Muchas gracias!`;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// ---------- Reglas de cobro (las mismas que usa la página) ----------
type Entrada = { e: string; m?: number; c?: number };
type Cliente = {
  nombre: string; zona: number; estado: string; desde?: string; tel?: string;
  precioTA?: number; precioTB?: number; precios?: Record<string, number>; pagos?: Record<string, Entrada>;
};
const MES0 = "2025-10";
const TA = [11, 12, 1, 2, 3];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const hoyAR = () => {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  return p.find((x) => x.type === "year")!.value + "-" + p.find((x) => x.type === "month")!.value;
};
const addM = (m: string, n: number) => {
  let [y, mm] = m.split("-").map(Number); mm += n;
  while (mm > 12) { mm -= 12; y++; } while (mm < 1) { mm += 12; y--; }
  return y + "-" + String(mm).padStart(2, "0");
};
const mNum = (m: string) => Number(m.slice(5));
const rango = (a: string, b: string) => { const r: string[] = []; for (let m = a; m <= b; m = addM(m, 1)) r.push(m); return r; };
const seasonKey = (m: string) => { const y = +m.slice(0, 4), n = mNum(m); return n >= 11 ? "TA-" + y : n <= 3 ? "TA-" + (y - 1) : "TB-" + y; };
const precio = (c: Cliente, m: string) => {
  const k = seasonKey(m);
  if (c.precios && c.precios[k] != null) return c.precios[k] || 0;
  return TA.includes(mNum(m)) ? (c.precioTA || 0) : (c.precioTB || 0);
};
function estadoMes(c: Cliente, m: string, hoy: string): Entrada {
  const e = c.pagos && c.pagos[m];
  if (e) return e.e === "R" ? { ...e, e: "D" } : e;
  if (m < (c.desde || MES0) || m > hoy) return { e: "X" };
  if (c.estado === "baja") return { e: "X" };
  const p = precio(c, m);
  return p ? { e: "N", m: p } : { e: "X" };
}
const debe = (e: Entrada) => (e.e === "D" || e.e === "N") ? Math.max(0, (e.m || 0) - (e.c || 0)) : 0;
function deuda(c: Cliente, hoy: string) {
  let total = 0; const meses: string[] = [];
  for (const m of rango(c.desde || MES0, addM(hoy, -1))) { const v = debe(estadoMes(c, m, hoy)); if (v > 0) { total += v; meses.push(m); } }
  return { total, meses };
}
function mesesTexto(ms: string[], hoy: string) {
  const yrs = new Set(ms.map((m) => m.slice(0, 4)));
  const t = ms.map((m) => MESES[mNum(m) - 1] + (yrs.size > 1 || m.slice(0, 4) !== hoy.slice(0, 4) ? " " + m.slice(0, 4) : ""));
  return t.length > 1 ? t.slice(0, -1).join(", ") + " y " + t[t.length - 1] : t[0];
}
const plata = (n: number) => "$" + new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(Math.round(n));
const telWa = (t?: string) => {
  let d = String(t || "").replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("0")) d = d.slice(1);
  if (!d.startsWith("54")) d = "549" + d;
  return d;
};

// ---------- Envío por la API de Meta ----------
async function mandar(payload: Record<string, unknown>) {
  const r = await fetch(`${GRAPH}/${PHONE_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const code = j?.error?.code;
    let msg = j?.error?.error_data?.details || j?.error?.message || `Error ${r.status} de WhatsApp`;
    if (code === 131047) msg = "Pasaron más de 24 horas desde el último mensaje del cliente: mandale el aviso de pago.";
    if (code === 132001) msg = "La plantilla no existe o no está aprobada en Meta.";
    if (code === 190) msg = "El token de WhatsApp venció o no es válido.";
    return { ok: false, id: null as string | null, error: msg };
  }
  return { ok: true, id: (j?.messages?.[0]?.id ?? null) as string | null, error: null as string | null };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  let body: { accion?: string; clienteId?: string; texto?: string } = {};
  try { body = await req.json(); } catch { return json({ error: "Pedido inválido" }, 400); }
  const accion = body.accion || "";
  const admin = createClient(SB_URL, SB_SERVICE, { auth: { persistSession: false } });

  // ¿Quién llama? La programación mensual, o un administrador con la sesión iniciada.
  let actor = "";
  if (accion === "avisos_todos" && CRON_SECRET && req.headers.get("x-cron-secret") === CRON_SECRET) {
    actor = "programado";
  } else {
    const auth = req.headers.get("Authorization") || "";
    const userClient = createClient(SB_URL, SB_ANON, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
    const { data: u } = await userClient.auth.getUser();
    const email = u?.user?.email?.toLowerCase() || "";
    if (!email) return json({ error: "Tenés que iniciar sesión." }, 401);
    const { data: ad } = await admin.from("admins").select("email").ilike("email", email).limit(1);
    if (!ad || !ad.length) return json({ error: "Tu cuenta no tiene permiso para mandar mensajes." }, 403);
    actor = email;
  }
  if (!TOKEN || !PHONE_ID) return json({ error: "Faltan las claves de WhatsApp en Supabase (WHATSAPP_TOKEN y WHATSAPP_PHONE_ID)." }, 500);

  const hoy = hoyAR();
  const guardar = (fila: Record<string, unknown>) => admin.from("mensajes").insert({ leido: true, enviado_por: actor, direccion: "saliente", ...fila });

  async function cliente(id: string) {
    const { data } = await admin.from("documentos").select("id,data").eq("coleccion", "clientes").eq("id", id).maybeSingle();
    return data ? (data.data as Cliente) : null;
  }
  async function aviso(id: string, c: Cliente) {
    const to = telWa(c.tel);
    if (!to) return { ok: false, error: "El cliente no tiene teléfono cargado." };
    const d = deuda(c, hoy);
    if (d.total <= 0) return { ok: false, error: "Está al día: no hay nada que avisar." };
    const meses = mesesTexto(d.meses, hoy), monto = plata(d.total);
    const r = await mandar({
      to, type: "template",
      template: { name: TEMPLATE, language: { code: LANG }, components: [{ type: "body", parameters: [
        { type: "text", text: c.nombre }, { type: "text", text: meses }, { type: "text", text: monto },
      ] }] },
    });
    await guardar({ cliente_id: id, telefono: to, tipo: "aviso", texto: PLANTILLA(c.nombre, meses, monto), wa_id: r.id, estado: r.ok ? "enviado" : "fallido", error: r.error });
    return r;
  }

  if (accion === "aviso") {
    const c = body.clienteId ? await cliente(body.clienteId) : null;
    if (!c) return json({ error: "No encontré al cliente." }, 404);
    const r = await aviso(body.clienteId!, c);
    return r.ok ? json({ ok: true }) : json({ error: r.error }, 400);
  }

  if (accion === "texto") {
    const texto = String(body.texto || "").trim().slice(0, 4000);
    if (!texto) return json({ error: "Escribí el mensaje." }, 400);
    const c = body.clienteId ? await cliente(body.clienteId) : null;
    if (!c) return json({ error: "No encontré al cliente." }, 404);
    const to = telWa(c.tel);
    if (!to) return json({ error: "El cliente no tiene teléfono cargado." }, 400);
    const r = await mandar({ to, type: "text", text: { body: texto } });
    await guardar({ cliente_id: body.clienteId, telefono: to, tipo: "texto", texto, wa_id: r.id, estado: r.ok ? "enviado" : "fallido", error: r.error });
    return r.ok ? json({ ok: true }) : json({ error: r.error }, 400);
  }

  if (accion === "avisos_todos") {
    const { data: filas, error } = await admin.from("documentos").select("id,data").eq("coleccion", "clientes");
    if (error) return json({ error: "No se pudieron leer los clientes." }, 500);
    // No repetir: se saltea a quien ya recibió un aviso en los últimos 3 días.
    const desde = new Date(Date.now() - 3 * 864e5).toISOString();
    const { data: recientes } = await admin.from("mensajes").select("cliente_id").eq("tipo", "aviso").neq("estado", "fallido").gte("fecha", desde);
    const yaAvisados = new Set((recientes || []).map((x) => x.cliente_id));
    let enviados = 0, fallidos = 0, omitidos = 0;
    for (const f of filas || []) {
      const c = f.data as Cliente;
      if (c.estado !== "activo" || !c.tel || deuda(c, hoy).total <= 0) continue;
      if (yaAvisados.has(f.id)) { omitidos++; continue; }
      const r = await aviso(f.id, c);
      if (r.ok) enviados++; else fallidos++;
      await new Promise((ok) => setTimeout(ok, 250));
    }
    return json({ ok: true, enviados, fallidos, omitidos });
  }

  return json({ error: "Acción desconocida." }, 400);
});
