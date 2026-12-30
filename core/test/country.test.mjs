// The engine has no Sierra Leone facts of its own: a made-up country profile with its own
// emergency number, towns, types and local-language danger words must drive every answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCarePath, SIERRA_LEONE } from '../src/core.js';

const TESTLAND = {
  code: 'TL', name: 'Testland', emergencyNumber: '999',
  bbox: { minLat: 0, maxLat: 2, minLon: 30, maxLon: 32 },
  sourceLine: 'Source: Testland open facility list (CC BY 4.0).',
  dataset: { name: 'Testland facilities', publisher: 'Testland MoH', doi: '', license: 'CC BY 4.0' },
  types: {
    REFERRAL: { rank: 3, label: 'Referral Hospital', about: 'emergencies' },
    HEALTH_CENTRE: { rank: 2, label: 'Health Centre', about: 'everyday care' },
    DISPENSARY: { rank: 1, label: 'Dispensary', about: 'first stop' },
  },
  districtAliases: { 'river side': 'Riverside' },
  towns: { capitalia: { lat: 1.0, lon: 31.0, district: 'Central' } },
  localDanger: [/(?<!\p{L})(anaanguka)(?!\p{L})/u],
};
const facilities = [
  { id: 't1', name: 'Capitalia Referral Hospital', community: 'Capitalia', district: 'Central', type: 'REFERRAL', ownership: 'Government', functional: true, located: true, lat: 1.01, lon: 31.0 },
  { id: 't2', name: 'Hillside Health Centre', community: 'Hillside', district: 'Central', type: 'HEALTH_CENTRE', ownership: 'Government', functional: true, located: true, lat: 1.05, lon: 31.02 },
  { id: 't3', name: 'Riverside Dispensary', community: 'Riverside', district: 'Riverside', type: 'DISPENSARY', ownership: 'NGO', functional: true, located: true, lat: 0.5, lon: 30.5 },
];
const tl = createCarePath({ facilities }, { country: TESTLAND });

test('another country: its towns, aliases, types, number and language drive the answers', () => {
  const p = tl.locate("I'm in Capitalia");
  assert.equal(p.how, 'town');
  assert.equal(tl.nearest(p, { types: ['REFERRAL'] })[0].facility.name, 'Capitalia Referral Hospital');
  assert.equal(tl.matchDistrict('river side area'), 'Riverside');
  assert.equal(tl.locate('Hillside').how, 'community');
  assert.match(tl.describe(facilities[1], 2), /Health Centre/);
  assert.ok(tl.emergencyAnswer(p).text.startsWith('This sounds like an emergency. Call 999 now'));
  assert.equal(tl.emergencyAnswer(p).source, TESTLAND.sourceLine);
  assert.equal(tl.emergencyNumber, '999');
});

test('danger words: English everywhere, local words only in their own country', () => {
  assert.ok(tl.detectEmergency('he is not breathing'));
  assert.ok(tl.detectEmergency('baba anaanguka'));
  assert.ok(!tl.detectEmergency('i fɔdɔm'), 'Krio words belong to the Sierra Leone profile');
  const sl = createCarePath({ facilities: [] });
  assert.ok(sl.detectEmergency('i fɔdɔm'));
  assert.equal(sl.country, SIERRA_LEONE);
  assert.equal(sl.emergencyNumber, '112');
});

test('Sierra Leone towns do not leak into another country', () => {
  assert.equal(tl.locate('Makeni'), null);
  assert.equal(tl.locate('Freetown'), null);
});
