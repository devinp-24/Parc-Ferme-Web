// Your garage, kept in this browser.
//
// There is no account and no server: the garage is one JSON object in
// localStorage under GARAGE_KEY. That makes it private and free to run, with
// two costs the page is upfront about: it lives on one device, and clearing
// site data deletes it. Export / Import (and share links) are the way across.
//
// Writes are synchronous and tiny, so there is no queue. If storage is
// unavailable (some private modes, a full quota), the garage still works for
// this visit and `persistent` says so, so the page can warn.

import { GarageError, applyPatch, cleanPatch, emptyGarage, normaliseGarage, parseCredits } from '@shared';

export const GARAGE_KEY = 'parc-ferme:garage';

let memory = null; // used only when localStorage refuses
let persistent = true;

function readStored() {
  try {
    const raw = localStorage.getItem(GARAGE_KEY);
    if (!raw) return emptyGarage();
    return normaliseGarage(JSON.parse(raw));
  } catch (error) {
    if (error instanceof GarageError || error instanceof SyntaxError) return emptyGarage();
    persistent = false;
    return memory || emptyGarage();
  }
}

function write(garage) {
  garage.updatedAt = new Date().toISOString();
  try {
    localStorage.setItem(GARAGE_KEY, JSON.stringify(garage));
    persistent = true;
  } catch {
    persistent = false;
    memory = garage;
  }
  return garage;
}

const known = (isKnownCar) => (id) => {
  if (!isKnownCar(Number(id))) throw new GarageError(`Unknown car id ${id}`);
};

export const garageStore = {
  /** A fresh copy, safe to keep in React state. */
  get() {
    return structuredClone(memory && !persistent ? memory : readStored());
  },

  get persistent() {
    return persistent;
  },

  isEmpty() {
    const g = this.get();
    return Object.keys(g.cars).length === 0 && g.wallet === null;
  },

  patch(ids, rawPatch, isKnownCar = () => true) {
    const list = [...new Set(ids.map((id) => String(Number(id))))];
    list.forEach(known(isKnownCar));
    const patch = cleanPatch(rawPatch);
    const garage = this.get();
    const now = new Date().toISOString();
    for (const id of list) applyPatch(garage.cars, id, patch, now);
    return write(garage);
  },

  setWallet(value) {
    const garage = this.get();
    garage.wallet = parseCredits(value, 'Credits');
    return write(garage);
  },

  /** Replace the whole garage (import, or saving a shared one as yours). */
  replace(incoming, isKnownCar) {
    return write(normaliseGarage(incoming, isKnownCar));
  },

  /** The export file: the same shape the server version exported. */
  exportBlob() {
    const data = { exportedAt: new Date().toISOString(), ...this.get() };
    return new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  },
};

export function downloadGarage() {
  const url = URL.createObjectURL(garageStore.exportBlob());
  const a = document.createElement('a');
  a.href = url;
  a.download = `parc-ferme-garage-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
