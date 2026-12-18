const site = "https://trbos.github.io";
const supabase = Deno.env.get("SUPABASE_URL")!;
const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const options = ["god", "stamina", "reload", "arrows", "score", "wave"];
const headers = {
  "Access-Control-Allow-Origin": site,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Cache-Control": "no-store",
  "Vary": "Origin",
};
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
const isId = (id: unknown) => typeof id === "string" && uuid.test(id);

async function db(name: string, body: object) {
  const result = await fetch(supabase + "/rest/v1/rpc/archers_settings_" + name, {
    method: "POST", headers: {
      apikey: serviceRole, authorization: "Bearer " + serviceRole, "content-type": "application/json",
    },
    body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(5000),
  });
  if (!result.ok) throw new Error("Settings database unavailable");
  return result.json();
}

async function ownerStatus(authorization: string | null) {
  if (!authorization || !/^Bearer [\w.-]{1,8192}$/.test(authorization)) return 401;
  const result = await fetch(supabase + "/functions/v1/site-control", {
    method: "POST", headers: { origin: site, authorization, "content-type": "application/json" },
    body: JSON.stringify({ action: "owner" }), redirect: "error", signal: AbortSignal.timeout(6000),
  });
  if (result.ok) return (await result.json()).owner === true ? 200 : 403;
  return [401, 403].includes(result.status) ? result.status : 503;
}

Deno.serve(async request => {
  if (request.headers.get("origin") !== site) return new Response(null, { status: 403 });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return reply({}, 405);

  let body;
  try {
    const reader = request.body?.getReader();
    if (!reader) return reply({}, 400);
    const decoder = new TextDecoder();
    let size = 0, raw = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 23000) { await reader.cancel(); return reply({}, 413); }
      raw += decoder.decode(value, { stream: true });
    }
    body = JSON.parse(raw + decoder.decode());
  } catch { return reply({}, 400); }

  try {
    if (body?.action === "sync") {
      if (!isId(body.id) || typeof body.profile !== "string" || !/^[0-9a-f]{64}$/.test(body.profile)) {
        return reply({}, 400);
      }
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body.profile));
      const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
      return reply({ grants: await db("sync", { p_id: body.id, p_hash: hash }) });
    }
    if (!["set", "list", "grant-all"].includes(body?.action)) return reply({}, 400);
    const status = await ownerStatus(request.headers.get("authorization"));
    if (status !== 200) return reply({}, status);
    if (body.action === "list") {
      if (!Array.isArray(body.ids) || body.ids.length > 500 || !body.ids.every(isId)) return reply({}, 400);
      return reply({ games: await db("list", { p_ids: body.ids }) });
    }
    const { id, option, enabled } = body;
    const all = body.action === "grant-all";
    if (!isId(id) || (!all && (!options.includes(option) || typeof enabled !== "boolean"))) {
      return reply({}, 400);
    }
    const changed = await db("set_device", {
      p_id: id, p_options: all ? options : [option], p_enabled: all || enabled,
    });
    return reply({}, changed ? 200 : 409);
  } catch {
    return reply({}, 503);
  }
});
