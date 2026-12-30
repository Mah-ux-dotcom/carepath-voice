import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createCarePath } from "../core/src/core.js";
import { createDialog, spokenKm, smsText } from "../server/dialog.js";
import { understand, needFrom } from "../server/nlu.js";

const engine = createCarePath(JSON.parse(readFileSync(new URL("../data/facilities.json", import.meta.url), "utf8")));
const at = () => new Date("2027-01-20T15:00:00Z");
const call = () => createDialog({ engine, now: at });

test("spoken distances read naturally", () => {
  assert.equal(spokenKm(0.4), "less than one kilometre");
  assert.equal(spokenKm(1), "about 1 kilometre");
  assert.equal(spokenKm(2.3), "about 2 and a half kilometres");
  assert.equal(spokenKm(14.6), "about 15 kilometres");
});

test("needs are read from everyday words", () => {
  assert.equal(needFrom("my wife is pregnant"), "mother_child");
  assert.equal(needFrom("pikin need vaccine"), "mother_child");
  assert.equal(needFrom("he broke his leg in an accident"), "hospital");
  assert.equal(needFrom("I have a cough"), null);
});

test("a full happy call: place and need, SMS, reminder, goodbye", async () => {
  const d = call();
  const a = await d.hear("I'm in Makeni and I need a hospital");
  assert.match(a.say, /The nearest hospital is Makeni Govt\. Hospital/);
  assert.match(a.say, /straight line/);
  assert.equal(a.stage, "offer_sms");
  const b = await d.hear("yes please");
  assert.equal(b.actions[0].type, "sms");
  assert.match(b.actions[0].text, /^CarePath: nearest to Makeni: Makeni Govt\. Hospital/);
  assert.ok(b.actions[0].text.length <= 306, `SMS is ${b.actions[0].text.length} chars`);
  const c = await d.hear("yes");
  assert.equal(c.actions[0].type, "reminder");
  assert.equal(c.actions[0].at, "2027-01-21T08:00:00.000Z");
  assert.ok(c.actions.some(x => x.type === "end"));
  assert.equal((await d.hear("hello?")).say, "");
});

test("mother and child needs go to MCHP/CHC/CHP first", async () => {
  const d = call();
  const r = await d.hear("We are in Kasse, my baby needs vaccines");
  assert.match(r.say, /mother and child care/);
  assert.match(r.say, /less than one kilometre/);
  const sms = (await d.hear("yes")).actions[0].text;
  assert.match(sms, /under 1 km/);
  assert.doesNotMatch(sms, /~0 km/);
  assert.ok(["MCHP", "CHC", "CHP"].includes(d.state.results[0].facility.type));
});

test("danger signs come first, with the nearest hospital texted", async () => {
  const d = call();
  const r = await d.hear("my husband collapsed, we are in Bo");
  assert.ok(r.say.startsWith("This sounds like an emergency. Hang up now and call 112"));
  assert.match(r.say, /The nearest hospital is/);
  assert.equal(r.actions[0].type, "sms");
  assert.ok(r.actions.some(a => a.type === "end"));
});

test("danger without a place still says 112 and asks for the town", async () => {
  const d = call();
  const r = await d.hear("she is not breathing");
  assert.match(r.say, /call 112/);
  assert.match(r.say, /tell me your town/);
  assert.equal(r.actions.length, 0);
  const r2 = await d.hear("we are in Kenema");
  assert.match(r2.say, /nearest/i);
});

