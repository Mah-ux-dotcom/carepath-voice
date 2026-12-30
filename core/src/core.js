// carepath-core: plain-code health facility lookup, set up per country by a profile
// (Sierra Leone is the first: src/countries/sierra-leone.js).
// Facts (which facility, how far, what type) always come from this code and the
// MoHS + GRID3 dataset, never from a language model. Zero dependencies; runs in
// browsers and Node 18+.

import { SIERRA_LEONE } from './countries/sierra-leone.js';

export { SIERRA_LEONE };

// The Sierra Leone profile's values, kept under their old names for existing callers.
export const SOURCE_LINE = SIERRA_LEONE.sourceLine;
export const TYPE_INFO = SIERRA_LEONE.types;
export const DISTRICT_ALIASES = SIERRA_LEONE.districtAliases;
export const TOWNS = SIERRA_LEONE.towns;

// Danger signs in English, shared by every country: any match means "call the emergency
// number now" comes first. Short, conservative list (WHO/IMCI-style danger signs).
// Each country profile adds its own local-language signs (localDanger).
const COMMON_DANGER = [
  /not breath|no de breath|can'?t breathe|cannot breathe|stop(ped)? breath|struggl\w* to breathe/,
  /unconscious|not waking|won'?t wake|no de wake|passed out|collapse/,
  /convuls|seizure|\bfits\b|\bfitting\b|having a fit|(di|de|get) fit (ya|now)|catch\w* fit/,
  /bleed\w* (a lot|heavily|heavy|plenty|won'?t stop|no de stop)|heavy bleeding|blood plenty|plenty blood/,
  /chest pain|heart attack|stroke|face droop/,
  /snake ?bite|bitten by (a )?snake|snake bite/,
  /severe burn|bad burn|burn\w* (bad|badly)/,
  /poison|swallow\w* (bleach|kerosene|medicine)/,
  /labou?r .*(bleed|fit|convuls|hours)|baby (stuck|not coming)|pregnan\w* .*(bleed|fit|convuls|severe headache)/,
  /accident|hit by (a )?(car|okada|bike)|gunshot|stab/,
  /suicid|kill (my|him|her)self|end (my|his|her) life/,
];

const norm = s => (s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

export function haversineKm(a, b) {
  const R = 6371, rad = d => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function detectEmergency(text, country = SIERRA_LEONE) {
  const t = norm(text);
  const raw = (text || '').toLowerCase();
  return [...COMMON_DANGER, ...(country.localDanger || [])].some(re => re.test(t) || re.test(raw));
}

export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const buf = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Verify the dataset text against a pinned hash, then build the engine.
export async function loadVerified(jsonText, expectedSha, opts) {
  const got = await sha256Hex(jsonText);
  if (expectedSha && got !== expectedSha.trim()) {
    throw new Error(`Dataset hash mismatch: expected ${expectedSha.trim()}, got ${got}`);
  }
  return createCarePath(JSON.parse(jsonText), { ...opts, sha256: got });
}

export function createCarePath(data, { country = SIERRA_LEONE, emergencyNumber = country.emergencyNumber, sha256 = null } = {}) {
  const TYPE_INFO = country.types, DISTRICT_ALIASES = country.districtAliases || {}, TOWNS = country.towns || {}, SOURCE_LINE = country.sourceLine;
  const facilities = (data.facilities || data).map(f => ({ ...f, _n: norm(`${f.name} ${f.community}`) }));
  const districts = [...new Set(facilities.map(f => f.district))].sort();

  const centroids = {};
  const located = facilities.filter(f => f.located !== false && Number.isFinite(f.lat));
  for (const d of districts) {
    const fs = located.filter(f => f.district === d);
    if (!fs.length) continue;
    centroids[d] = { lat: fs.reduce((s, f) => s + f.lat, 0) / fs.length, lon: fs.reduce((s, f) => s + f.lon, 0) / fs.length };
  }

  function filterFacilities({ types, functionalOnly = true, district, ownership } = {}) {
    const T = types && types.map(t => t.toUpperCase());
    return facilities.filter(f =>
      (!functionalOnly || f.functional) &&
      (!T || T.includes(f.type)) &&
      (!district || f.district === district) &&
      (!ownership || f.ownership.toLowerCase() === ownership.toLowerCase()));
  }

  function nearest(point, { limit = 3, minRank, ...filters } = {}) {
    if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)) throw new Error('nearest() needs {lat, lon}');
    return filterFacilities(filters)
      .filter(f => f.located !== false && Number.isFinite(f.lat))
      .filter(f => !minRank || (TYPE_INFO[f.type]?.rank ?? 0) >= minRank)
      .map(f => ({ facility: strip(f), distanceKm: round1(haversineKm(point, f)) }))
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, limit);
  }

  function matchDistrict(text) {
    const t = norm(text);
    if (!t) return null;
    const keys = Object.keys(DISTRICT_ALIASES).sort((a, b) => b.length - a.length);
    for (const k of keys) if (new RegExp(`(^| )${k}( |$)`).test(t)) return DISTRICT_ALIASES[k];
    return districts.find(d => norm(d) === t) || null;
  }

  function search(query, { limit = 5, ...filters } = {}) {
    const q = norm(query).split(' ').filter(w => w.length > 1);
    if (!q.length) return [];
    return filterFacilities({ functionalOnly: false, ...filters })
      .map(f => {
        const words = f._n.split(' ');
        const hits = q.filter(w => words.some(x => x.startsWith(w))).length;
        return { f, score: hits / q.length + (f._n.startsWith(q.join(' ')) ? 0.5 : 0) };
      })
      .filter(x => x.score >= 0.5)
      .sort((a, b) => b.score - a.score || a.f.name.localeCompare(b.f.name))
      .slice(0, limit)
      .map(x => strip(x.f));
  }

  // Turn free text ("I'm in Kasse", "Freetown") into a point, with how we got it.
  function locate(text) {
    const d = matchDistrict(text);
    const t = norm(text);
    const community = located.find(f => {
      const c = norm(f.community);
      return c.length >= 3 && !COMMON_WORDS.has(c) && new RegExp(`(^| )${c}( |$)`).test(t);
    });
    // A village that shares a main town's name (e.g. a "Kambia" outside Kambia town) loses to the town.
    const town = Object.keys(TOWNS).sort((a, b) => b.length - a.length).find(k => new RegExp(`(^| )${k}( |$)`).test(t));
    if (community && !(town && norm(community.community) === town)) return { lat: community.lat, lon: community.lon, how: 'community', place: community.community, district: community.district };
    if (town) return { lat: TOWNS[town].lat, lon: TOWNS[town].lon, how: 'town', place: town.replace(/\b\w/g, c => c.toUpperCase()), district: TOWNS[town].district };
    if (d && centroids[d]) return { ...centroids[d], how: 'district', place: d, district: d };
    return null;
  }

  function describe(f, distanceKm) {
    const info = TYPE_INFO[f.type];
    const dist = distanceKm == null ? '' : ` about ${distanceKm} km away (straight line)`;
    const status = (f.functional ? '' : ' NOTE: listed as non-functional.') +
      (f.located === false ? ' Its GPS location is not in the dataset.' : '');
    return `${f.name} — ${info ? info.label : f.type}, ${f.ownership}, ${f.community}, ${f.district}${dist}.${status}`;
  }

  function emergencyAnswer(point) {
    const lines = [`This sounds like an emergency. Call ${emergencyNumber} now for an ambulance.`];
    if (point) {
      const [h] = nearest(point, { limit: 1, types: ['HOSPITAL'] });
      if (h) lines.push(`Nearest hospital in the list: ${describe(h.facility, h.distanceKm)}`);
    }
    return { emergency: true, text: lines.join(' '), source: SOURCE_LINE };
  }

  function sourceInfo() {
    return { dataset: data.dataset, publisher: data.publisher, doi: data.doi, license: data.license, count: facilities.length, sha256 };
  }

  return { nearest, search, matchDistrict, locate, describe, emergencyAnswer, filterFacilities: f => filterFacilities(f).map(strip),
    districts, centroids, emergencyNumber, sourceInfo, detectEmergency: text => detectEmergency(text, country), country, source: SOURCE_LINE };
}

// Community names that are also everyday words must not be treated as places.
const COMMON_WORDS = new Set(['town', 'road', 'street', 'city', 'area', 'east', 'west', 'north', 'south', 'central',
  'hospital', 'clinic', 'health', 'centre', 'center', 'post', 'market', 'station', 'junction', 'village', 'near', 'here']);

const round1 = n => Math.round(n * 10) / 10;
const strip = ({ _n, ...f }) => f;
