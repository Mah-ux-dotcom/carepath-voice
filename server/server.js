// @ts-check
// CarePath Voice server: Twilio voice webhook, ConversationRelay WebSocket, reminder
// calls, and a public test page with a text simulator. Zero dependencies.
import http from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, extname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomBytes } from "node:crypto";
import { loadVerified } from "../core/src/core.js";
import { createDialog, GREETING, CHAT_GREETING, EMERGENCY_NUMBER } from "./dialog.js";
import { llmFromEnv } from "./nlu.js";
import { upgrade } from "./ws.js";
import { twilioFromEnv, validSignature, relayTwiml, sayTwiml, messageTwiml, mask } from "./twilio.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const PUBLIC = join(ROOT, "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

/**
 * Build the app. Everything external is injectable so tests run without Twilio or an LLM.
 * @param {{env?: NodeJS.ProcessEnv, twilio?: any, llm?: any, now?: () => Date}} [opts]
 */
// Common Krio words callers use for needs; facility type words help too.
const KRIO_HINTS = ["pikin", "belle", "sik", "ɔspitul", "MCHP", "CHP", "CHC", "vaccine", "pregnant", "ehe", "ɔya"];

/** Town, district and Krio words for ConversationRelay's speech hints, proper nouns capitalised. */
export function speechHintsFor(engine) {
  const cap = s => s.replace(/\b\p{L}/gu, c => c.toUpperCase());
  const towns = Object.keys(engine.country?.towns || {}).map(cap);
  const districts = Array.isArray(engine.districts) ? engine.districts : Object.keys(engine.centroids || {});
  const local = engine.country?.code === "SL" ? KRIO_HINTS : [];
  return [...new Set([...towns, ...districts, ...local])].slice(0, 120);
}