test("unknown places get two retries, then a polite end", async () => {
  const d = call();
  assert.match((await d.hear("somewhere far")).say, /didn't catch the place/);
  assert.match((await d.hear("over there")).say, /still don't know/);
  const last = await d.hear("nowhere");
  assert.match(last.say, /call back/);
  assert.ok(last.actions.some(a => a.type === "end"));
});

test("saying no to the SMS lets the caller ask again; goodbye ends", async () => {
  const d = call();
  await d.hear("nearest clinic to Kabala");
  const n = await d.hear("no thanks");
  assert.equal(n.stage, "ask");
  const again = await d.hear("what about Koidu");
  assert.match(again.say, /Koidu/);
  const bye = await d.hear("okay bye");
  assert.ok(bye.actions.some(a => a.type === "end"));
});

test("a new place instead of yes/no is treated as a new question", async () => {
  const d = call();
  await d.hear("hospital near Kambia");
  const r = await d.hear("actually I'm in Port Loko");
  assert.match(r.say, /Port Loko/);
});

test("the LLM only helps find the place; a made-up place is ignored", async () => {
  const llm = { extract: async t => (t.includes("Makenneh") ? { place: "Makeni", need: "any" } : { place: "Atlantis", need: "hospital" }) };
  assert.deepEqual(await understand("I dey na Makenneh", { engine, llm }), { place: "Makeni", need: "any", via: "llm" });
  const fake = await understand("somewhere strange", { engine, llm });
  assert.equal(fake.place, null);
  const broken = { extract: async () => { throw new Error("down"); } };
  assert.equal((await understand("somewhere strange", { engine, llm: broken })).place, null);
});

test("SMS for two facilities stays short and includes 112", () => {
  const res = engine.nearest(engine.locate("Freetown"), { limit: 2 });
  const t = smsText(res, "Freetown");
  assert.match(t, /call 112/);
  assert.ok(t.length <= 306);
});

test("Krio and Krio-English mixes: place, need, danger signs, yes and no", async () => {
  assert.equal(needFrom("mi pikin sik"), "mother_child");
  assert.equal(needFrom("i get belle"), "mother_child");
  assert.equal(needFrom("we need ɔspitul"), "hospital");
  for (const s of ["i fɔdɔm na di rod", "fit de ketch am", "blɔd de kam plenty", "di pikin nɔ de brɛt", "snek bit am"]) {
    assert.ok(engine.detectEmergency(s), s);
  }
  for (const s of ["a de na Makeni", "mi pikin sik", "i get belle"]) assert.ok(!engine.detectEmergency(s), s);
  const d = call();
  const a = await d.hear("A de na Makeni, mi pikin sik");
  assert.match(a.say, /mother and child care/);
  assert.match(a.say, /Makeni|Bombali/);
  const b = await d.hear("ehe");
  assert.equal(b.actions[0].type, "sms");
  const c = await d.hear("nɔ");
  assert.ok(c.actions.some(x => x.type === "end"));
  const e = await call().hear("mi papa fɔdɔm, wi de na Kenema");
  assert.match(e.say, /^This sounds like an emergency\. Hang up now and call 112/);
  assert.match(e.say, /Kenema/);
});

test("'a de go' (I'm going) does not end the call", async () => {
  const d = call();
  const r = await d.hear("a de go na ɔspitul, wi de na Bo");
  assert.ok(!r.actions.some(a => a.type === "end"));
  assert.match(r.say, /nearest hospital/i);
});

test("WhatsApp/SMS chat: written answers with map links, emergency first, never hangs up", async () => {
  const d = createDialog({ engine, now: at, channel: "chat" });
  const a = await d.hear("a de na Makeni, mi pikin sik");
  assert.match(a.say, /^Nearest for mother & child care:\n\*/);
  assert.match(a.say, /Map: https:\/\/maps\.google\.com\/\?q=/);
  assert.match(a.say, /Emergency: call 112/);
  assert.equal(a.actions.length, 0, "chat replies carry the details themselves: no SMS or hang-up actions");
  const e = await d.hear("she is not breathing, we are in Kenema");
  assert.match(e.say, /^🚨 This sounds like an emergency\. Call 112 now/);
  assert.match(e.say, /Nearest hospital: Kenema Government Hospital/);
  for (let i = 0; i < 4; i++) assert.match((await d.hear("nowhere land")).say, /couldn't find that place/);
  const bye = await d.hear("bye");
  assert.equal(bye.actions.length, 0);
  assert.match((await d.hear("Kabala hospital")).say, /Kabala Government Hospital/, "the chat keeps working after goodbye");
});
