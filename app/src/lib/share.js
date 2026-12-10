// Share links: a whole garage in about a hundred characters, with no server.
//
// The cars are sorted by their game ID and each one is a bit: 1 = owned. 590
// cars is 74 bytes, base64url'd into the URL's #fragment (which browsers never
// send to a server, so a shared garage is not logged anywhere).
//
//   #garage=1.<n>.<check>.<bits>   1 = format version
//                                  n = how many cars the bits cover, base 36
//                                  check = fingerprint of those n car IDs
//
// New cars normally get higher IDs than every car before them, so they sort
// after the cars an old link covers and the link still reads correctly: the
// extra cars just count as "not owned". If an update ever slots a car in lower
// down, the fingerprint no longer matches and the page says the link may be
// out of date, rather than quietly showing the wrong cars.
// Only ownership travels. Shortlists, notes, prices and credits stay private.

const PARAM = 'garage';
const VERSION = '1';

const toBase64Url = (bytes) => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (text) => {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

const sortedIds = (cars) => cars.map((c) => c.id).sort((a, b) => a - b);

/** FNV-1a over the ID list, five base-36 characters. Not security, just a tripwire. */
function fingerprint(ids) {
  let h = 0x811c9dc5;
  for (const ch of ids.join(',')) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h % 36 ** 5).toString(36).padStart(5, '0');
}

/** "#garage=1.ga.AAQg..." for the cars marked owned in `garage`. */
export function encodeGarage(catalogueCars, garage) {
  const ids = sortedIds(catalogueCars);
  const bytes = new Uint8Array(Math.ceil(ids.length / 8));
  ids.forEach((id, i) => {
    if (garage.cars?.[id]?.owned) bytes[i >> 3] |= 1 << (i & 7);
  });
  return `${PARAM}=${VERSION}.${ids.length.toString(36)}.${fingerprint(ids)}.${toBase64Url(bytes)}`;
}

export function shareUrl(catalogueCars, garage) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = encodeGarage(catalogueCars, garage);
  return url.href;
}

/**
 * { owned: [ids], exact } from a share fragment, or null if there is none or
 * it is malformed. `exact` is false when the car list has changed under it.
 */
export function decodeGarage(catalogueCars, hash = window.location.hash) {
  const params = new URLSearchParams(String(hash).replace(/^#/, ''));
  const value = params.get(PARAM);
  if (!value) return null;
  const [version, count36, check, bits] = value.split('.');
  if (version !== VERSION || !count36 || !check || bits === undefined) return null;
  const count = Number.parseInt(count36, 36);
  if (!Number.isInteger(count) || count < 0 || count > 20_000) return null;
  let bytes;
  try {
    bytes = fromBase64Url(bits);
  } catch {
    return null;
  }
  if (bytes.length < Math.ceil(count / 8)) return null;
  const ids = sortedIds(catalogueCars).slice(0, count);
  const owned = [];
  ids.forEach((id, i) => {
    if (bytes[i >> 3] & (1 << (i & 7))) owned.push(id);
  });
  return { owned, exact: ids.length === count && fingerprint(ids) === check };
}

/** A read-only garage object built from a share link, shaped like a real one. */
export function sharedGarage(ownedIds) {
  const cars = {};
  for (const id of ownedIds) cars[id] = { owned: true, shortlist: false, notes: '', priceOverride: null };
  return { version: 1, wallet: null, cars, updatedAt: null };
}

export function clearShareFromUrl() {
  const url = new URL(window.location.href);
  url.hash = '';
  window.history.replaceState(null, '', url.pathname + url.search);
}

export const hasShareInUrl = () => new URLSearchParams(window.location.hash.replace(/^#/, '')).has(PARAM);
