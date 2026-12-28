# CarePath Voice

CarePath Voice is a phone line that anyone in Sierra Leone can call, even without the internet or a smartphone. The caller says where they are and what they need. The line names the nearest **working** health facility, then sends the details by SMS. It is an entry to the Twilio Voice AI challenge, 2027.

> Work in progress. This README grows as milestones land.

## How it is built

- **Calls:** Twilio ConversationRelay runs the conversation over the phone.
- **Facts:** the facility, the distance and the type come from `core/` and the Ministry of Health and GRID3 dataset, never from the language model.
- **Danger signs:** if the caller mentions one, the first thing the line says is "Call 112 now".
- **Follow-up:** an SMS with the facility details, and an optional reminder call.

## Licence

- Code: MIT.
- Data: CC BY 4.0, from the MoHS and GRID3. See [DATA-NOTICE.md](DATA-NOTICE.md).
