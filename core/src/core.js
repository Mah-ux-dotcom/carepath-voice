// carepath-core: plain-code facility lookup for Sierra Leone.
// Facts (which facility, how far, what type) always come from this code and the
// MoHS + GRID3 dataset, never from a language model. Zero dependencies; runs in
// browsers and Node 18+.

export const SOURCE_LINE =
  'Source: Sierra Leone National Health Facilities Dataset v01, MoHS & GRID3 (CC BY 4.0), doi.org/10.7916/ag19-s334. Call ahead: status can change.';

export const TYPE_INFO = {
  HOSPITAL: { rank: 4, label: 'Hospital', about: 'referral level; the place for emergencies, surgery and serious illness' },
  CHC: { rank: 3, label: 'Community Health Centre (CHC)', about: 'chiefdom-level centre; usually the largest facility below a hospital' },
  CHP: { rank: 2, label: 'Community Health Post (CHP)', about: 'small post for common illness and referrals' },
  MCHP: { rank: 1, label: 'Maternal & Child Health Post (MCHP)', about: 'first stop for antenatal care, immunisation and children under five' },
  CLINIC: { rank: 2, label: 'Clinic', about: 'often private, faith-based or NGO-run' },
};

// Town names people say -> district in the dataset.
export const DISTRICT_ALIASES = {
  freetown: 'Western Area Urban', 'western urban': 'Western Area Urban', 'western area urban': 'Western Area Urban',
  waterloo: 'Western Area Rural', 'western rural': 'Western Area Rural', 'western area rural': 'Western Area Rural',
  makeni: 'Bombali', bombali: 'Bombali', koidu: 'Kono', kono: 'Kono', kabala: 'Koinadugu', koinadugu: 'Koinadugu',
  magburaka: 'Tonkolili', tonkolili: 'Tonkolili', kamakwie: 'Karene', karene: 'Karene', falaba: 'Falaba',
  bo: 'Bo', kenema: 'Kenema', kailahun: 'Kailahun', pujehun: 'Pujehun', bonthe: 'Bonthe', moyamba: 'Moyamba',
  kambia: 'Kambia', 'port loko': 'Port Loko', portloko: 'Port Loko',
};

// Approximate centre points of main towns (district headquarters and large towns).
export const TOWNS = {
  freetown: { lat: 8.484, lon: -13.234, district: 'Western Area Urban' },
  waterloo: { lat: 8.339, lon: -13.071, district: 'Western Area Rural' },
  makeni: { lat: 8.886, lon: -12.044, district: 'Bombali' },
  bo: { lat: 7.964, lon: -11.739, district: 'Bo' },
  kenema: { lat: 7.877, lon: -11.190, district: 'Kenema' },
  koidu: { lat: 8.644, lon: -10.971, district: 'Kono' },
  kabala: { lat: 9.589, lon: -11.552, district: 'Koinadugu' },
  'port loko': { lat: 8.767, lon: -12.787, district: 'Port Loko' },
  lunsar: { lat: 8.684, lon: -12.535, district: 'Port Loko' },
  magburaka: { lat: 8.723, lon: -11.949, district: 'Tonkolili' },
  kailahun: { lat: 8.279, lon: -10.573, district: 'Kailahun' },
  pujehun: { lat: 7.351, lon: -11.721, district: 'Pujehun' },
  bonthe: { lat: 7.526, lon: -12.505, district: 'Bonthe' },
  moyamba: { lat: 8.159, lon: -12.433, district: 'Moyamba' },
  kambia: { lat: 9.126, lon: -12.918, district: 'Kambia' },
  kamakwie: { lat: 9.497, lon: -12.240, district: 'Karene' },
};

// Danger signs: any match means "call the emergency number now" comes first.
// Short, conservative list (WHO/IMCI-style danger signs). English + common Krio.
const DANGER = [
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
  // Krio, as people say it and as speech-to-text may spell it.
  /(?<!\p{L})(fɔdɔm|fodom|fodɔm|fɔdom)(?!\p{L})/u,
  /(?<!\p{L})(fit|shek|shake)s? (de|dey|they|di) (ketch|catch|hol|hold)/u,
  /(?<!\p{L})(blɔd|blod|blood) (de|dey|they) (kam|cam|come|rɔn|run)/u,
  /(?<!\p{L})(nɔ|no) (de|dey|they) (brɛt|bret|breath|breathe|wek|wake)/u,
  /(?<!\p{L})(snek|snake) (bit|bite|beat)/u,
];

const norm = s => (s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

export function haversineKm(a, b) {
  const R = 6371, rad = d => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function detectEmergency(text) {
  const t = norm(text);
  const raw = (text || '').toLowerCase();
  return DANGER.some(re => re.test(t) || re.test(raw));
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

export function createCarePath(data, { emergencyNumber = '112', sha256 = null } = {}) {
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
    districts, centroids, emergencyNumber, sourceInfo, detectEmergency };
}

// Community names that are also everyday words must not be treated as places.
const COMMON_WORDS = new Set(['town', 'road', 'street', 'city', 'area', 'east', 'west', 'north', 'south', 'central',
  'hospital', 'clinic', 'health', 'centre', 'center', 'post', 'market', 'station', 'junction', 'village', 'near', 'here']);

const round1 = n => Math.round(n * 10) / 10;
const strip = ({ _n, ...f }) => f;
