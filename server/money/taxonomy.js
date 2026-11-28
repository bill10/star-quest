// Plaid's personal-finance-category taxonomy plus a small synonym table: a port of Finnamon's finnamon/taxonomy.py
// (v0.58.0.0, 490b240). Deterministic name resolution: exact code -> EXACT phrase -> a category's own label -> synonym ->
// a group name (refused, its members the candidates) -> token match on Plaid's names -> (ambiguous or none) candidates.
// No model here, on purpose: a wrong category silently miscounts for months. The tables are Finnamon's, generated from
// its module, so they match it entry for entry and in the same order.
import { closeMatches } from './difflib.js';

// https://plaid.com/docs/api/products/transactions/#personal-finance-category-taxonomy
export const DETAILED = {
 "INCOME": [
  "DIVIDENDS",
  "INTEREST_EARNED",
  "RETIREMENT_PENSION",
  "TAX_REFUND",
  "UNEMPLOYMENT",
  "WAGES",
  "OTHER_INCOME"
 ],
 "TRANSFER_IN": [
  "CASH_ADVANCES_AND_LOANS",
  "DEPOSIT",
  "INVESTMENT_AND_RETIREMENT_FUNDS",
  "SAVINGS",
  "ACCOUNT_TRANSFER",
  "OTHER_TRANSFER_IN"
 ],
 "TRANSFER_OUT": [
  "INVESTMENT_AND_RETIREMENT_FUNDS",
  "SAVINGS",
  "WITHDRAWAL",
  "ACCOUNT_TRANSFER",
  "OTHER_TRANSFER_OUT"
 ],
 "LOAN_PAYMENTS": [
  "CAR_PAYMENT",
  "CREDIT_CARD_PAYMENT",
  "PERSONAL_LOAN_PAYMENT",
  "MORTGAGE_PAYMENT",
  "STUDENT_LOAN_PAYMENT",
  "OTHER_PAYMENT"
 ],
 "BANK_FEES": [
  "ATM_FEES",
  "FOREIGN_TRANSACTION_FEES",
  "INSUFFICIENT_FUNDS",
  "INTEREST_CHARGE",
  "OVERDRAFT_FEES",
  "OTHER_BANK_FEES"
 ],
 "ENTERTAINMENT": [
  "CASINOS_AND_GAMBLING",
  "MUSIC_AND_AUDIO",
  "SPORTING_EVENTS_AMUSEMENT_PARKS_AND_MUSEUMS",
  "TV_AND_MOVIES",
  "VIDEO_GAMES",
  "OTHER_ENTERTAINMENT"
 ],
 "FOOD_AND_DRINK": [
  "BEER_WINE_AND_LIQUOR",
  "COFFEE",
  "FAST_FOOD",
  "GROCERIES",
  "RESTAURANT",
  "VENDING_MACHINES",
  "OTHER_FOOD_AND_DRINK"
 ],
 "GENERAL_MERCHANDISE": [
  "BOOKSTORES_AND_NEWSSTANDS",
  "CLOTHING_AND_ACCESSORIES",
  "CONVENIENCE_STORES",
  "DEPARTMENT_STORES",
  "DISCOUNT_STORES",
  "ELECTRONICS",
  "GIFTS_AND_NOVELTIES",
  "OFFICE_SUPPLIES",
  "ONLINE_MARKETPLACES",
  "PET_SUPPLIES",
  "SPORTING_GOODS",
  "SUPERSTORES",
  "TOBACCO_AND_VAPE",
  "OTHER_GENERAL_MERCHANDISE"
 ],
 "HOME_IMPROVEMENT": [
  "FURNITURE",
  "HARDWARE",
  "REPAIR_AND_MAINTENANCE",
  "SECURITY",
  "OTHER_HOME_IMPROVEMENT"
 ],
 "MEDICAL": [
  "DENTAL_CARE",
  "EYE_CARE",
  "NURSING_CARE",
  "PHARMACIES_AND_SUPPLEMENTS",
  "PRIMARY_CARE",
  "VETERINARY_SERVICES",
  "OTHER_MEDICAL"
 ],
 "PERSONAL_CARE": [
  "GYMS_AND_FITNESS_CENTERS",
  "HAIR_AND_BEAUTY",
  "LAUNDRY_AND_DRY_CLEANING",
  "OTHER_PERSONAL_CARE"
 ],
 "GENERAL_SERVICES": [
  "ACCOUNTING_AND_FINANCIAL_PLANNING",
  "AUTOMOTIVE",
  "CHILDCARE",
  "CONSULTING_AND_LEGAL",
  "EDUCATION",
  "INSURANCE",
  "POSTAGE_AND_SHIPPING",
  "STORAGE",
  "OTHER_GENERAL_SERVICES"
 ],
 "GOVERNMENT_AND_NON_PROFIT": [
  "DONATIONS",
  "GOVERNMENT_DEPARTMENTS_AND_AGENCIES",
  "TAX_PAYMENT",
  "OTHER_GOVERNMENT_AND_NON_PROFIT"
 ],
 "TRANSPORTATION": [
  "BIKES_AND_SCOOTERS",
  "GAS",
  "PARKING",
  "PUBLIC_TRANSIT",
  "TAXIS_AND_RIDE_SHARES",
  "TOLLS",
  "OTHER_TRANSPORTATION"
 ],
 "TRAVEL": [
  "FLIGHTS",
  "LODGING",
  "RENTAL_CARS",
  "OTHER_TRAVEL"
 ],
 "RENT_AND_UTILITIES": [
  "GAS_AND_ELECTRICITY",
  "INTERNET_AND_CABLE",
  "RENT",
  "SEWAGE_AND_WASTE_MANAGEMENT",
  "TELEPHONE",
  "WATER",
  "OTHER_UTILITIES"
 ]
};

