# CarePath Voice

**A phone line that finds the nearest working health facility in Sierra Leone.** You call and say your town or village and what you need. It names the nearest working facility from the Ministry of Health's official list, texts you the details, and can call you back the next morning with a reminder. It works on any phone, with no internet and no smartphone.

It is an entry to the Twilio Voice AI challenge, Track 1, 2027.

**Test page (no phone needed):** https://carepath-voice.onrender.com. It runs the same conversation as the phone line. It's hosted on a free plan, so the first visit after a quiet spell can take about a minute to wake up.

## Why a phone line

Most people in Sierra Leone have a basic mobile phone. Far fewer have a smartphone with data. When a child is sick or a birth is coming, the usual way to find care is to ask around. The Ministry of Health and GRID3 publish an official list of 1,616 facilities, with each one's location, type and whether it is working (CC BY 4.0). CarePath Voice puts that list behind a phone number.

## What a call sounds like

> **CarePath:** Hello, this is CarePath… Tell me your town or village, and what you need.
> **Caller:** I'm in Kasse, my baby needs vaccines.
> **CarePath:** The nearest place for mother and child care is Kasse MCHP, a maternal & child health post in Kasse, Bo district, less than one kilometre away in a straight line. Another option is Ngessehun MCHP, about 3 and a half kilometres away… Would you like me to send this to your phone as a text message?
> **Caller:** Yes.
> **CarePath:** Done… Would you like a reminder call tomorrow at eight in the morning?

- **Danger signs come first.** If the caller says something like "collapsed", "not breathing", "fits" or "bleeding a lot", the first words they hear are *"Hang up now and call 112."* The line then names the nearest hospital and texts it to them.
- **Facts come from code, not AI.** Twilio ConversationRelay handles speech-to-text and text-to-speech. The facility, type and distance always come from `core/` and the official dataset. A language model is optional: it only helps understand a place name that speech-to-text misheard, and its answer still has to match the official list.
- **Krio and Krio-English.** The line understands common Krio:
  - Places: "a de na Makeni".
  - Needs: "mi pikin sik", "i get belle", "vaksin", "ɔspitul".
  - Danger signs: "i fɔdɔm", "fit de ketch am", "blɔd de kam", "i nɔ de brɛt".
  - Yes and no: "ehe", "ɔya" and "nɔ".

  The optional AI helper is told to expect Krio mixes too. Replies are in plain English.
- **Tuned for real calls.**
  - *Speech hints:* every call passes Sierra Leone's towns, districts and common Krio words ("pikin", "belle") to ConversationRelay as speech-recognition hints. Without them, speech-to-text often mishears names like "Kailahun" or "Port Loko".
  - *Barge-in:* callers can talk over the line at any point (`interruptible="any"`). The test page log shows how much they heard before they cut in.
  - *Speed:* every turn records how long the server took to answer, shown on the test page as "answered in … ms". Rules answer in a few milliseconds, and the optional language model is only asked when the rules can't find a place.
- **Keypad fallback.** 1 means yes and 2 means no.
- **WhatsApp too.** WhatsApp is where most people in Sierra Leone already are. The same server answers WhatsApp (and plain SMS) messages at `/whatsapp`, with the same understanding and the same data. Replies are short and written, with a map link, so there's nothing to text afterwards. An emergency still comes first. The test page has a **Phone call / WhatsApp** switch so you can try both.
- **Honest about limits.** The line never diagnoses, never suggests medicines, and never claims services or opening hours, because the list doesn't include them. Every distance is described as a straight line.

## Built for Sierra Leone, ready for other countries

Everything country-specific (emergency number, towns, facility types, local-language danger words, data credit) lives in one country profile. Tests run the engine on a made-up second country to prove that no Sierra Leone fact is hard-coded. GRID3 publishes the same kind of open facility list for many countries. See [COUNTRIES.md](COUNTRIES.md) for how to add one.

## How it works

```
Caller ──> Twilio number ──POST /voice──> server (checks X-Twilio-Signature)
                         <── TwiML <Connect><ConversationRelay url="wss://…/relay?t=one-time-token">
Twilio ConversationRelay <══ WebSocket /relay ══> dialog.js ──> core/ (MoHS + GRID3 data, SHA-256 pinned)
                                                       ├─> Twilio SMS (details)
                                                       └─> reminder store ──> Twilio call next morning
```

- **Zero dependencies.** Node 22 and its built-in modules only, including a small RFC 6455 WebSocket server in `server/ws.js`.
- **Security:**
  - Every `/voice` request must carry a valid Twilio signature.
  - The relay WebSocket only accepts a one-time token issued by that signed request.
  - The public log masks phone numbers and is never written to disk.
- **Test page (`/`):** a chat that runs the same conversation without a phone, plus a live, masked log of calls.

## Run it

```bash
npm test                      # 38 tests: dialog, WebSocket, signatures, a full simulated call, core
PORT=8790 ALLOW_UNSIGNED=1 npm start   # local only; open http://localhost:8790
```

## Connect a Twilio number

1. Deploy the server. Any Node 22 host with WebSockets works; `render.yaml` is included.
2. Set these environment variables:
   - `PUBLIC_URL`, for example `https://carepath-voice.onrender.com`
   - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_NUMBER`
   - Optional: `LLM_API_KEY`, plus `LLM_BASE_URL` and `LLM_MODEL` for any OpenAI-compatible API
3. For WhatsApp: in the Twilio Console's WhatsApp sandbox, or on an approved WhatsApp sender, set **When a message comes in** to `POST {PUBLIC_URL}/whatsapp`. The same URL works for SMS on the number.
4. In the Twilio Console, set the number's **A call comes in** webhook to `POST {PUBLIC_URL}/voice`, with exactly that URL. The signature check uses it, so leave off any trailing slash or extra query. ConversationRelay may first ask you to accept Twilio's AI features terms in the Console.
5. Recommended: create a Messaging Service that holds the number, and set `TWILIO_MESSAGING_SERVICE_SID`. Reminders then also go out as a text that **Twilio schedules and keeps**, so a restart or a sleeping free host can't lose them. The spoken reminder call is placed by this server as well.
6. Free hosts sleep when idle. The `keep-awake` workflow pings `/healthz` only during the judging window, which also runs any reminder that came due. To turn it on, put the public URL in `.github/ping-url.txt`.

## Layout

```
server/server.js   HTTP routes, the ConversationRelay socket, reminders, the test-page simulator
server/dialog.js   the conversation (pure; easy to test)
server/nlu.js      place and need understanding: rules first, optional LLM
server/twilio.js   signature checks, SMS, calls, TwiML
server/ws.js       minimal WebSocket server
core/, data/       shared CarePath engine and the cleaned, hash-pinned dataset
public/            the test page
```

## Licence

- Code: MIT.
- Data: CC BY 4.0, from the MoHS and GRID3. See [DATA-NOTICE.md](DATA-NOTICE.md).
