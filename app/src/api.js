// The one place the frontend gets its data. There is no server: the
// catalogue, dealership history and photos are static files written by the
// daily build (scripts/build-data.mjs), and your garage lives in this browser
// (lib/garage.js).

async function getJson(url, { fresh = false } = {}) {
  const res = await fetch(url, fresh ? { cache: 'no-cache' } : undefined);
  if (!res.ok) {
    const error = new Error(`HTTP ${res.status} for ${url}`);
    error.status = res.status;
    throw error;
  }
  return res.json();
}

let historyPromise = null;

export const api = {
  /** The whole catalogue. `fresh` revalidates with the host (ETag), so it is cheap. */
  catalogue: (options) => getJson('/data/catalogue.json', options),

  /** When the published catalogue was built; polled to notice the daily update. */
  build: () => getJson('/data/build.json', { fresh: true }),

  /** One car's dealership stints since 2022. The file is read once per visit. */
  async history(id) {
    historyPromise ||= getJson('/data/history.json').catch((error) => {
      historyPromise = null;
      throw error;
    });
    const all = await historyPromise;
    const stints = all[Number(id)] || [];
    return {
      id: Number(id),
      stints: stints.map(([dealer, from, to, cr, state, continues]) => ({ dealer, from, to, cr, state, continues: Boolean(continues) })),
    };
  },

  /** Forget the cached history, after a newer build has been picked up. */
  resetHistory() {
    historyPromise = null;
  },
};

// Photos and logos were resized by the build and are served as plain files.
export const photoUrl = (id, shot = '2_01', width = 800) => `/img/w${width}/car${id}_${shot}.webp`;
export const logoUrl = (makerId) => `/img/logos-mono/tnr${makerId}.png`;

// Optional links, set at build time (see README): the Ko-fi page, and a share
// link to an example garage for first-time visitors.
export const KOFI_URL = import.meta.env.VITE_KOFI_URL || '';
export const EXAMPLE_GARAGE_URL = import.meta.env.VITE_EXAMPLE_GARAGE_URL || '';