export const CODES = {}; // detailed code -> primary
for (const [p, ds] of Object.entries(DETAILED)) for (const d of ds) CODES[`${p}_${d}`] = p;

export const SYNONYMS = {
 "groceries": "FOOD_AND_DRINK_GROCERIES",
 "grocery": "FOOD_AND_DRINK_GROCERIES",
 "food": "FOOD_AND_DRINK",
 "dining": "FOOD_AND_DRINK_RESTAURANT",
 "restaurants": "FOOD_AND_DRINK_RESTAURANT",
 "restaurant": "FOOD_AND_DRINK_RESTAURANT",
 "eating out": "FOOD_AND_DRINK_RESTAURANT",
 "takeout": "FOOD_AND_DRINK_FAST_FOOD",
 "fast food": "FOOD_AND_DRINK_FAST_FOOD",
 "coffee": "FOOD_AND_DRINK_COFFEE",
 "alcohol": "FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR",
 "drinks": "FOOD_AND_DRINK_BEER_WINE_AND_LIQUOR",
 "gas": "TRANSPORTATION_GAS",
 "fuel": "TRANSPORTATION_GAS",
 "car": "TRANSPORTATION",
 "auto": "TRANSPORTATION",
 "transport": "TRANSPORTATION",
 "transportation": "TRANSPORTATION",
 "parking": "TRANSPORTATION_PARKING",
 "rideshare": "TRANSPORTATION_TAXIS_AND_RIDE_SHARES",
 "uber": "TRANSPORTATION_TAXIS_AND_RIDE_SHARES",
 "transit": "TRANSPORTATION_PUBLIC_TRANSIT",
 "rent": "RENT_AND_UTILITIES_RENT",
 "internet": "RENT_AND_UTILITIES_INTERNET_AND_CABLE",
 "phone": "RENT_AND_UTILITIES_TELEPHONE",
 "electric": "RENT_AND_UTILITIES_GAS_AND_ELECTRICITY",
 "power": "RENT_AND_UTILITIES_GAS_AND_ELECTRICITY",
 "shopping": "GENERAL_MERCHANDISE",
 "amazon": "GENERAL_MERCHANDISE_ONLINE_MARKETPLACES",
 "clothes": "GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES",
 "clothing": "GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES",
 "electronics": "GENERAL_MERCHANDISE_ELECTRONICS",
 "pets": "GENERAL_MERCHANDISE_PET_SUPPLIES",
 "pet": "GENERAL_MERCHANDISE_PET_SUPPLIES",
 "vet": "MEDICAL_VETERINARY_SERVICES",
 "streaming": "ENTERTAINMENT_TV_AND_MOVIES",
 "entertainment": "ENTERTAINMENT",
 "games": "ENTERTAINMENT_VIDEO_GAMES",
 "music": "ENTERTAINMENT_MUSIC_AND_AUDIO",
 "movies": "ENTERTAINMENT_TV_AND_MOVIES",
 "medical": "MEDICAL",
 "health": "MEDICAL",
 "doctor": "MEDICAL_PRIMARY_CARE",
 "pharmacy": "MEDICAL_PHARMACIES_AND_SUPPLEMENTS",
 "dentist": "MEDICAL_DENTAL_CARE",
 "gym": "PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS",
 "fitness": "PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS",
 "haircut": "PERSONAL_CARE_HAIR_AND_BEAUTY",
 "personal care": "PERSONAL_CARE",
 "beauty": "PERSONAL_CARE_HAIR_AND_BEAUTY",
 "travel": "TRAVEL",
 "flights": "TRAVEL_FLIGHTS",
 "hotels": "TRAVEL_LODGING",
 "lodging": "TRAVEL_LODGING",
 "insurance": "GENERAL_SERVICES_INSURANCE",
 "childcare": "GENERAL_SERVICES_CHILDCARE",
 "daycare": "GENERAL_SERVICES_CHILDCARE",
 "education": "GENERAL_SERVICES_EDUCATION",
 "tuition": "GENERAL_SERVICES_EDUCATION",
 "home": "HOME_IMPROVEMENT",
 "furniture": "HOME_IMPROVEMENT_FURNITURE",
 "hardware": "HOME_IMPROVEMENT_HARDWARE",
 "repairs": "HOME_IMPROVEMENT_REPAIR_AND_MAINTENANCE",
 "donations": "GOVERNMENT_AND_NON_PROFIT_DONATIONS",
 "charity": "GOVERNMENT_AND_NON_PROFIT_DONATIONS",
 "taxes": "GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT",
 "fees": "BANK_FEES",
 "bank fees": "BANK_FEES"
};

