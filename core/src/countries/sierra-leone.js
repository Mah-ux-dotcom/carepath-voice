// Country profile: Sierra Leone. Everything country-specific lives here, so another
// country needs only a new profile like this one and its own open facility list.
// See ../../COUNTRIES.md.

export const SIERRA_LEONE = {
  code: 'SL',
  name: 'Sierra Leone',
  emergencyNumber: '112',
  // Map boundary with a small margin, used to reject points outside the country.
  bbox: { minLat: 6.8, maxLat: 10.1, minLon: -13.4, maxLon: -10.2 },
  sourceLine:
    'Source: Sierra Leone National Health Facilities Dataset v01, MoHS & GRID3 (CC BY 4.0), doi.org/10.7916/ag19-s334. Call ahead: status can change.',
  dataset: {
    name: 'Sierra Leone National Health Facilities Dataset, Version 01',
    publisher: 'Sierra Leone Ministry of Health and Sanitation (MoHS) and GRID3 (CIESIN, Columbia University)',
    doi: 'https://doi.org/10.7916/ag19-s334',
    license: 'CC BY 4.0',
  },
  // Facility types in this country's list, from referral level down.
  types: {
    HOSPITAL: { rank: 4, label: 'Hospital', about: 'referral level; the place for emergencies, surgery and serious illness' },
    CHC: { rank: 3, label: 'Community Health Centre (CHC)', about: 'chiefdom-level centre; usually the largest facility below a hospital' },
    CHP: { rank: 2, label: 'Community Health Post (CHP)', about: 'small post for common illness and referrals' },
    MCHP: { rank: 1, label: 'Maternal & Child Health Post (MCHP)', about: 'first stop for antenatal care, immunisation and children under five' },
    CLINIC: { rank: 2, label: 'Clinic', about: 'often private, faith-based or NGO-run' },
  },
  // Town names people say -> district in the dataset.
  districtAliases: {
    freetown: 'Western Area Urban', 'western urban': 'Western Area Urban', 'western area urban': 'Western Area Urban',
    waterloo: 'Western Area Rural', 'western rural': 'Western Area Rural', 'western area rural': 'Western Area Rural',
    makeni: 'Bombali', bombali: 'Bombali', koidu: 'Kono', kono: 'Kono', kabala: 'Koinadugu', koinadugu: 'Koinadugu',
    magburaka: 'Tonkolili', tonkolili: 'Tonkolili', kamakwie: 'Karene', karene: 'Karene', falaba: 'Falaba',
    bo: 'Bo', kenema: 'Kenema', kailahun: 'Kailahun', pujehun: 'Pujehun', bonthe: 'Bonthe', moyamba: 'Moyamba',
    kambia: 'Kambia', 'port loko': 'Port Loko', portloko: 'Port Loko',
  },
  // Approximate centre points of main towns (district headquarters and large towns).
  towns: {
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
  },

  // Danger signs in the local language (Krio), as people say them and as speech-to-text
  // may spell them. The English danger signs are shared by every country (core.js).
  localDanger: [
    /(?<!\p{L})(fɔdɔm|fodom|fodɔm|fɔdom)(?!\p{L})/u,
    /(?<!\p{L})(fit|shek|shake)s? (de|dey|they|di) (ketch|catch|hol|hold)/u,
    /(?<!\p{L})(blɔd|blod|blood) (de|dey|they) (kam|cam|come|rɔn|run)/u,
    /(?<!\p{L})(nɔ|no) (de|dey|they) (brɛt|bret|breath|breathe|wek|wake)/u,
    /(?<!\p{L})(snek|snake) (bit|bite|beat)/u,
  ],
};
