// @ts-check
// Twilio helpers: check request signatures, send SMS, place reminder calls.
// Uses Twilio's REST API with fetch, so no SDK is needed.
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Twilio's X-Twilio-Signature: base64 HMAC-SHA1 of the full URL followed by each POST
 * parameter name and value, sorted by name, using the auth token as key.
 */
export function signature(authToken, url, params = {}) {
  const data = Object.keys(params).sort().reduce((acc, k) => acc + k + params[k], url);
  return createHmac("sha1", authToken).update(Buffer.from(data, "utf8")).digest("base64");
}

export function validSignature(authToken, header, url, params) {
  if (!authToken || !header) return false;
  const want = Buffer.from(signature(authToken, url, params));
  const got = Buffer.from(String(header));
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Hide most of a phone number for logs and the public test page. */
export function mask(number) {
  const s = String(number || "");
  return s.length > 4 ? `${s.slice(0, 3)}${"•".repeat(Math.max(0, s.length - 5))}${s.slice(-2)}` : "•••";
}

export function xmlEscape(s) {
  return String(s).replace(/[<>&'"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]);
}

/** The TwiML that hands the call to ConversationRelay. */
export function relayTwiml({ wsUrl, greeting, language = "en-US", hints = [] }) {
  const h = hints.length ? ` hints="${xmlEscape(hints.join(","))}"` : "";
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><ConversationRelay url="${xmlEscape(wsUrl)}" welcomeGreeting="${xmlEscape(greeting)}" language="${language}" interruptible="any" dtmfDetection="true"${h} /></Connect></Response>`;
}

export function sayTwiml(text) {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${xmlEscape(text)}</Say><Pause length="1"/><Say>${xmlEscape(text)}</Say></Response>`;
}

/**
 * A small Twilio REST client. Without credentials it records what it would send, which
 * keeps the test page and tests working with no account.
 */
export function twilioFromEnv(env = process.env, fetchImpl = fetch) {
  const sid = env.TWILIO_ACCOUNT_SID, token = env.TWILIO_AUTH_TOKEN, from = env.TWILIO_NUMBER;
  const messagingService = env.TWILIO_MESSAGING_SERVICE_SID || "";
  const live = Boolean(sid && token && from);
  const sent = [];
  async function post(path, form) {
    if (!live) { sent.push({ path, form }); return { dryRun: true }; }
    const r = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${sid}/${path}`, {
      method: "POST",
      headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form).toString(),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Twilio ${path} failed: ${r.status} ${body.message || ""}`.trim());
    return body;
  }
  return {
    live,
    token,
    sent,
    sms: (to, text) => post("Messages.json", { To: to, From: from || "", Body: text }),
    /** True when Twilio itself can hold a scheduled text (needs a Messaging Service). */
    canSchedule: Boolean(messagingService),
    /**
     * Ask Twilio to send a text at a fixed time. Twilio keeps it, so it survives restarts of
     * this server. Twilio requires the time to be 15 minutes to 35 days ahead.
     */
    scheduleSms: (to, text, sendAt) => post("Messages.json", { To: to, MessagingServiceSid: messagingService, Body: text, ScheduleType: "fixed", SendAt: sendAt }),
    call: (to, twiml) => post("Calls.json", { To: to, From: from || "", Twiml: twiml }),
  };
}

/** TwiML that replies to an incoming WhatsApp or SMS message. */
export function messageTwiml(text) {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${xmlEscape(text)}</Message></Response>`;
}
