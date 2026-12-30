import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parseCsv, clean } from '../scripts/build-data.mjs';
import { createCarePath, detectEmergency, haversineKm, loadVerified, sha256Hex, SOURCE_LINE } from '../src/core.js';

const { facilities, report } = clean(parseCsv(readFileSync(new URL('./fixtures/sample.csv', import.meta.url), 'utf8')));
const cp = createCarePath({ facilities });

test('cleaning drops bad coordinates and duplicates, keeps quoted commas', () => {
  assert.equal(report.input, 11);
  assert.equal(report.droppedBadCoords.length, 1);
  assert.equal(report.droppedDuplicates.length, 1);
  assert.equal(report.noLocation.length, 1);
  assert.equal(facilities.length, 9);
  assert.ok(facilities.some(f => f.community === 'Kissy, East'));
  assert.equal(facilities.find(f => f.name === 'Closed Place CHP').functional, false);
});

test('haversine is sane (Bo to Freetown ~ 170-200 km)', () => {
  const d = haversineKm({ lat: 7.96, lon: -11.74 }, { lat: 8.48, lon: -13.23 });
  assert.ok(d > 150 && d < 200, String(d));
});

test('nearest skips non-functional facilities by default', () => {
  const [first] = cp.nearest({ lat: 7.506, lon: -11.878 });
  assert.equal(first.facility.name, 'Bum Kaku MCHP');
  const all = cp.nearest({ lat: 7.506, lon: -11.878 }, { functionalOnly: false });
  assert.equal(all[0].facility.name, 'Closed Place CHP');
});

test('nearest respects type filter and sorts by distance', () => {
  const r = cp.nearest({ lat: 7.5, lon: -11.88 }, { types: ['hospital'], limit: 5 });
  assert.equal(r.length, 1);
  assert.equal(r[0].facility.type, 'HOSPITAL');
  const many = cp.nearest({ lat: 7.5, lon: -11.88 }, { limit: 10 });
  for (let i = 1; i < many.length; i++) assert.ok(many[i].distanceKm >= many[i - 1].distanceKm);
});

test('nearest rejects a missing point', () => {
  assert.throws(() => cp.nearest(null));
});

test('search finds by name and community, case-insensitive', () => {
  assert.equal(cp.search('jimmi')[0].name, 'Jimmi CHC');
  assert.equal(cp.search('KASSE mchp')[0].name, 'Kasse MCHP');
  assert.deepEqual(cp.search('zzzz'), []);
  assert.deepEqual(cp.search(''), []);
});

test('district matching handles towns and full names', () => {
  assert.equal(cp.matchDistrict('I live in Freetown'), 'Western Area Urban');
  assert.equal(cp.matchDistrict('makeni'), 'Bombali');
  assert.equal(cp.matchDistrict('port loko town'), 'Port Loko');
  assert.equal(cp.matchDistrict('bonny'), null); // "bo" must not match inside words
});

test('locate prefers a community over the district centroid', () => {
  const p = cp.locate("I'm in Kasse, Bo");
  assert.equal(p.how, 'community');
  assert.equal(p.place, 'Kasse');
  assert.equal(cp.locate('somewhere in Bo').how, 'town');
  assert.equal(cp.locate('western urban').how, 'district');
  assert.equal(cp.locate('the moon'), null);
});

test('danger signs trigger emergency mode; ordinary requests do not', () => {
  for (const s of ['my baby is not breathing', 'she is having a fit', 'he collapsed', 'bleeding heavily after delivery',
    'snake bite on his leg', 'okada accident', 'pikin no de breath', 'chest pain']) {
    assert.ok(detectEmergency(s), s);
  }
  for (const s of ['where can I vaccinate my child', 'antenatal clinic near Kasse', 'I want to keep fit', 'nearest hospital']) {
    assert.ok(!detectEmergency(s), s);
  }
});

test('emergency answer leads with 112 and names a hospital', () => {
  const a = cp.emergencyAnswer({ lat: 7.5, lon: -11.88 });
  assert.ok(a.text.startsWith('This sounds like an emergency. Call 112 now'));
  assert.match(a.text, /Test Town Hospital/);
  assert.equal(a.source, SOURCE_LINE);
  assert.match(createCarePath({ facilities }, { emergencyNumber: '117' }).emergencyAnswer().text, /Call 117/);
});

test('dataset hash pinning detects tampering', async () => {
  const json = JSON.stringify({ facilities });
  const sha = await sha256Hex(json);
  const ok = await loadVerified(json, sha);
  assert.equal(ok.sourceInfo().sha256, sha);
  await assert.rejects(loadVerified(json.replace('Jimmi', 'Jimmy'), sha), /hash mismatch/);
});

const realDir = [new URL('../data/', import.meta.url), new URL('../../data/', import.meta.url)]
  .find(u => existsSync(new URL('facilities.json', u))) || new URL('../data/', import.meta.url);
const real = new URL('facilities.json', realDir);
test('real dataset (if built) is complete and pinned', { skip: !existsSync(real) }, async () => {
  const text = readFileSync(real, 'utf8');
  const pinned = readFileSync(new URL('facilities.sha256', realDir), 'utf8');
  const engine = await loadVerified(text, pinned);
  assert.equal(engine.districts.length, 16);
  const ids = engine.filterFacilities({ functionalOnly: false }).map(f => f.id);
  assert.equal(new Set(ids).size, ids.length, "facility ids must be unique");
  assert.ok(!ids.includes("No Data"));
  assert.ok(engine.sourceInfo().count > 1500);
  const fr = engine.nearest(engine.locate('Freetown'), { types: ['HOSPITAL'] });
  assert.equal(fr.length, 3);
  assert.ok(fr[0].distanceKm < 5, 'a Freetown hospital should be within 5 km of the town centre');
  assert.equal(engine.search('connaught')[0].name, 'Connaught Hospital');
  // each district-HQ town finds its own government hospital first
  for (const [town, hosp] of [['Kambia', 'Kambia Government Hospital'], ['Kabala', 'Kabala Government Hospital'], ['Koidu', 'Koidu Government Hospital']]) {
    assert.equal(engine.nearest(engine.locate(town), { types: ['HOSPITAL'] })[0].facility.name, hosp);
  }
  // every town centre should have a working facility within 10 km
  for (const town of ['Freetown', 'Makeni', 'Bo', 'Kenema', 'Koidu', 'Kabala', 'Port Loko', 'Kailahun', 'Pujehun', 'Bonthe', 'Moyamba', 'Kambia']) {
    const [n] = engine.nearest(engine.locate(town));
    assert.ok(n.distanceKm < 10, `${town}: ${n.facility.name} ${n.distanceKm} km`);
  }
});

test('facilities without GPS are searchable but never ranked by distance', () => {
  const f = cp.search('ola during')[0];
  assert.equal(f.name, "Ola During Children's Hospital");
  assert.equal(f.located, false);
  assert.match(cp.describe(f), /GPS location is not in the dataset/);
  const all = cp.nearest({ lat: 0.1, lon: 0.1 }, { limit: 50, functionalOnly: false });
  assert.ok(all.every(r => r.facility.located !== false));
  assert.ok(cp.centroids.Kono === undefined); // only unlocated facility in Kono after cleaning
});
