// The garage's rules, as pure functions: what a change may contain, what
// owning a car does to its shortlist flag, and what a garage export looks
// like. The browser store (app/src/lib/garage.js) is the only caller now; the
// rules are the ones the old server enforced, so an export from the server
// version imports here unchanged.
//
// Records are keyed by the game's car ID. A record that has gone back to all
// defaults is deleted, so a garage only ever lists cars you have touched.

export const MAX_NOTES = 2000;
export const MAX_CREDITS = 999_999_999_999;

export const EMPTY_RECORD = Object.freeze({ owned: false, shortlist: false, notes: '', priceOverride: null });

export class GarageError extends Error {}

export const emptyGarage = () => ({ version: 1, wallet: null, cars: {}, updatedAt: null });

/** Whole credits from anything a person might type ("1,250,000", "1.25e6" is not one). */
export function parseCredits(raw, what) {
  if (raw === null || raw === '' || raw === undefined) return null;
  const n = Math.round(Number(String(raw).replace(/[^\d.]/g, '')));
  if (!Number.isFinite(n) || n < 0 || n > MAX_CREDITS) throw new GarageError(`${what} must be a whole number of credits`);
  return n;
}

export function cleanPatch(patch) {
  if (!patch || typeof patch !== 'object') throw new GarageError('A change must be an object of fields');
  const out = {};
  if ('owned' in patch) out.owned = Boolean(patch.owned);
  if ('shortlist' in patch) out.shortlist = Boolean(patch.shortlist);
  if ('notes' in patch) out.notes = String(patch.notes ?? '').slice(0, MAX_NOTES);
  if ('priceOverride' in patch) out.priceOverride = parseCredits(patch.priceOverride, 'A price');
  if (Object.keys(out).length === 0) throw new GarageError('Nothing to change');
  return out;
}

export const isDefault = (r) =>
  !r.owned && !r.shortlist && !r.notes && (r.priceOverride === null || r.priceOverride === undefined);

/** Apply one change to one car, in place on `cars`. Returns the new record. */
export function applyPatch(cars, id, patch, now) {
  const key = String(Number(id));
  const before = cars[key] ? { ...EMPTY_RECORD, ...cars[key] } : { ...EMPTY_RECORD };
  const after = { ...before, ...patch };
  if (patch.owned === true && !before.owned) {
    after.ownedAt = now;
    // Buying a car takes it off the shortlist; the shortlist is "still to get".
    if (!('shortlist' in patch)) after.shortlist = false;
  }
  if (patch.owned === false) delete after.ownedAt;
  after.updatedAt = now;
  if (isDefault(after)) delete cars[key];
  else cars[key] = after;
  return cars[key] || { ...EMPTY_RECORD };
}

/**
 * A garage from an export file (this site's, or the old server's), keeping
 * only cars the catalogue knows. Throws a GarageError on anything else.
 */
export function normaliseGarage(incoming, isKnownCar = () => true) {
  if (!incoming || typeof incoming !== 'object' || !incoming.cars || typeof incoming.cars !== 'object') {
    throw new GarageError('This is not a Parc Fermé garage export (expected { cars: { ... } })');
  }
  const now = new Date().toISOString();
  const cars = {};
  for (const [id, record] of Object.entries(incoming.cars)) {
    if (!/^\d+$/.test(id) || !isKnownCar(Number(id)) || !record || typeof record !== 'object') continue;
    const merged = { ...EMPTY_RECORD, ...cleanPatch({ ...EMPTY_RECORD, ...record }) };
    if (merged.owned && record.ownedAt) merged.ownedAt = String(record.ownedAt);
    merged.updatedAt = record.updatedAt ? String(record.updatedAt) : now;
    if (!isDefault(merged)) cars[String(Number(id))] = merged;
  }
  let wallet = null;
  try {
    wallet = parseCredits(incoming.wallet, 'Credits');
  } catch {
    wallet = null;
  }
  return { version: 1, wallet, cars, updatedAt: incoming.updatedAt ? String(incoming.updatedAt) : now };
}
