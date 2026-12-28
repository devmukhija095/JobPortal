import type { CandidateProfile } from '../types.js';

/**
 * Decides whether a person can take a job at a given place.
 *
 * The listed location decides. Free text only counts when it says plainly who may apply
 * ("must be based in the US", "open to candidates in India"). Loose words such as
 * "a global company" say nothing about the person and are ignored.
 */

export type PlaceStatus = 'ok' | 'reject' | 'not_sure';

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const EXTRA_COUNTRY_NAMES: Record<string, string[]> = {
  US: ['usa', 'u.s.', 'u.s.a.', 'united states of america', 'america'],
  GB: ['uk', 'u.k.', 'great britain', 'britain', 'england', 'scotland', 'wales', 'northern ireland'],
  AE: ['uae', 'u.a.e.', 'emirates'],
  IN: ['bharat'],
  CZ: ['czech republic'],
  TR: ['turkey'],
  KR: ['korea'],
  HK: ['hong kong'],
  MO: ['macau'],
  NL: ['holland'],
  MM: ['myanmar', 'burma'],
  CI: ['ivory coast'],
  PS: ['palestine'],
  BA: ['bosnia'],
};

const PLACES: Record<string, string> = {
  IN: `pune|bengaluru|bangalore|mumbai|navi mumbai|thane|hyderabad|secunderabad|delhi|new delhi|ncr|noida|greater noida|gurugram|gurgaon|faridabad|ghaziabad|chennai|kolkata|jaipur|jodhpur|udaipur|ahmedabad|gandhinagar|indore|surat|rajkot|kochi|cochin|chandigarh|mohali|panchkula|trivandrum|thiruvananthapuram|kozhikode|calicut|coimbatore|madurai|nagpur|nashik|nasik|aurangabad|kolhapur|solapur|lucknow|kanpur|varanasi|agra|prayagraj|meerut|bhopal|gwalior|jabalpur|vadodara|baroda|visakhapatnam|vizag|vijayawada|guntur|tirupati|warangal|bhubaneswar|cuttack|mysuru|mysore|mangaluru|mangalore|hubli|belgaum|belagavi|goa|panaji|patna|ranchi|jamshedpur|raipur|dehradun|haridwar|ludhiana|amritsar|jalandhar|guwahati|puducherry|pondicherry|salem|tiruchirappalli|trichy|hosur|maharashtra|karnataka|telangana|andhra pradesh|tamil nadu|gujarat|rajasthan|haryana|punjab|kerala|uttar pradesh|madhya pradesh|west bengal|odisha|bihar|jharkhand|chhattisgarh|uttarakhand|himachal pradesh|assam`,
  US: `new york|nyc|brooklyn|san francisco|sf bay|bay area|silicon valley|palo alto|mountain view|menlo park|sunnyvale|santa clara|san jose|san mateo|oakland|cupertino|redwood city|los angeles|santa monica|san diego|irvine|sacramento|seattle|bellevue|redmond|portland|austin|dallas|houston|san antonio|boston|cambridge, ma|chicago|denver|boulder|atlanta|miami|tampa|orlando|philadelphia|pittsburgh|detroit|minneapolis|nashville|charlotte|raleigh|durham|phoenix|scottsdale|salt lake city|las vegas|washington|arlington|baltimore|columbus|cleveland|cincinnati|indianapolis|kansas city|st. louis|milwaukee|new orleans|alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|wisconsin|wyoming`,
  GB: `london|manchester|birmingham|edinburgh|glasgow|bristol|leeds|liverpool|cambridge|oxford|belfast|cardiff|newcastle|sheffield|nottingham|reading, uk`,
  CA: `toronto|vancouver|montreal|ottawa|calgary|edmonton|waterloo|quebec|ontario|british columbia|alberta|winnipeg|halifax`,
  AU: `sydney|melbourne|brisbane|perth|adelaide|canberra|new south wales|queensland`,
  NZ: `auckland|wellington|christchurch`,
  DE: `berlin|munich|münchen|hamburg|frankfurt|cologne|köln|stuttgart|düsseldorf|dusseldorf|leipzig|dresden|nuremberg|hannover|karlsruhe|bonn|deutschland`,
  FR: `paris|lyon|marseille|toulouse|nantes|bordeaux|lille|grenoble`,
  NL: `amsterdam|rotterdam|utrecht|eindhoven|the hague|den haag|delft`,
  BE: `brussels|antwerp|ghent`,
  ES: `madrid|barcelona|valencia|seville|malaga|málaga|bilbao`,
  PT: `lisbon|lisboa|porto|braga`,
  IT: `milan|milano|rome|roma|turin|bologna|florence`,
  CH: `zurich|zürich|geneva|basel|lausanne|bern|zug`,
  AT: `vienna|wien|graz|salzburg|linz`,
  IE: `dublin|cork|galway|limerick`,
  SE: `stockholm|gothenburg|malmö|malmo`,
  NO: `oslo|bergen|trondheim`,
  DK: `copenhagen|aarhus`,
  FI: `helsinki|espoo|tampere`,
  PL: `warsaw|krakow|kraków|cracow|wroclaw|wrocław|gdansk|gdańsk|poznan|poznań|lodz|katowice`,
  CZ: `prague|brno|ostrava`,
  HU: `budapest`,
  RO: `bucharest|cluj|cluj-napoca|iasi|timisoara|brasov`,
  BG: `sofia|plovdiv|varna`,
  GR: `athens|thessaloniki`,
  RS: `belgrade|novi sad`,
  HR: `zagreb|split`,
  UA: `kyiv|kiev|lviv|kharkiv|odesa`,
  RU: `moscow|saint petersburg|st petersburg`,
  EE: `tallinn|tartu`,
  LV: `riga`,
  LT: `vilnius|kaunas`,
  TR: `istanbul|ankara|izmir`,
  IL: `tel aviv|tel-aviv|jerusalem|haifa|herzliya`,
  AE: `dubai|abu dhabi|sharjah`,
  SA: `riyadh|jeddah|dammam`,
  QA: `doha`,
  EG: `cairo|alexandria`,
  NG: `lagos|abuja`,
  KE: `nairobi`,
  ZA: `johannesburg|cape town|durban|pretoria`,
  JP: `tokyo|osaka|kyoto|yokohama`,
  KR: `seoul|busan`,
  CN: `beijing|shanghai|shenzhen|guangzhou|hangzhou|chengdu`,
  TW: `taipei|hsinchu|taichung|kaohsiung`,
  TH: `bangkok|chiang mai`,
  VN: `ho chi minh|hanoi|saigon|da nang`,
  ID: `jakarta|bali|bandung`,
  MY: `kuala lumpur|penang|johor`,
  PH: `manila|cebu|makati|taguig|quezon city`,
  PK: `karachi|lahore|islamabad|rawalpindi`,
  BD: `dhaka|chittagong`,
  LK: `colombo`,
  NP: `kathmandu`,
  MX: `mexico city|guadalajara|monterrey|cdmx`,
  BR: `sao paulo|são paulo|rio de janeiro|belo horizonte|curitiba|florianopolis`,
  AR: `buenos aires|cordoba`,
  CO: `bogota|bogotá|medellin|medellín`,
  CL: `santiago`,
  PE: `lima`,
  UY: `montevideo`,
  CR: `san josé`,
};

