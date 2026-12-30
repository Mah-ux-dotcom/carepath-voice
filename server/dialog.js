// @ts-check
// The phone conversation as a small state machine. It turns what the caller said into
// replies and side effects (send an SMS, schedule a reminder call, hang up).
// Facts (facility, type, distance) come only from the CarePath engine; the language
// model, when one is configured, only helps understand the caller (see nlu.js).
import { TYPE_INFO, SOURCE_LINE } from "../core/src/core.js";
import { understand } from "./nlu.js";

export const EMERGENCY_NUMBER = "112";
export const GREETING =
  "Hello, this is CarePath. I help you find the nearest working health facility in Sierra Leone. " +
  `If someone is in danger right now, hang up and call ${EMERGENCY_NUMBER}. ` +
  "Tell me your town or village, and what you need.";

const YES = /(?<!\p{L})(yes|yeah|yep|yah|ya|sure|ok|okay|please|send|go ahead|do it|correct|right|ehe|ehn|ɔya|oya|na so)(?!\p{L})/iu;
const NO = /(?<!\p{L})(no|nope|nah|don'?t|do not|not now|no thanks|nothing|nɔ|a nɔ want|lɛf am)(?!\p{L})/iu;
const BYE = /(?<!\p{L})(bye|goodbye|good bye|that'?s all|that is all|thank you,? bye|hang up|bai)(?!\p{L})/iu;
const MAX_TRIES = 3;

/** Words for distances on the phone: "about 2 kilometres", "less than 1 kilometre". */
export function spokenKm(km) {
  if (km < 1) return "less than one kilometre";
  const n = km < 10 ? Math.round(km * 2) / 2 : Math.round(km);
  return `about ${String(n).replace(".5", " and a half")} kilometre${n === 1 ? "" : "s"}`;
}

const smsKm = km => (km < 1 ? "under 1 km" : `~${km} km`);

/** The short text message with the facility details. Kept under two SMS segments. */
export function smsText(results, place) {
  const [a, b] = results;
  const line = r => `${r.facility.name} (${TYPE_INFO[r.facility.type]?.label.replace(/ \(.*\)/, "") || r.facility.type}), ${r.facility.community}, ${r.facility.district}. ${smsKm(r.distanceKm)}. Map: https://maps.google.com/?q=${r.facility.lat},${r.facility.lon}`;
  let text = `CarePath: nearest to ${place}: ${line(a)}`;
  if (b && text.length < 180) text += ` | Also: ${b.facility.name}, ${smsKm(b.distanceKm)}.`;
  text += ` Emergency: call ${EMERGENCY_NUMBER}. Data: MoHS/GRID3.`;
  return text;
}

/**
 * Start a conversation.
 * @param {{engine: any, llm?: any, now?: () => Date}} deps
 */
export const CHAT_GREETING =
  "Hello, this is CarePath 🏥 Tell me your town or village and what you need, for example: \"I'm in Makeni, my child is sick\". " +
  `If someone is in danger right now, call ${EMERGENCY_NUMBER}.`;

const mapLink = f => `https://maps.google.com/?q=${f.lat},${f.lon}`;
const chatKm = km => (km < 1 ? "under 1 km" : `about ${km} km`);

/**
 * Start a conversation.
 * channel "voice": a phone call (spoken replies, SMS offer, reminder call, hang up).
 * channel "chat": WhatsApp or SMS (short written replies with map links; never hangs up).
 * @param {{engine: any, llm?: any, now?: () => Date, channel?: "voice" | "chat"}} deps
 */
export function createDialog({ engine, llm = null, now = () => new Date(), channel = "voice" }) {
  const chat = channel === "chat";
  const s = {
    stage: "ask", // ask | offer_sms | offer_reminder | done
    tries: 0,
    place: /** @type {null | {name: string, point: any}} */ (null),
    results: /** @type {any[]} */ ([]),
    need: "any",
    emergency: false,
  };

  function find(point, need) {
    const types = need === "hospital" ? ["HOSPITAL"] : need === "mother_child" ? ["MCHP", "CHC", "CHP"] : undefined;
    let results = engine.nearest(point, { limit: 2, types });
    // If the narrow search finds nothing within 25 km, offer any working facility as well.
    if (types && (!results.length || results[0].distanceKm > 25) && need !== "hospital") {
      results = engine.nearest(point, { limit: 2 });
    }
    return results;
  }

  function describe(r, lead) {
    const f = r.facility;
    const label = TYPE_INFO[f.type]?.label.replace(/ \(.*\)/, "") || f.type;
    return `${lead} is ${f.name}, a ${label.toLowerCase()} in ${f.community}, ${f.district} district, ${spokenKm(r.distanceKm)} away in a straight line.`;
  }

  function answer(results, placeName, need) {
    const [a, b] = results;
    const lead = need === "hospital" ? "The nearest hospital" : need === "mother_child" ? "The nearest place for mother and child care" : "The nearest working facility";
    let text = describe(a, lead);
    if (b) text += ` Another option is ${b.facility.name}, ${spokenKm(b.distanceKm)} away.`;
    text += " Please call ahead if you can, because opening hours can change.";
    return text;
  }

  function reminderTime() {
    // Tomorrow at 08:00 in Freetown, which is GMT all year.
    const d = now();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 8, 0, 0));
  }

  /**
   * Handle one thing the caller said.
   * @param {string} text
   * @returns {Promise<{say: string, actions: any[], stage: string}>}
   */
  async function hear(text) {
    const said = String(text || "").trim();
    const actions = [];
    const reply = say => ({ say, actions, stage: s.stage });

    if (s.stage === "done") return reply("");
    if (!said) return reply("Sorry, I didn't hear anything. Please tell me your town or village.");

    if (BYE.test(said) && !engine.detectEmergency(said)) {
      if (chat) { s.stage = "ask"; s.tries = 0; return reply(`Take care. Message me again any time. Emergency: call ${EMERGENCY_NUMBER}.`); }
      s.stage = "done";
      actions.push({ type: "end" });
      return reply("Thank you for calling CarePath. Take care. Goodbye.");
    }

    // Danger signs always come first, whatever stage we are in.
    if (engine.detectEmergency(said)) {
      s.emergency = true;
      const point = engine.locate(said) || s.place?.point;
      const placeName = point ? point.place : null;
      if (chat) {
        let text = `🚨 This sounds like an emergency. Call ${EMERGENCY_NUMBER} now for an ambulance.`;
        const [h] = point ? engine.nearest(point, { limit: 1, types: ["HOSPITAL"] }) : [];
        if (h) {
          s.place = { name: placeName, point }; s.results = [h]; s.need = "hospital";
          text += `\n\nNearest hospital: ${h.facility.name}, ${h.facility.community}, ${h.facility.district} (${chatKm(h.distanceKm)}, straight line).\nMap: ${mapLink(h.facility)}`;
        } else {
          text += "\n\nTell me your town or village and I will name the nearest hospital.";
        }
        return reply(text);
      }
      let text = `This sounds like an emergency. Hang up now and call ${EMERGENCY_NUMBER} for an ambulance.`;
      if (point) {
        const hospitals = engine.nearest(point, { limit: 2, types: ["HOSPITAL"] });
        if (hospitals.length) {
          s.place = { name: placeName, point };
          s.results = hospitals;
          s.need = "hospital";
          text += ` ${describe(hospitals[0], "The nearest hospital")} I am sending this to your phone by text now.`;
          actions.push({ type: "sms", text: smsText(hospitals, placeName) });
          s.stage = "done";
          actions.push({ type: "end", afterSpeech: true });
          return reply(`${text} Call ${EMERGENCY_NUMBER} now. Goodbye.`);
        }
      }
      return reply(`${text} If you cannot call, tell me your town or village and I will name the nearest hospital.`);
    }

    if (s.stage === "offer_sms") {
      if (YES.test(said) && !NO.test(said)) {
        actions.push({ type: "sms", text: smsText(s.results, s.place?.name || "you") });
        s.stage = "offer_reminder";
        return reply("Done, I am sending the text now. Would you like a reminder tomorrow at eight in the morning? Say yes or no.");
      }
      if (NO.test(said)) {
        s.stage = "ask";
        return reply("Okay. You can ask about another place, or say goodbye.");
      }
      // Not a yes or no: maybe a new place. Fall through to the ask stage.
      s.stage = "ask";
    }

    if (s.stage === "offer_reminder") {
      if (YES.test(said) && !NO.test(said)) {
        const at = reminderTime();
        const f = s.results[0].facility;
        actions.push({
          type: "reminder",
          at: at.toISOString(),
          text: `This is CarePath with your reminder. Your nearest facility is ${f.name} in ${f.community}, ${f.district}. If someone is in danger, call ${EMERGENCY_NUMBER}. Goodbye.`,
          sms: `CarePath reminder: ${f.name}, ${f.community}, ${f.district}. Map: https://maps.google.com/?q=${f.lat},${f.lon} Emergency: call ${EMERGENCY_NUMBER}.`,
        });
        s.stage = "done";
        actions.push({ type: "end", afterSpeech: true });
        return reply("Okay, I will remind you tomorrow at eight in the morning. Take care. Goodbye.");
      }
      s.stage = "done";
      actions.push({ type: "end", afterSpeech: true });
      return reply("Okay, no reminder. Take care. Goodbye.");
    }

    // stage: ask
    const intent = await understand(said, { engine, llm });
    if (intent.need) s.need = intent.need;
    const point = intent.place ? engine.locate(intent.place) : null;
    if (!point) {
      s.tries += 1;
      if (chat) {
        return reply("I couldn't find that place in the official facility list. Please send the nearest town or village, for example Makeni, Bo, Kenema or Kasse.");
      }
      if (s.tries >= MAX_TRIES) {
        s.stage = "done";
        actions.push({ type: "end", afterSpeech: true });
        return reply(`Sorry, I could not find that place. Please call back and say the nearest big town, like Makeni, Bo or Kenema. If someone is in danger, call ${EMERGENCY_NUMBER}. Goodbye.`);
      }
      return reply(s.tries === 1
        ? "I didn't catch the place. Please say the nearest town or village, for example Makeni, Bo, or Kasse."
        : "Sorry, I still don't know that place. Try the name of the nearest big town, or your district.");
    }
    s.tries = 0;
    const results = find(point, s.need);
    if (!results.length) return reply("Sorry, I could not find a working facility near there. Please try the nearest big town.");
    s.place = { name: point.place, point };
    s.results = results;
    if (chat) {
      const [a, b] = results;
      const label = r => TYPE_INFO[r.facility.type]?.label || r.facility.type;
      const lead = s.need === "hospital" ? "Nearest hospital" : s.need === "mother_child" ? "Nearest for mother & child care" : "Nearest working facility";
      let text = `${lead}:\n*${a.facility.name}*, ${label(a)}\n${a.facility.community}, ${a.facility.district} · ${chatKm(a.distanceKm)} (straight line)\nMap: ${mapLink(a.facility)}`;
      if (b) text += `\n\nAlso: ${b.facility.name}, ${chatKm(b.distanceKm)}`;
      if (point.how === "district") text += `\n\n(Measured from the middle of ${point.place} district. Send a town or village for a closer answer.)`;
      text += `\n\nPlease call ahead if you can. Emergency: call ${EMERGENCY_NUMBER}.\nData: Ministry of Health & GRID3.`;
      return reply(text);
    }
    s.stage = "offer_sms";
    const where = point.how === "district" ? ` I measured from the middle of ${point.place} district; say a town or village for a closer answer.` : "";
    return reply(`${answer(results, point.place, s.need)}${where} Would you like me to send this to your phone as a text message?`);
  }

  return { hear, state: s, greeting: chat ? CHAT_GREETING : GREETING, source: SOURCE_LINE };
}