export async function createApp(opts = {}) {
  const env = opts.env || process.env;
  const now = opts.now || (() => new Date());
  const engine = await loadVerified(
    await readFile(join(ROOT, "data/facilities.json"), "utf8"),
    await readFile(join(ROOT, "data/facilities.sha256"), "utf8"),
    { emergencyNumber: EMERGENCY_NUMBER });
  const twilio = opts.twilio || twilioFromEnv(env);
  const llm = opts.llm === undefined ? llmFromEnv(env) : opts.llm;
  const dataDir = env.VOICE_DATA || join(ROOT, "var");
  const publicUrl = (env.PUBLIC_URL || "").replace(/\/$/, "");
  const allowUnsigned = env.ALLOW_UNSIGNED === "1";

  // Place names and local words help speech-to-text hear "Kailahun" or "pikin" correctly.
  const speechHints = speechHintsFor(engine);

  /** Recent turns for the test page. Phone numbers are masked; nothing is written to disk. */
  const log = [];
  function record(entry) {
    log.unshift({ at: now().toISOString(), ...entry });
    log.length = Math.min(log.length, 60);
  }

  // ---- reminders (kept on disk so a restart does not lose them) ----
  let reminders = [];
  const remindersFile = join(dataDir, "reminders.json");
  try { reminders = JSON.parse(await readFile(remindersFile, "utf8")); } catch { reminders = []; }
  async function saveReminders() {
    try { await mkdir(dataDir, { recursive: true }); await writeFile(remindersFile, JSON.stringify(reminders)); } catch (e) { console.error("saving reminders failed", e); }
  }
  async function runDueReminders() {
    const due = reminders.filter(r => new Date(r.at) <= now());
    if (!due.length) return 0;
    reminders = reminders.filter(r => !due.includes(r));
    await saveReminders();
    for (const r of due) {
      try { await twilio.call(r.to, sayTwiml(r.text)); record({ kind: "reminder", caller: mask(r.to), reply: "Reminder call placed." }); }
      catch (e) { record({ kind: "reminder", caller: mask(r.to), reply: `Reminder call failed: ${e.message}` }); }
    }
    return due.length;
  }
  const reminderTimer = setInterval(runDueReminders, 30000);
  reminderTimer.unref?.();

  /** Carry out what the dialog asked for. */
  async function act(actions, phone, kind) {
    for (const a of actions) {
      if (a.type === "sms") {
        if (!phone) continue;
        try { await twilio.sms(phone, a.text); record({ kind, caller: mask(phone), reply: `SMS sent: ${a.text}` }); }
        catch (e) { record({ kind, caller: mask(phone), reply: `SMS failed: ${e.message}` }); }
      }
      if (a.type === "reminder" && phone) {
        // 1. A text that Twilio holds, so a restart or a sleeping host cannot lose it.
        if (twilio.canSchedule) {
          try { await twilio.scheduleSms(phone, a.sms || a.text, a.at); record({ kind, caller: mask(phone), reply: `Reminder text scheduled with Twilio for ${a.at}` }); }
          catch (e) { record({ kind, caller: mask(phone), reply: `Scheduling the reminder text failed: ${e.message}` }); }
        }
        // 2. A spoken reminder call, for callers who don't read, placed by this server.
        reminders.push({ to: phone, at: a.at, text: a.text });
        await saveReminders();
        record({ kind, caller: mask(phone), reply: `Reminder call booked for ${a.at}` });
      }
    }
  }

  // ---- one-time tokens: a relay socket must come from a call that passed /voice ----
  const tokens = new Map();
  function newToken() {
    const t = randomBytes(16).toString("hex");
    tokens.set(t, Date.now());
    for (const [k, at] of tokens) if (Date.now() - at > 120000) tokens.delete(k);
    return t;
  }

  // ---- WhatsApp / SMS chats, one short-lived conversation per sender ----
  const chats = new Map();
  function chatFor(from) {
    let c = chats.get(from);
    if (!c || Date.now() - c.at > 30 * 60000) {
      c = { dialog: createDialog({ engine, llm, now, channel: "chat" }), at: Date.now(), fresh: true };
      chats.set(from, c);
    }
    c.at = Date.now();
    for (const [k, v] of chats) if (Date.now() - v.at > 30 * 60000) chats.delete(k);
    return c;
  }

  // ---- text simulator sessions for the test page ----
  const sims = new Map();
  let simCount = 0, simWindow = Date.now();

  async function body(req) {
    let raw = "";
    for await (const c of req) { raw += c; if (raw.length > 8000) throw new Error("too large"); }
    return raw;
  }
  const send = (res, status, type, data) => { res.writeHead(status, { "content-type": type, "cache-control": "no-store" }); res.end(data); };
  const json = (res, status, data) => send(res, status, "application/json", JSON.stringify(data));

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://local");
      if (url.pathname === "/healthz") {
        // A health check (or a keep-awake ping) also runs any reminder that came due while asleep.
        runDueReminders().catch(() => {});
        return json(res, 200, { ok: true, facilities: engine.sourceInfo().count, twilio: twilio.live, llm: Boolean(llm) });
      }

      if (url.pathname === "/voice" && req.method === "POST") {
        const raw = await body(req);
        const params = Object.fromEntries(new URLSearchParams(raw));
        const fullUrl = `${publicUrl}${req.url}`;
        if (!allowUnsigned && !validSignature(twilio.token, req.headers["x-twilio-signature"], fullUrl, params)) {
          return send(res, 403, "text/plain", "Invalid Twilio signature");
        }
        const host = publicUrl ? new URL(publicUrl).host : req.headers.host;
        const wsUrl = `wss://${host}/relay?t=${newToken()}`;
        record({ kind: "call", caller: mask(params.From), reply: "Call connected." });
        return send(res, 200, "text/xml", relayTwiml({ wsUrl, greeting: GREETING, hints: speechHints }));
      }

      if (url.pathname === "/whatsapp" && req.method === "POST") {
        // Twilio sends WhatsApp (and SMS) messages here. Same signature check as /voice.
        const raw = await body(req);
        const params = Object.fromEntries(new URLSearchParams(raw));
        if (!allowUnsigned && !validSignature(twilio.token, req.headers["x-twilio-signature"], `${publicUrl}${req.url}`, params)) {
          return send(res, 403, "text/plain", "Invalid Twilio signature");
        }
        const from = String(params.From || "");
        const text = String(params.Body || "").slice(0, 600);
        const c = chatFor(from);
        const greet = c.fresh && /^\s*(hi|hello|hey|start|kushe|kushɛ|how di bɔdi|good (morning|afternoon|evening))\W*$/i.test(text);
        c.fresh = false;
        const out = greet ? { say: CHAT_GREETING } : await c.dialog.hear(text);
        record({ kind: from.startsWith("whatsapp:") ? "whatsapp" : "sms", caller: mask(from.replace("whatsapp:", "")), said: text, reply: out.say });
        return send(res, 200, "text/xml", messageTwiml(out.say));
      }

      if (url.pathname === "/api/info") {
        return json(res, 200, { number: env.TWILIO_NUMBER || null, live: twilio.live, llm: Boolean(llm), durableReminders: Boolean(twilio.canSchedule), facilities: engine.sourceInfo().count, greeting: GREETING });
      }
      if (url.pathname === "/api/log") return json(res, 200, { log });

      if (url.pathname === "/api/simulate" && req.method === "POST") {
        if (Date.now() - simWindow > 60000) { simWindow = Date.now(); simCount = 0; }
        if (++simCount > 120) return json(res, 429, { error: "Too many test messages; try again in a minute." });
        let data;
        try { data = JSON.parse(await body(req)); } catch { return json(res, 400, { error: "Bad request" }); }
        const id = String(data.session || "").slice(0, 40);
        if (!id) return json(res, 400, { error: "Missing session" });
        let sim = sims.get(id);
        if (!sim || data.restart) {
          const channel = data.channel === "whatsapp" ? "chat" : "voice";
          sim = { dialog: createDialog({ engine, llm, now, channel }), at: Date.now(), sms: [] };
          sims.set(id, sim);
          for (const [k, v] of sims) if (Date.now() - v.at > 30 * 60000) sims.delete(k);
          if (!data.text) return json(res, 200, { say: channel === "chat" ? CHAT_GREETING : GREETING, actions: [], stage: "ask" });
        }
        sim.at = Date.now();
        const text = String(data.text || "").slice(0, 400);
        const started = Date.now();
        const out = await sim.dialog.hear(text);
        record({ kind: "test page", caller: "web", said: text, reply: out.say, ms: Date.now() - started });
        // The simulator shows the SMS and reminder instead of sending them.
        return json(res, 200, out);
      }

      if (req.method === "GET") {
        const file = join(PUBLIC, url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, ""));
        if (file.startsWith(PUBLIC) && existsSync(file) && !file.includes("..")) return send(res, 200, TYPES[extname(file)] || "application/octet-stream", await readFile(file));
      }
      return send(res, 404, "text/plain", "Not found");
    } catch (err) {
      console.error(err);
      if (!res.headersSent) json(res, 500, { error: "Server error" });
    }
  });

  // ---- ConversationRelay WebSocket ----
  server.on("upgrade", (req, sock) => {
    const url = new URL(req.url || "/", "http://local");
    const t = url.searchParams.get("t") || "";
    if (url.pathname !== "/relay" || !tokens.has(t)) { sock.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; }
    tokens.delete(t);
    const ws = upgrade(req, sock);
    if (!ws) return;
    const dialog = createDialog({ engine, llm, now });
    let phone = "";
    let busy = Promise.resolve();
    ws.on("message", raw => {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (msg.type === "setup") { phone = msg.from || ""; return; }
      let text = null;
      if (msg.type === "prompt" && msg.last !== false) text = msg.voicePrompt;
      if (msg.type === "dtmf") text = msg.digit === "1" ? "yes" : msg.digit === "2" ? "no" : null;
      if (msg.type === "interrupt") {
        // The caller spoke over the line. ConversationRelay has already stopped speaking;
        // log how much they heard so the test page shows barge-in working.
        const heard = String(msg.utteranceUntilInterrupt || "").trim();
        record({ kind: "call", caller: mask(phone), reply: heard ? `Caller interrupted after hearing: “${heard.slice(-80)}”` : "Caller interrupted." });
        return;
      }
      if (text == null) return; // errors and partial prompts need no reply
      busy = busy.then(async () => {
        const started = Date.now();
        const out = await dialog.hear(text);
        record({ kind: "call", caller: mask(phone), said: text, reply: out.say, ms: Date.now() - started });
        if (out.say) ws.send({ type: "text", token: out.say, last: true });
        await act(out.actions, phone, "call");
        if (out.actions.some(a => a.type === "end")) {
          // Let the goodbye be spoken before ending the session (~70 ms per character).
          setTimeout(() => { ws.send({ type: "end" }); }, Math.min(15000, 1500 + out.say.length * 70));
        }
      }).catch(e => console.error("relay turn failed", e));
    });
  });

  return { server, engine, log, reminders: () => reminders, runDueReminders, twilio, tokens: { newToken } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = await createApp();
  const port = Number(process.env.PORT || 8790);
  app.server.listen(port, () => console.log(`CarePath Voice on http://localhost:${port} (Twilio ${app.twilio.live ? "live" : "dry run"})`));
}