// Whole-phrase only, never a word inside a longer one: an override to either takes the payee out of spending in both
// directions (tx_now's flow, migration 008), so "transfer fee" or "mortgage interest" must not land here by accident.
export const EXACT = {
 "transfer": "TRANSFER_OUT_ACCOUNT_TRANSFER",
 "internal transfer": "TRANSFER_OUT_ACCOUNT_TRANSFER",
 "own transfer": "TRANSFER_OUT_ACCOUNT_TRANSFER",
 "mortgage": "LOAN_PAYMENTS_MORTGAGE_PAYMENT"
};

// A name that is several categories, never one: "utilities" is not rent (a renter would be over budget on the 1st).
export const GROUPS = {
 "utilities": [
  "RENT_AND_UTILITIES_GAS_AND_ELECTRICITY",
  "RENT_AND_UTILITIES_INTERNET_AND_CABLE",
  "RENT_AND_UTILITIES_SEWAGE_AND_WASTE_MANAGEMENT",
  "RENT_AND_UTILITIES_TELEPHONE",
  "RENT_AND_UTILITIES_WATER",
  "RENT_AND_UTILITIES_OTHER_UTILITIES"
 ]
};

const has = (o, k) => Object.hasOwn(o, k);
const ALL = () => [...Object.keys(DETAILED), ...Object.keys(CODES)];

export function primaryOf(code) {
  if (has(DETAILED, code)) return code;
  return has(CODES, code) ? CODES[code] : null;
}

// FOOD_AND_DRINK_FAST_FOOD -> "Fast food", FOOD_AND_DRINK -> "Food and drink": for people, not for matching
export function label(code) {
  const p = has(CODES, code) ? CODES[code] : null;
  const s = (p ? code.slice(p.length + 1) : code).replace(/_/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// What a category covers, as a person reads it: "Food and drink › Restaurant", or a primary with its parts
export function describe(code) {
  const p = has(CODES, code) ? CODES[code] : null;
  if (p) return `${label(p)} › ${label(code)}`;
  return `${label(code)} (all of it: ${(DETAILED[code] ?? []).map(d => label(`${code}_${d}`).toLowerCase()).join(', ')})`;
}

// True when `text` named `code` only through a synonym or a word match ("dining" -> Restaurant), not as its code or label
export function guessed(text, code) {
  const t = String(text).trim().toLowerCase().replace(/-/g, ' ').replace(/_/g, ' ');
  return ![code.toLowerCase().replace(/_/g, ' '), label(code).toLowerCase()].includes(t);
}

// Every category, groups first with their parts indented: Finnamon's `category list`
export function listing() {
  return Object.entries(DETAILED).flatMap(([p, ds]) => [p, ...ds.map(d => `  ${p}_${d}`)]).join('\n');
}

const words = text => text.toLowerCase().replace(/[-_]/g, ' ').split(/\s+/).filter(Boolean);
const uniq = xs => [...new Set(xs)];

// Categories a name that matched none might mean: each word's synonym, then close spellings
export function suggestions(text, limit = 4) {
  const hits = words(text).filter(w => has(SYNONYMS, w)).map(w => SYNONYMS[w]);
  const names = { ...SYNONYMS };
  for (const c of ALL()) names[label(c).toLowerCase()] = c;
  hits.push(...closeMatches(text.toLowerCase().trim(), Object.keys(names), limit, 0.7).map(m => names[m]));
  return uniq(hits).slice(0, limit);
}

// [code, candidates]: code is set when exactly one matches; candidates lists options otherwise
export function resolve(text) {
  const t = String(text ?? '').trim();
  const low = t.toLowerCase();
  const up = t.toUpperCase().replace(/ /g, '_').replace(/-/g, '_');
  if (has(DETAILED, up) || has(CODES, up)) return [up, []];
  if (has(EXACT, low)) return [EXACT[low], []];
  const byLabel = ALL().filter(c => label(c).toLowerCase() === low);
  if (byLabel.length === 1) return [byLabel[0], []];
  if (has(SYNONYMS, low)) return [SYNONYMS[low], []];
  if (has(GROUPS, low)) return [null, GROUPS[low]];
  const syn = new Set(words(t).filter(w => has(SYNONYMS, w)).map(w => SYNONYMS[w]));
  if (syn.size === 1) return [[...syn][0], []];
  const tokens = t.toUpperCase().replace(/[-_]/g, ' ').split(/\s+/).filter(w => w.length > 2);
  const hits = tokens.length ? ALL().filter(c => tokens.every(w => c.includes(w))) : [];
  if (hits.length === 1) return [hits[0], []];
  return [null, hits.length ? hits : [...syn].sort()];
}
