# carepath-core

This is the shared engine behind the CarePath projects. It answers one question: **"Where is the nearest working health facility, and what kind is it?"** It covers all 1,616 facilities in Sierra Leone's official Ministry of Health list.

The facts come from plain code and open government data, never from a language model. A chatbot or voice agent can phrase the answer, but the facility, the distance and the type always come from here. Every answer carries a source line.

## What it does

- `nearest({lat, lon}, {types, limit, functionalOnly})`
  - Ranks facilities by straight-line distance.
  - Skips facilities marked non-functional, and those with no GPS point in the dataset.
- `search("kasse mchp")`
  - Searches by facility name or community, ignoring case and accents.
- `locate("I'm in Makeni")`
  - Turns free text into a point.
  - Uses a known community's location first, then the district's centre.
  - Knows common town names (Freetown, Makeni, Koidu, Kabala and more).
- `detectEmergency(text)` and `emergencyAnswer(point)`
  - Check for danger signs, such as not breathing, fits, heavy bleeding or a snake bite.
  - When one is found, the answer tells the person to **call 112 now** before anything else. The number can be changed.
- `loadVerified(json, sha256)`
  - Refuses to start if the dataset doesn't match its pinned SHA-256 hash.

## Build the data

```bash
node scripts/build-data.mjs sle_health_facilities_grid3_v01.csv data
npm test
```

The cleaning report goes to `data/cleaning-report.json`.

- 55 facilities have no GPS point; the source records them as 0,0. They can be found by name but are never ranked by distance.
- Exact duplicates are removed.

## Limits, stated plainly

- Distances are straight-line distances, not road distances.
- The dataset lists facility type and whether a facility works. It does not list services or opening hours, so CarePath never claims a facility offers a specific service.
- Facility status can change. Every answer says to call ahead.

## Licence

- Code: MIT.
- Data: CC BY 4.0, from the MoHS and GRID3. See [DATA-NOTICE.md](DATA-NOTICE.md).