/** Country code -> pattern for its name, other names, states and cities. */
const COUNTRY_PATTERNS: Array<{ code: string; name: string; re: RegExp }> = (() => {
  const display = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
  const out: Array<{ code: string; name: string; re: RegExp }> = [];
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  // Groups and placeholders in the list that are not countries.
  const notCountries = new Set(['EU', 'EZ', 'UN', 'ZZ', 'XA', 'XB', 'QO', 'AC', 'CP', 'DG', 'EA', 'IC', 'TA', 'UK']);
  const seen = new Set<string>();
  for (const a of letters) {
    for (const b of letters) {
      const code = a + b;
      if (notCountries.has(code)) continue;
      // Old codes (DD for East Germany) carry today's name and must not hide the real country.
      if (new Intl.Locale(`und-${code}`).region !== code) continue;
      const name = display.of(code);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const words = [
        name.toLowerCase(),
        ...(EXTRA_COUNTRY_NAMES[code] ?? []),
        ...(PLACES[code]?.split('|') ?? []),
      ];
      out.push({
        code,
        name,
        re: new RegExp(`(?<![\\p{L}\\d])(?:${words.map(escapeRegExp).join('|')})(?![\\p{L}\\d])`, 'iu'),
      });
    }
  }
  return out;
})();

/** Short codes only count in capitals, so "us" (we) and "in" are never read as countries. */
const CAPITAL_CODES: Array<[string, RegExp]> = [
  ['US', /(?<![\p{L}\d.])(?:US|USA|NYC|SF)(?![\p{L}\d])/u],
  [
    'US',
    /,\s*(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)(?![\p{L}\d])/u,
  ],
  ['GB', /(?<![\p{L}\d])(?:UK|GB)(?![\p{L}\d])/u],
  ['IN', /(?:,\s*|\()IN(?![\p{L}\d])/u],
];

const EUROPE = 'AT BE BG CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LT LU LV MT NL NO PL PT RO RS SE SI SK UA'.split(' ');
const MIDDLE_EAST_AFRICA = 'AE SA QA KW BH OM IL JO LB EG MA TN NG KE GH ZA'.split(' ');
const ASIA_PACIFIC = 'IN SG MY ID TH VN PH JP KR CN HK TW BD LK NP PK AU NZ'.split(' ');
const LATIN_AMERICA = 'MX BR AR CO CL PE UY CR EC PY BO GT PA DO'.split(' ');

const REGIONS: Array<{ name: string; re: RegExp; members: string[] }> = [
  { name: 'EMEA', re: /\bemea\b/i, members: [...EUROPE, ...MIDDLE_EAST_AFRICA] },
  { name: 'Europe', re: /\b(?:europe(?:an(?: union)?)?|eea|dach|nordics?|benelux)\b/i, members: EUROPE },
  { name: 'Europe', re: /(?<![\p{L}\d])EU(?![\p{L}\d])/u, members: EUROPE },
  { name: 'North America', re: /\bnorth(?:ern)? america\b/i, members: ['US', 'CA'] },
  { name: 'Latin America', re: /\b(?:latam|latin america|south america)\b/i, members: LATIN_AMERICA },
  { name: 'the Americas', re: /\bamericas\b/i, members: ['US', 'CA', ...LATIN_AMERICA] },
  { name: 'Asia Pacific', re: /\b(?:apac|asia(?:[- ]pacific)?|south asia)\b/i, members: ASIA_PACIFIC },
  { name: 'the Middle East', re: /\b(?:middle east|mena|gcc)\b/i, members: MIDDLE_EAST_AFRICA },
  { name: 'Africa', re: /\bafrica\b/i, members: MIDDLE_EAST_AFRICA },
];

const WORLDWIDE_RE =
  /\b(?:world[- ]?wide|anywhere|global(?:ly)?|all countries|any country|international remote|wfa)\b/i;
const REMOTE_RE = /\b(?:remote|wfh|work from home|home ?office|distributed|telecommute|telework)\b/i;

/** Text that plainly opens the job to the whole world. "A global company" is not one of these. */
const OPEN_TO_ALL_RE =
  /\b(?:work(?:ing)? from anywhere|(?:hire|hiring|hires|candidates?|applicants?|applications?|located|based|live|remote(?:ly)?)\s+(?:from\s+)?(?:anywhere|worldwide|globally|(?:in|from) any country|all over the world)|anywhere in the world|fully remote,? worldwide|no location restrictions?|location[- ]agnostic)\b/i;

function countriesIn(text: string): Set<string> {
  const found = new Set<string>();
  if (!text) return found;
  for (const c of COUNTRY_PATTERNS) if (c.re.test(text)) found.add(c.code);
  for (const [code, re] of CAPITAL_CODES) if (re.test(text)) found.add(code);
  // Names shared by two places: the more specific neighbour wins.
  if (found.has('US') && found.has('GE')) found.delete('GE');
  if (found.has('US') && found.has('JE')) found.delete('JE');
  if (found.has('MX') && /\bnew mexico\b/i.test(text)) found.delete('MX');
  if (found.has('US') && found.has('GB') && /\bcambridge,\s*ma\b/i.test(text)) found.delete('GB');
  return found;
}

function regionsIn(text: string): Array<{ name: string; members: string[] }> {
  return REGIONS.filter((r) => r.re.test(text));
}

const countryName = (code: string) => COUNTRY_PATTERNS.find((c) => c.code === code)?.name ?? code;

/** Countries the person lives in or asked for. The first one is home. */
export function personCountries(
  profile: Pick<CandidateProfile, 'country' | 'location' | 'preferredLocations'>,
): string[] {
  const rawCountry = (profile.country ?? '').trim();
  const out = new Set<string>();
  if (/^[a-z]{2}$/i.test(rawCountry)) {
    const code = rawCountry.toUpperCase() === 'UK' ? 'GB' : rawCountry.toUpperCase();
    if (COUNTRY_PATTERNS.some((c) => c.code === code)) out.add(code);
  }
  for (const text of [rawCountry, profile.location ?? '', ...(profile.preferredLocations ?? [])]) {
    for (const code of countriesIn(text)) out.add(code);
  }
  return [...out];
}

/** Country names straight after a phrase that limits who may apply. */
function countriesTextRestrictsTo(text: string): { countries: Set<string>; regions: ReturnType<typeof regionsIn> } {
  const parts: string[] = [];
  const before =
    /\b(?:must|should|need(?:s)? to|required to|have to|only (?:hire|hiring|consider(?:ing)?|accept(?:ing)?)(?: candidates| applicants)?)\s+(?:currently\s+)?(?:be\s+)?(?:(?:located|based|living|live|residing|reside|resident|residents|physically present|authori[sz]ed to work|eligible to work|legally authori[sz]ed to work)\s+)?(?:with)?in\s+([^.;\n]{2,70})/gi;
  for (const m of text.matchAll(before)) parts.push(m[1] ?? '');
  const authorised =
    /\b(?:authori[sz](?:ed|ation)|eligible|right|permit) to (?:legally )?work in\s+([^.;\n]{2,60})/gi;
  for (const m of text.matchAll(authorised)) parts.push(m[1] ?? '');
  const after =
    /([^.;,\n(]{2,40}?)[- ](?:only|based only|residents? only|citizens? only|citizens?(?:hip)? (?:is )?required|based candidates only)\b/gi;
  for (const m of text.matchAll(after)) parts.push((m[1] ?? '').split(/\s+/).slice(-4).join(' '));
  const joined = parts.join(' ; ');
  return { countries: countriesIn(joined), regions: regionsIn(joined) };
}

/** Country names straight after a phrase that invites people to apply. */
function countriesTextInvites(text: string): Set<string> {
  const parts: string[] = [];
  const re =
    /\b(?:open to|accepting|welcome|hiring|hire|considering|candidates?|applicants?|applications?|residents?)\s+(?:(?:candidates|applicants|applications|people|developers|engineers|residents|anyone|remote|talent)\s+)?(?:(?:based|located|living)\s+)?(?:in|from|across|of)?\s*([^.;\n]{2,40})/gi;
  for (const m of text.matchAll(re)) parts.push(m[1] ?? '');
  return countriesIn(parts.join(' ; '));
}

export function checkPlace(
  profile: Pick<CandidateProfile, 'country' | 'location' | 'preferredLocations'>,
  rawLocation: string,
  description: string,
  title = '',
): { status: PlaceStatus; reason: string } {
  const location = (rawLocation ?? '').replace(/\s+/g, ' ').trim();
  const text = (description ?? '').replace(/[ \t]+/g, ' ').slice(0, 6000);
  const mine = personCountries(profile);
  const isMine = (code: string) => mine.includes(code);
  const home = mine[0];

  if (!home) {
    return location || text
      ? { status: 'not_sure', reason: 'Add your country on Profile so the place can be checked.' }
      : { status: 'not_sure', reason: 'Location is not listed.' };
  }

  let listed = countriesIn(location);
  let listedRegions = regionsIn(location);
  if (listed.size === 0 && listedRegions.length === 0) {
    // "Developer (France)" with the location "Remote".
    const inTitle = [...title.matchAll(/\(([^)]{2,60})\)|\s[-–|,]\s*([^-–|]{2,60})$/g)]
      .map((m) => m[1] ?? m[2] ?? '')
      .join(' ; ');
    listed = countriesIn(inTitle);
    listedRegions = regionsIn(inTitle);
  }
  const restricted = countriesTextRestrictsTo(text);
  const invited = countriesTextInvites(text);
  const invitesMe = [...invited].some(isMine) || OPEN_TO_ALL_RE.test(text);

  // 1. One of my countries is listed.
  if ([...listed].some(isMine)) return { status: 'ok', reason: '' };

  // 2. The text limits the job to other countries.
  const limits = restricted.countries.size > 0 || restricted.regions.length > 0;
  const limitsIncludeMe =
    [...restricted.countries].some(isMine) || restricted.regions.some((r) => r.members.some(isMine));
  if (limits && !limitsIncludeMe && !invitesMe) {
    const where = restricted.regions[0]?.name ?? countryName([...restricted.countries][0]!);
    return { status: 'reject', reason: `Only for people in ${where}.` };
  }

  // 3. Another country is listed. A plain invitation in the text is the only exception.
  if (listed.size > 0) {
    if (invitesMe) return { status: 'ok', reason: '' };
    return { status: 'reject', reason: `Located outside ${countryName(home)} (${location}).` };
  }

  // 4. A region is listed.
  if (listedRegions.length > 0) {
    if (listedRegions.some((r) => r.members.some(isMine)) || invitesMe) return { status: 'ok', reason: '' };
    return { status: 'reject', reason: `Only for ${listedRegions[0]!.name} (${location}).` };
  }

  // 5. No place that we know.
  if (WORLDWIDE_RE.test(location) || invitesMe || limitsIncludeMe) return { status: 'ok', reason: '' };
  if (!location || /^(?:n\/?a|none|tbd|hybrid|on-?\s?site|in[- ]office|full[- ]?time|part[- ]?time|contract|multiple locations?|various)$/i.test(location)) {
    return { status: 'not_sure', reason: 'Location is not listed.' };
  }
  if (REMOTE_RE.test(location)) {
    return {
      status: 'not_sure',
      reason: `Remote job does not say whether people in ${countryName(home)} can apply.`,
    };
  }
  return { status: 'not_sure', reason: `Could not tell which country "${location}" is in.` };
}
