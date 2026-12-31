import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/server.js";
import { signature, validSignature, mask, relayTwiml } from "../server/twilio.js";
import { encodeFrame, decodeFrames, acceptKey } from "../server/ws.js";

const sent = [];
const fakeTwilio = { live: true, token: "test-token", canSchedule: true, sms: async (to, text) => sent.push({ kind: "sms", to, text }), scheduleSms: async (to, text, at) => sent.push({ kind: "scheduled", to, text, at }), call: async (to, twiml) => sent.push({ kind: "call", to, twiml }) };
let clock = new Date("2027-01-20T15:00:00Z");
const app = await createApp({ env: { PUBLIC_URL: "https://voice.example.com", VOICE_DATA: mkdtempSync(join(tmpdir(), "voice-")) }, twilio: fakeTwilio, llm: null, now: () => clock });
await new Promise(r => app.server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${app.server.address().port}`;
after(() => app.server.close());

test("Twilio signatures: the documented example and tampering", () => {
  // Example from Twilio's security docs (also checked with openssl).
  const params = { CallSid: "CA1234567890ABCDE", Caller: "+12349013030", Digits: "1234", From: "+12349013030", To: "+18005551212" };
  const url = "https://mycompany.com/myapp.php?foo=1&bar=2";
  assert.equal(signature("12345", url, params), "0/KCTR6DLpKmkAf8muzZqo1nDgQ=");
  assert.ok(validSignature("12345", "0/KCTR6DLpKmkAf8muzZqo1nDgQ=", url, params));
  assert.ok(!validSignature("12345", "0/KCTR6DLpKmkAf8muzZqo1nDgQ=", url, { ...params, Digits: "9999" }));
  assert.ok(!validSignature("", "x", url, params));
});

test("WebSocket framing round-trips, with masking and long payloads", () => {
  assert.equal(acceptKey("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="); // RFC 6455 example
  const long = "x".repeat(70000);
  const { frames, rest } = decodeFrames(Buffer.concat([encodeFrame("hi"), encodeFrame(long), Buffer.from([0x81])]));
  assert.equal(frames[0].payload.toString(), "hi");
  assert.equal(frames[1].payload.length, 70000);
  assert.equal(rest.length, 1);
  // a masked client frame
  const mask = Buffer.from([1, 2, 3, 4]), data = Buffer.from("yes");
  const masked = Buffer.from(data.map((b, i) => b ^ mask[i % 4]));
  assert.equal(decodeFrames(Buffer.concat([Buffer.from([0x81, 0x80 | 3]), mask, masked])).frames[0].payload.toString(), "yes");
});

test("numbers are masked and TwiML is escaped", () => {
  assert.equal(mask("+23275357162"), "+23•••••••62");
  assert.match(relayTwiml({ wsUrl: "wss://h/relay?t=a&b", greeting: "Hi <you>" }), /t=a&amp;b".*Hi &lt;you&gt;/);
});

test("/voice refuses unsigned requests and answers signed ones with ConversationRelay", async () => {
  const form = { CallSid: "CA1", From: "+15551234567", To: "+15557654321" };
  const bad = await fetch(base + "/voice", { method: "POST", body: new URLSearchParams(form) });
  assert.equal(bad.status, 403);
  const sig = signature("test-token", "https://voice.example.com/voice", form);
  const ok = await fetch(base + "/voice", { method: "POST", headers: { "x-twilio-signature": sig, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form) });
  assert.equal(ok.status, 200);
  const xml = await ok.text();
  assert.match(xml, /<ConversationRelay url="wss:\/\/voice\.example\.com\/relay\?t=[0-9a-f]{32}"/);
  assert.match(xml, /welcomeGreeting="Hello, this is CarePath/);
  assert.match(xml, /interruptible="any"/);
  const hints = xml.match(/hints="([^"]*)"/)[1].split(",");
  for (const h of ["Kenema", "Port Loko", "Kailahun", "pikin"]) assert.ok(hints.includes(h), `speech hint ${h}`);
});

test("the relay refuses sockets without a token from /voice", async () => {
  const ws = new WebSocket(base.replace("http", "ws") + "/relay?t=nope");
  const result = await new Promise(r => { ws.onopen = () => r("open"); ws.onerror = () => r("refused"); });
  assert.equal(result, "refused");
});

test("a full call over ConversationRelay: answer, SMS, reminder, end, reminder call", async () => {
  sent.length = 0;
  const t = app.tokens.newToken();
  const ws = new WebSocket(base.replace("http", "ws") + `/relay?t=${t}`);
  const inbox = [];
  const next = () => new Promise(r => { const tick = () => (inbox.length ? r(inbox.shift()) : setTimeout(tick, 20)); tick(); });
  ws.onmessage = e => inbox.push(JSON.parse(e.data));
  await new Promise(r => (ws.onopen = r));
  ws.send(JSON.stringify({ type: "setup", from: "+23275357162", callSid: "CA9" }));
  ws.send(JSON.stringify({ type: "prompt", voicePrompt: "I'm in Kenema and need a hospital", last: true }));
  const a = await next();
  assert.equal(a.type, "text");
  assert.equal(a.last, true);
  assert.match(a.token, /nearest hospital is/i);
  ws.send(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "The nearest" })); // logged, no reply
  ws.send(JSON.stringify({ type: "dtmf", digit: "1" })); // keypad yes
  const b = await next();
  assert.match(b.token, /sending the text/);
  ws.send(JSON.stringify({ type: "prompt", voicePrompt: "yes", last: true }));
  const c = await next();
  assert.match(c.token, /remind you tomorrow at eight/);
  const end = await next();
  assert.equal(end.type, "end");
  ws.close();
  const turns = (await fetch(base + "/api/log").then(r => r.json())).log;
  assert.ok(turns.some(e => /interrupted after hearing: “The nearest”/.test(e.reply)), "barge-in is logged");
  assert.ok(turns.some(e => e.said && typeof e.ms === "number"), "each turn records how fast it was answered");
  assert.ok(!JSON.stringify(turns).includes("75357162"), "the log never shows the full number");
  assert.equal(sent[0].kind, "sms");
  assert.equal(sent[0].to, "+23275357162");
  assert.match(sent[0].text, /Kenema/);
  assert.equal(app.reminders().length, 1);
  const scheduled = sent.find(x => x.kind === "scheduled");
  assert.ok(scheduled, "a durable reminder text is scheduled with Twilio");
  assert.equal(scheduled.at, "2027-01-21T08:00:00.000Z");
  assert.match(scheduled.text, /^CarePath reminder: .*Kenema/);
  // the next morning the reminder call goes out, once
  clock = new Date("2027-01-21T08:00:30Z");
  // a keep-awake ping or health check also triggers due reminders
  await fetch(base + "/healthz");
  await new Promise(r => setTimeout(r, 100));
  assert.equal(await app.runDueReminders(), 0, "the health check already placed it");
  assert.equal(sent.at(-1).kind, "call");
  assert.match(sent.at(-1).twiml, /<Say>This is CarePath with your reminder/);
  assert.equal(await app.runDueReminders(), 0);
  // the public log never shows the full number
  const { log } = await fetch(base + "/api/log").then(r => r.json());
  assert.ok(log.length > 0);
  assert.ok(!JSON.stringify(turns).includes("75357162"));
});

test("the test page simulator runs the same conversation without sending anything", async () => {
  sent.length = 0;
  const post = body => fetch(base + "/api/simulate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(r => r.json());
  const g = await post({ session: "s1", restart: true });
  assert.match(g.say, /Hello, this is CarePath/);
  const r = await post({ session: "s1", text: "Nearest hospital to Kabala" });
  assert.match(r.say, /Kabala Government Hospital/);
  const y = await post({ session: "s1", text: "yes" });
  assert.equal(y.actions[0].type, "sms");
  assert.equal(sent.length, 0, "the simulator must not send real SMS");
  const home = await fetch(base + "/");
  assert.match(await home.text(), /CarePath Voice/);
  assert.equal((await fetch(base + "/../server/server.js")).status, 404);
});

test("/whatsapp: signed messages get a TwiML reply; unsigned are refused; numbers stay masked", async () => {
  const form = { From: "whatsapp:+23275357162", To: "whatsapp:+14155238886", Body: "I'm in Bo, nearest hospital please" };
  const bad = await fetch(base + "/whatsapp", { method: "POST", body: new URLSearchParams(form) });
  assert.equal(bad.status, 403);
  const post = async f => {
    const sig = signature("test-token", "https://voice.example.com/whatsapp", f);
    const r = await fetch(base + "/whatsapp", { method: "POST", headers: { "x-twilio-signature": sig, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(f) });
    return { status: r.status, xml: await r.text() };
  };
  const hi = await post({ ...form, From: "whatsapp:+23288000001", Body: "Hello" });
  assert.match(hi.xml, /<Message>Hello, this is CarePath/);
  const r = await post(form);
  assert.equal(r.status, 200);
  assert.match(r.xml, /^<\?xml.*<Response><Message>Nearest hospital:\n\*Bo Government Hospital\*/s);
  assert.match(r.xml, /maps\.google\.com\/\?q=[\d.-]+,[\d.-]+/);
  const { log } = await fetch(base + "/api/log").then(x => x.json());
  assert.ok(log.some(e => e.kind === "whatsapp"));
  assert.ok(!JSON.stringify(log).includes("75357162"));
});
