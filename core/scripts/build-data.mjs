#!/usr/bin/env node
// Cleans the Sierra Leone National Health Facilities Dataset v01 (MoHS + GRID3, CC BY 4.0)
// into data/facilities.json and writes its SHA-256 to data/facilities.sha256.
// Usage: node scripts/build-data.mjs <input.csv> [outDir]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';


// Sierra Leone bounding box with a small margin.
const BBOX = { minLat: 6.8, maxLat: 10.1, minLon: -13.4, maxLon: -10.2 };
const TYPES = ['HOSPITAL', 'CHC', 'CHP', 'MCHP', 'CLINIC'];

export function parseCsv(text) {
  const rows = []; let row = []; let field = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows.filter(r => r.length > 1 || r[0] !== '');
  return body.map(r => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

const tidy = s => s.replace(/\s+/g, ' ').trim();

export function clean(records) {
  const report = { input: records.length, noLocation: [], droppedBadCoords: [], droppedDuplicates: [], unknownType: [] };
  const seen = new Set(); const out = [];
  for (const r of records) {
    let lat = r.lat === '' ? NaN : Number(r.lat), lon = r.long === '' ? NaN : Number(r.long);
    const name = tidy(r.facility || r.fac_name || '').replace(/'S\b/g, "'s");
    // (0,0) and blanks mean "no GPS point in the dataset": keep the facility for name search,
    // but it can never be ranked by distance.
    const located = Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0);
    if (!located) { report.noLocation.push(`${r.FID} ${name}`); lat = null; lon = null; }
    else if (lat < BBOX.minLat || lat > BBOX.maxLat || lon < BBOX.minLon || lon > BBOX.maxLon) {
      report.droppedBadCoords.push(`${r.FID} ${name}`); continue;
    }
    const key = `${name.toLowerCase()}|${r.district}|${lat}|${lon}`;
    if (seen.has(key)) { report.droppedDuplicates.push(`${r.FID} ${name}`); continue; }
    seen.add(key);
    const type = (r.type || '').toUpperCase();
    if (!TYPES.includes(type)) report.unknownType.push(`${r.FID} ${name} (${r.type})`);
    out.push({
      // The dataset's row id is unique. DHIS2 ids are not: 119 rows say "No Data", and a
      // hospital and its under-fives clinic can share one. Keep the DHIS2 id separately.
      id: `grid3-${r.FID}`,
      dhis2Id: r.dhis2_id && !/^no data$/i.test(r.dhis2_id) ? r.dhis2_id : null,
      name,
      community: tidy(r.community || ''),
      district: tidy(r.district || ''),
      type,
      ownership: tidy(r.ownership || ''),
      functional: /^functional$/i.test(r.functional || ''),
      located,
      lat: located ? Number(lat.toFixed(6)) : null,
      lon: located ? Number(lon.toFixed(6)) : null,
      geoYear: Number(r.geo_date) > 0 ? Number(r.geo_date) : null,
    });
  }
  out.sort((a, b) => a.district.localeCompare(b.district) || a.name.localeCompare(b.name));
  report.output = out.length;
  return { facilities: out, report };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , input, outDir = 'data'] = process.argv;
  if (!input) { console.error('usage: build-data.mjs <input.csv> [outDir]'); process.exit(1); }
  const { facilities, report } = clean(parseCsv(readFileSync(input, 'utf8')));
  const payload = {
    dataset: 'Sierra Leone National Health Facilities Dataset, Version 01',
    publisher: 'Sierra Leone Ministry of Health and Sanitation (MoHS) and GRID3 (CIESIN, Columbia University)',
    doi: 'https://doi.org/10.7916/ag19-s334',
    license: 'CC BY 4.0',
    count: facilities.length,
    facilities,
  };
  const json = JSON.stringify(payload);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'facilities.json'), json);
  const sha = createHash('sha256').update(json).digest('hex');
  writeFileSync(join(outDir, 'facilities.sha256'), sha + '\n');
  writeFileSync(join(outDir, 'cleaning-report.json'), JSON.stringify(report, null, 2));
  console.log(`kept ${report.output}/${report.input}; no GPS ${report.noLocation.length}; bad coords ${report.droppedBadCoords.length}; duplicates ${report.droppedDuplicates.length}; unknown type ${report.unknownType.length}`);
  console.log('sha256', sha);
}
