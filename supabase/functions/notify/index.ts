// Sends web-push notifications. Called by the app right after it creates
// a visitor entry, an SOS, a notice, or when the treasurer sends reminders.
// Body: { type: 'entry' | 'sos' | 'notice' | 'bills' | 'invoice', id?: number }
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
webpush.setVapidDetails(
  Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@example.com",
  Deno.env.get("VAPID_PUBLIC_KEY")!,
  Deno.env.get("VAPID_PRIVATE_KEY")!,
);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const jwt = req.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
  const { data: { user } } = await db.auth.getUser(jwt);
  if (!user) return reply({ error: "Not signed in" }, 401);
  const { data: me } = await db.from("members").select("role, status").eq("id", user.id).single();
  if (me?.status !== "approved") return reply({ error: "Not approved" }, 403);
  const staff = ["admin", "committee"].includes(me.role);

  const { type, id } = await req.json();
  // recipients: push_subs joined to approved members, narrowed per type
  let q = db.from("push_subs").select("endpoint, sub, member_id, members!inner(status, role, flat_id)").eq("members.status", "approved");
  let msg: { title: string; body: string; url: string };

  if (type === "entry") {
    if (!staff && me.role !== "guard") return reply({ error: "Not allowed" }, 403);
    const { data: e } = await db.from("gate_log").select("kind, name, plate, flat_id").eq("id", id).single();
    if (!e?.flat_id) return reply({ error: "Entry not found" }, 404);
    q = q.eq("members.flat_id", e.flat_id);
    msg = { title: "Visitor at the gate", body: `${e.name ?? "Visitor"} (${e.kind}${e.plate ? ", " + e.plate : ""}) is waiting for your approval`, url: "#/home" };
  } else if (type === "sos") {
    const { data: s } = await db.from("sos").select("member_id, flats(tower, number), members!sos_member_id_fkey(name)").eq("id", id).single();
    if (s?.member_id !== user.id) return reply({ error: "Not allowed" }, 403);
    q = q.in("members.role", ["guard", "admin", "committee"]);
    // deno-lint-ignore no-explicit-any
    const f = s.flats as any, m = s.members as any;
    msg = { title: "🚨 SOS EMERGENCY", body: `${m?.name ?? "A resident"}${f ? ` · ${f.tower}-${f.number}` : ""} needs help now`, url: "#/home" };
  } else if (type === "notice") {
    if (!staff) return reply({ error: "Not allowed" }, 403);
    const { data: n } = await db.from("notices").select("title, body").eq("id", id).single();
    if (!n) return reply({ error: "Notice not found" }, 404);
    msg = { title: "📢 " + n.title, body: n.body.slice(0, 140), url: "#/notices" };
  } else if (type === "bills") {
    if (!["admin", "treasurer"].includes(me.role)) return reply({ error: "Not allowed" }, 403);
    const { data: unpaid } = await db.from("bills").select("flat_id").eq("status", "unpaid");
    const flats = [...new Set((unpaid ?? []).map((b) => b.flat_id))];
    if (!flats.length) return reply({ sent: 0 });
    q = q.in("members.flat_id", flats);
    msg = { title: "Maintenance due", body: "You have an unpaid maintenance bill. Tap to pay by UPI.", url: "#/bills" };
  } else if (type === "invoice") {
    if (!["admin", "committee", "treasurer"].includes(me.role)) return reply({ error: "Not allowed" }, 403);
    const { data: inv } = await db.from("invoices").select("vendor, amount, created_by").eq("id", id).single();
    if (inv?.created_by !== user.id) return reply({ error: "Not allowed" }, 403);
    q = q.in("members.role", ["admin", "committee"]).neq("member_id", user.id);
    msg = { title: "Invoice to approve", body: `${inv.vendor} · ₹${Number(inv.amount).toLocaleString("en-IN")} needs your approval`, url: "#/invoices/review" };
  } else {
    return reply({ error: "Unknown type" }, 400);
  }

  const { data: subs, error } = await q;
  if (error) return reply({ error: error.message }, 500);
  let sent = 0;
  await Promise.all((subs ?? []).map((s) =>
    webpush.sendNotification(s.sub, JSON.stringify(msg), { TTL: 3600, urgency: type === "sos" ? "high" : "normal" })
      .then(() => sent++)
      .catch(async (err: { statusCode?: number; message?: string }) => {
        console.warn("push failed", err.statusCode, err.message);
        // browser unsubscribed or app uninstalled
        if (err.statusCode === 404 || err.statusCode === 410) await db.from("push_subs").delete().eq("endpoint", s.endpoint);
      })
  ));
  return reply({ sent });
});
