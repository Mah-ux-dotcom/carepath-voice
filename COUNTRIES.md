# Adding a country

CarePath is built and proven in Sierra Leone, but the engine itself holds no Sierra Leone facts. Everything country-specific lives in one **country profile**. Tests prove this: `core/test/country.test.mjs` runs the engine on a made-up country, with its own emergency number, towns, facility types and local-language danger words, and checks that no Sierra Leone fact leaks in.

## What a country needs

1. **An open health-facility list** with each facility's name, type, location (GPS) and whether it is working, under a licence that allows reuse.
   - GRID3 publishes health-facility datasets like Sierra Leone's for other countries too.
   - [healthsites.io](https://healthsites.io) (OpenStreetMap) covers almost every country, though with less official detail.
2. **A profile** in `core/src/countries/<country>.js`, written like `sierra-leone.js`:

| Field | What it is | Sierra Leone |
| --- | --- | --- |
| `emergencyNumber` | The number every danger-sign answer starts with | `112` |
| `bbox` | Map boundary; points outside are refused | 6.8–10.1° N, 10.2–13.4° W |
| `types` | Facility types from referral level down, with plain labels | Hospital, CHC, CHP, MCHP, Clinic |
| `towns` | Main towns' centre points, for "I'm in Makeni" | 16 towns |
| `districtAliases` | Names people say for districts | Freetown → Western Area Urban |
| `localDanger` | Danger signs in the local language | Krio: "i fɔdɔm", "fit de ketch am", … |
| `sourceLine`, `dataset` | The credit and licence shown with every answer | MoHS & GRID3, CC BY 4.0 |

3. **A column mapping** in `core/scripts/build-data.mjs`, if the new list names its columns differently. Then build the data, which cleans it and pins its SHA-256, and run the tests.

The English danger signs, nearest-facility search, the "facts from code, never from the AI" rule, the phone line, WhatsApp and the agent network all carry over unchanged.

For CarePath Voice, the spoken greeting and the emergency number in `server/dialog.js` are the other Sierra Leone-specific lines to change.
