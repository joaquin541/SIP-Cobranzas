// Función "whatsapp-webhook": Meta la llama cuando un cliente escribe o cuando cambia
// el estado de un mensaje (entregado, leído, falló). Guarda todo en la tabla "mensajes",
// y la ficha de cada cliente lo muestra como conversación.
//
// Se publica SIN verificación de JWT (Meta no manda el token de Supabase).
// Secretos que hay que cargar en Supabase > Edge Functions > Secrets:
//   WHATSAPP_VERIFY_TOKEN   una palabra inventada; la misma va en Meta al configurar el webhook
//   WHATSAPP_APP_SECRET     "App secret" de la app de Meta (comprueba que el aviso viene de Meta)

import { createClient } from "jsr:@supabase/supabase-js@2";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const VERIFY = Deno.env.get("WHATSAPP_VERIFY_TOKEN") ?? "";
const APP_SECRET = Deno.env.get("WHATSAPP_APP_SECRET") ?? "";

const ESTADOS: Record<string, string> = { sent: "enviado", delivered: "entregado", read: "leido", failed: "fallido" };
const ORDEN: Record<string, number> = { enviado: 1, entregado: 2, leido: 3, fallido: 4 };
const ult10 = (t: string) => String(t || "").replace(/\D/g, "").slice(-10);

async function firmaValida(raw: string, firma: string | null) {
  if (!APP_SECRET) return true; // sin App secret cargado no se puede comprobar
  if (!firma || !firma.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
  const dada = firma.slice(7);
  if (dada.length !== hex.length) return false;
  let diff = 0; for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ dada.charCodeAt(i);
  return diff === 0;
}

function textoDe(m: Record<string, any>): string {
  switch (m.type) {
    case "text": return m.text?.body ?? "";
    case "button": return m.button?.text ?? "";
    case "interactive": return m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "";
    case "image": return "Foto" + (m.image?.caption ? ": " + m.image.caption : "");
    case "document": return "Archivo" + (m.document?.filename ? ": " + m.document.filename : "");
    case "audio": return "Audio";
    case "video": return "Video" + (m.video?.caption ? ": " + m.video.caption : "");
    case "sticker": return "Sticker";
    case "location": return "Ubicación";
    case "reaction": return "Reaccionó " + (m.reaction?.emoji ?? "");
    default: return "Mensaje (" + (m.type ?? "otro") + ")";
  }
}

Deno.serve(async (req) => {
  const url = new URL(req.url);

  // Verificación inicial que hace Meta al configurar el webhook.
  if (req.method === "GET") {
    if (url.searchParams.get("hub.mode") === "subscribe" && VERIFY && url.searchParams.get("hub.verify_token") === VERIFY) {
      return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
    }
    return new Response("Forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const raw = await req.text();
  if (!(await firmaValida(raw, req.headers.get("x-hub-signature-256")))) return new Response("Bad signature", { status: 401 });
  let body: Record<string, any> = {};
  try { body = JSON.parse(raw); } catch { return new Response("ok"); }

  // Teléfonos de los clientes, para saber de quién es cada mensaje (activos primero).
  let porTel: Map<string, string> | null = null;
  async function clientePorTel(tel: string) {
    if (!porTel) {
      porTel = new Map();
      const { data } = await admin.from("documentos").select("id,data").eq("coleccion", "clientes");
      const filas = (data || []).sort((a: any, b: any) => (a.data?.estado === "activo" ? 1 : 0) - (b.data?.estado === "activo" ? 1 : 0));
      for (const f of filas) { const k = ult10(f.data?.tel); if (k.length === 10) porTel.set(k, f.id); }
    }
    return porTel.get(ult10(tel)) ?? null;
  }

  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      for (const m of v.messages ?? []) {
        await admin.from("mensajes").upsert({
          cliente_id: await clientePorTel(m.from),
          telefono: m.from,
          direccion: "entrante",
          tipo: m.type,
          texto: textoDe(m),
          wa_id: m.id,
          estado: "recibido",
          leido: false,
          fecha: m.timestamp ? new Date(Number(m.timestamp) * 1000).toISOString() : new Date().toISOString(),
        }, { onConflict: "wa_id", ignoreDuplicates: true });
      }
      for (const s of v.statuses ?? []) {
        const nuevo = ESTADOS[s.status]; if (!nuevo || !s.id) continue;
        const { data: fila } = await admin.from("mensajes").select("id,estado").eq("wa_id", s.id).maybeSingle();
        if (!fila || (ORDEN[nuevo] ?? 0) <= (ORDEN[fila.estado as string] ?? 0)) continue;
        const err = s.errors?.[0];
        await admin.from("mensajes").update({ estado: nuevo, error: err ? (err.error_data?.details || err.title || err.message || null) : null }).eq("id", fila.id);
      }
    }
  }
  return new Response("ok", { status: 200 });
});
