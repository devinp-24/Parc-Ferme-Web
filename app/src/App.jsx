import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  DEALERS,
  REGISTERS,
  filterEntries,
  formatDay,
  formatFullDate,
  formatLongDay,
  groupEntries,
  joinGarage,
  modelName,
  plural,
  sortEntries,
  summarise,
  todayUtc,
} from '@shared';
import { api, EXAMPLE_GARAGE_URL, KOFI_URL } from './api.js';
import Header from './components/Header.jsx';
import Hero from './components/Hero.jsx';
import Controls from './components/Controls.jsx';
import GroupSection from './components/GroupSection.jsx';
import DetailPanel from './components/DetailPanel.jsx';
import RollCall from './components/RollCall.jsx';
import Ledger from './components/Ledger.jsx';
import { Toast } from './components/Feedback.jsx';
import { EMPTY_FILTERS, countFilters, useRotationCountdown } from './lib/view.js';
import { EditContext } from './lib/edit.js';
import { GARAGE_KEY, downloadGarage, garageStore, needsBackupNudge, recordBackup, snoozeBackupNudge } from './lib/garage.js';
import { clearShareFromUrl, decodeGarage, shareUrl, sharedGarage } from './lib/share.js';
import {
  GARAGE_MILESTONE,
  MIN_ROLL_CALL,
  RETURN_DAYS,
  RETURN_DELAY_MS,
  mayAskForTip,
  recordTipClick,
  recordTipDismiss,
  recordVisitDay,
} from './lib/tip.js';

const STORAGE_WARNING =
  'This browser is not letting the page save (private browsing, or storage is full), so changes last only until you close the tab. Export your garage to keep it.';

/**
 * The thank-you ask, shown once, right after a roll call: the moment someone
 * has just seen the tool do the tedious part for them. The copy follows what
 * moves people to tip: a person, not a project ("I built"); the value they
 * just got, in their own numbers; what a tip pays for; a small amount named
 * as plenty; and no guilt.
 */
function TipCard({ ask, onTip, onDismiss }) {
  const { reason, added, owned, missing, floating } = ask;
  const lead =
    reason === 'rollcall'
      ? `Roll call done: ${plural(added, 'car')} logged.`
      : reason === 'garage'
        ? `That's ${plural(owned, 'car')} in your garage.`
        : 'Back again? Glad it’s useful.';
  const value =
    reason === 'visit'
      ? 'If checking the dealerships here saves you a trip through GT7’s menus,'
      : missing > 0
        ? `If it saves you time hunting down the ${plural(missing, 'car')} you’re still missing,`
        : 'If it saved you time,';
  return (
    <section className={`tip-card ${floating ? 'is-floating' : ''}`} aria-label="Support Parc Fermé">
      <p className="tip-lead">{lead}</p>
      <p className="tip-body">
        I’m Devin, and I built Parc Fermé on my own as a free tool for GT7 players: no ads, no account. {value} a $3
        coffee is plenty, and it helps me keep it updated with every new car and dealership rotation.
      </p>
      <div className="tip-actions">
        <a className="btn btn-primary" href={KOFI_URL} target="_blank" rel="noreferrer noopener" onClick={onTip}>
          Buy me a coffee
        </a>
        <button type="button" className="link quiet" onClick={onDismiss}>
          Maybe later
        </button>
      </div>
    </section>
  );
}

/** Once a garage is worth keeping, suggest a copy. */
function BackupBar({ owned, onShare, onExport, onSnooze }) {
  return (
    <section className="backup-bar" aria-label="Back up your garage">
      <p>
        You have ticked {plural(owned, 'car')}.{' '}
        <span className="is-dim">
          They are saved only in this browser, so keep a copy in case its data is cleared.
        </span>
      </p>
      <div className="backup-bar-actions">
        <button type="button" className="link" onClick={onShare}>
          Copy a share link
        </button>
        <button type="button" className="link" onClick={onExport}>
          Export a file
        </button>
        <button type="button" className="link quiet" onClick={onSnooze}>
          Not now
        </button>
      </div>
    </section>
  );
}

/** Shown instead of your own garage while a share link is open. */
function ShareBar({ shared, total, onSave, onLeave }) {
  return (
    <section className="share-bar" aria-label="Shared garage">
      <p>
        A shared garage: {plural(shared.owned.length, 'car')} of {total}. It is read-only, and your own garage is untouched.
        {!shared.exact && (
          <span className="is-dim"> The car list has changed since this link was made, so a few cars may be wrong.</span>
        )}
      </p>
      <div className="share-bar-actions">
        <button type="button" className="link" onClick={onSave}>
          Make this my garage
        </button>
        <button type="button" className="link" onClick={onLeave}>
          Back to my garage
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// View preferences survive a reload (view, grouping, sort, filters). Wrapped
// in try/catch: storage can be unavailable and the app must not care.
// ---------------------------------------------------------------------------
const PREFS_KEY = 'parc-ferme:view';
const loadPrefs = () => {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY)) || {};
  } catch {
    return {};
  }
};
const savePrefs = (prefs) => {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
};

/** Cars get a flag for whether their maker has an official logo to show. */
function prepareCatalogue(cat) {
  const withLogo = new Set(cat.makers.filter((m) => m.logo).map((m) => m.id));
  return { ...cat, cars: cat.cars.map((c) => ({ ...c, makerLogo: withLogo.has(c.makerId) })) };
}

/** Today's stock: Legend Cars first, then Used Cars. Cars you need lead each list. */
function groupDealers(list) {
  return ['legend', 'used']
    .map((dealer) => {
      const entries = list.filter((e) => e.car.stock?.dealer === dealer);
      entries.sort((a, b) => Number(a.owned) - Number(b.owned));
      return { key: dealer, label: DEALERS[dealer].label, entries, stats: summarise(entries) };
    })
    .filter((g) => g.entries.length > 0);
}

/** "Missing: Gr.3, Brand Central, “porsche”" -- what the ledger is totalling. */
function describeScope(register, filters, query) {
  const parts = [];
  if (filters.classes.length) parts.push(filters.classes.join(' or '));
  if (filters.dealers.length) parts.push(filters.dealers.map((d) => DEALERS[d].label).join(' or '));
  if (filters.regions.length) parts.push(filters.regions.join(' or '));
  if (filters.inStock) parts.push('in stock today');
  if (filters.onlyNew) parts.push('new cars');
  if (query.trim()) parts.push(`“${query.trim()}”`);
  const view = REGISTERS[register]?.label;
  return parts.length ? `${view}: ${parts.join(', ')}` : view;
}

export default function App() {
  const prefs = useRef(loadPrefs()).current;
  const [catalogue, setCatalogue] = useState(null);
  const [ownGarage, setOwnGarage] = useState(() => garageStore.get());
  // { owned: [ids], exact } while a share link is open, else null.
  const [shared, setShared] = useState(null);
  const [loadState, setLoadState] = useState('loading');

  const [register, setRegister] = useState(prefs.register || null);
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({ ...EMPTY_FILTERS, ...(prefs.filters || {}) });
  const [groupBy, setGroupBy] = useState(prefs.groupBy || 'maker');
  const [sort, setSort] = useState(prefs.sort || 'name');

  const [detail, setDetail] = useState(null);
  const [rollCall, setRollCall] = useState(false);
  const [toast, setToast] = useState(null);
  const [saveError, setSaveError] = useState('');
  const [checking, setChecking] = useState(false);
  const [backupTick, setBackupTick] = useState(0); // re-reads the reminder state
  const [ledgerTucked, setLedgerTucked] = useState(false);
  // The one-time thank-you ask: { reason, added, owned, missing, floating } or null.
  const [tipAsk, setTipAsk] = useState(null);
  const tipAsked = useRef(false); // at most one ask per visit
  const rollCallStart = useRef(null);
  const lastOwned = useRef(null); // to notice the garage crossing the milestone
  const canEdit = !shared;
  const garage = useMemo(() => (shared ? sharedGarage(shared.owned) : ownGarage), [shared, ownGarage]);
  const carIds = useMemo(() => new Set(catalogue ? catalogue.cars.map((c) => c.id) : []), [catalogue]);
  const isKnownCar = useCallback((id) => carIds.has(id), [carIds]);

  const toastTimer = useRef(null);
  const searchRef = useRef(null);
  const importRef = useRef(null);
  const gridRef = useRef(null);
  const navRef = useRef({ detail: null, flat: [] });
  const today = todayUtc();
  const countdown = useRotationCountdown();

  // -------------------------------------------------------------------------
  // Loading
  // -------------------------------------------------------------------------
  const loadAll = useCallback(async () => {
    try {
      const cat = await api.catalogue();
      const link = decodeGarage(cat.cars);
      const own = garageStore.get();
      setCatalogue(prepareCatalogue(cat));
      setShared(link);
      setOwnGarage(own);
      const hasCars = link ? link.owned.length > 0 : Object.values(own.cars).some((c) => c.owned);
      setRegister((r) => (link ? 'garage' : r || (hasCars ? 'missing' : 'all')));
      setLoadState('ready');
    } catch {
      setLoadState('error');
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Pasting another share link into the address bar, or clearing one.
  useEffect(() => {
    const onHash = () => {
      if (!catalogue) return;
      const link = decodeGarage(catalogue.cars);
      setShared(link);
      if (link) setRegister('garage');
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [catalogue]);

  // The same garage open in two tabs stays in step.
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === GARAGE_KEY) setOwnGarage(garageStore.get());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const showToast = useCallback((message, undo = null) => {
    setToast({ id: Date.now(), message, undo });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), undo ? 5200 : 2600);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // The site is rebuilt shortly after the dealerships rotate at 00:00 UTC.
  // Look for a newer build now and then, and when the tab comes back into view.
  const checkForUpdate = useCallback(
    async ({ announce = false } = {}) => {
      if (!catalogue) return;
      try {
        const build = await api.build();
        if (build.generatedAt && build.generatedAt !== catalogue.generatedAt) {
          const cat = await api.catalogue({ fresh: true });
          api.resetHistory();
          setCatalogue(prepareCatalogue(cat));
          showToast(`New dealership stock for ${formatLongDay(cat.dealershipDate)}`);
        } else if (announce) {
          showToast(
            catalogue.dealershipDate >= todayUtc()
              ? `This is the latest stock, for ${formatLongDay(catalogue.dealershipDate)}`
              : 'Today’s stock is not out yet. The site updates shortly after midnight UTC.'
          );
        }
      } catch {
        if (announce) showToast('Could not check for new stock. Are you online?');
      }
    },
    [catalogue, showToast]
  );

  useEffect(() => {
    if (loadState !== 'ready') return undefined;
    const id = setInterval(() => checkForUpdate(), 10 * 60_000);
    const onVisible = () => document.visibilityState === 'visible' && checkForUpdate();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadState, checkForUpdate]);

  useEffect(() => {
    if (register) savePrefs({ register, groupBy, sort, filters });
  }, [register, groupBy, sort, filters]);

  // -------------------------------------------------------------------------
  // Derived
  // -------------------------------------------------------------------------
  const entries = useMemo(
    () => (catalogue ? joinGarage(catalogue.cars, garage.cars, today) : []),
    [catalogue, garage.cars, today]
  );
  const entryById = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  const overall = useMemo(() => summarise(entries), [entries]);
  // backupTick changes after a backup or "Not now", so the reminder re-checks.
  const showBackup = useMemo(
    () => canEdit && needsBackupNudge(overall.owned),
    [canEdit, overall.owned, backupTick] // eslint-disable-line react-hooks/exhaustive-deps
  );

  // The thank-you ask. One card, shown once, at whichever moment of value
  // comes first (see lib/tip.js for the reasoning).
  const askForTip = useCallback((ask) => {
    if (tipAsked.current || !KOFI_URL || !mayAskForTip()) return;
    tipAsked.current = true;
    // Near the top of the page the card sits above the hero; further down it
    // floats at the bottom, so it is seen without yanking the page around.
    setTipAsk({ ...ask, floating: ask.reason !== 'rollcall' && window.scrollY > 240 });
  }, []);

  // 1. A roll call that ticked a real number of cars.
  useEffect(() => {
    if (rollCall) {
      rollCallStart.current = overall.owned;
      return;
    }
    if (rollCallStart.current === null) return;
    const added = overall.owned - rollCallStart.current;
    rollCallStart.current = null;
    lastOwned.current = overall.owned; // a roll call speaks for itself; no milestone ask on top
    if (canEdit && added >= MIN_ROLL_CALL) {
      askForTip({ reason: 'rollcall', added, owned: overall.owned, missing: overall.missing });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [rollCall]); // eslint-disable-line react-hooks/exhaustive-deps

  // 2. The garage reaching the milestone by any other route: the + buttons,
  //    an import, or adopting a share link. Not on load: only a change counts.
  useEffect(() => {
    if (loadState !== 'ready' || shared || rollCall) return;
    const before = lastOwned.current;
    lastOwned.current = overall.owned;
    if (before === null) return;
    if (before < GARAGE_MILESTONE && overall.owned >= GARAGE_MILESTONE) {
      askForTip({ reason: 'garage', owned: overall.owned, missing: overall.missing });
    }
  }, [overall.owned, loadState, shared, rollCall]); // eslint-disable-line react-hooks/exhaustive-deps

  // 3. A third visit on a third different day, after the visitor has had a
  //    little while with the page. Reaches people who only check the stock.
  useEffect(() => {
    if (loadState !== 'ready' || shared) return undefined;
    if (recordVisitDay() < RETURN_DAYS || !mayAskForTip()) return undefined;
    let waiting = null;
    const fire = () => {
      if (document.visibilityState !== 'visible') {
        waiting = () => {
          if (document.visibilityState === 'visible') {
            document.removeEventListener('visibilitychange', waiting);
            waiting = null;
            fire();
          }
        };
        document.addEventListener('visibilitychange', waiting);
        return;
      }
      askForTip({ reason: 'visit' });
    };
    const timer = setTimeout(fire, RETURN_DELAY_MS);
    return () => {
      clearTimeout(timer);
      if (waiting) document.removeEventListener('visibilitychange', waiting);
    };
  }, [loadState, shared]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(
    () => ({
      garage: overall.owned,
      missing: overall.missing,
      shortlist: entries.filter((e) => e.shortlist).length,
      dealers: entries.filter((e) => e.car.stock).length,
      all: entries.length,
    }),
    [entries, overall]
  );
  const newCount = useMemo(() => entries.filter((e) => e.isNew).length, [entries]);
  const activeRegister = register || 'all';

  const visible = useMemo(
    () => filterEntries(entries, { register: activeRegister, query, ...filters }),
    [entries, activeRegister, query, filters]
  );
  const groups = useMemo(() => {
    if (activeRegister === 'dealers') {
      return groupDealers(sortEntries(visible, sort === 'name' ? 'leaving-soon' : sort));
    }
    return groupEntries(sortEntries(visible, sort), groupBy, catalogue?.makers || []);
  }, [visible, sort, groupBy, activeRegister, catalogue]);
  const flat = useMemo(() => groups.flatMap((g) => g.entries), [groups]);
  // Each group measured across owned and missing alike, so a header inside
  // Missing or Garage can still say how complete that maker (or class) is.
  const contextStats = useMemo(() => {
    if (!['missing', 'shortlist', 'garage'].includes(activeRegister) || groupBy === 'none') return null;
    const all = filterEntries(entries, { register: 'all', query, ...filters });
    return new Map(groupEntries(all, groupBy, catalogue?.makers || []).map((g) => [g.key, g.stats]));
  }, [entries, activeRegister, groupBy, query, filters, catalogue]);
  const scopeStats = useMemo(() => summarise(visible), [visible]);
  const makersSorted = useMemo(
    () => (catalogue ? [...catalogue.makers].sort((a, b) => a.name.localeCompare(b.name)) : []),
    [catalogue]
  );

  const detailEntry = detail ? entryById.get(detail.id) : null;
  navRef.current = { detail, flat };
  const detailIndex = detail ? flat.findIndex((e) => e.id === detail.id) : -1;

  // -------------------------------------------------------------------------
  // Writes go straight to this browser's storage; there is nothing to wait for.
  // -------------------------------------------------------------------------
  const patchCars = useCallback(
    (ids, patch, { message, undo, quiet } = {}) => {
      if (shared) return;
      try {
        setOwnGarage(garageStore.patch(ids, patch, isKnownCar));
        setSaveError(garageStore.persistent ? '' : STORAGE_WARNING);
        if (message && !quiet) showToast(message, undo);
      } catch (error) {
        setSaveError(`That change was not saved (${error.message}).`);
      }
    },
    [shared, isKnownCar, showToast]
  );

  const onPatch = useCallback(
    (entry, patch, opts = {}) => {
      const name = modelName(entry.car.name);
      let message = opts.message;
      if (!message && 'owned' in patch) message = patch.owned ? `${name} added to your garage` : `${name} removed from your garage`;
      if (!message && 'shortlist' in patch) message = patch.shortlist ? `${name} added to your shortlist` : `${name} taken off your shortlist`;
      const before = { owned: Boolean(entry.record.owned), shortlist: Boolean(entry.record.shortlist) };
      const undo = 'owned' in patch || 'shortlist' in patch ? () => patchCars([entry.id], before, { quiet: true }) : null;
      patchCars([entry.id], patch, { message, undo, quiet: opts.quiet });
    },
    [patchCars]
  );

  const onBulk = useCallback(
    (ids, patch, message) => {
      const wasOwned = ids.filter((id) => garage.cars[id]?.owned);
      const wasNot = ids.filter((id) => !garage.cars[id]?.owned);
      const undo = () => {
        if (wasOwned.length) patchCars(wasOwned, { owned: true }, { quiet: true });
        if (wasNot.length) patchCars(wasNot, { owned: false }, { quiet: true });
      };
      patchCars(ids, patch, { message, undo });
    },
    [garage.cars, patchCars]
  );

  const toggleOwned = useCallback((entry) => onPatch(entry, { owned: !entry.owned }), [onPatch]);
  const toggleShortlist = useCallback((entry) => onPatch(entry, { shortlist: !entry.shortlist }), [onPatch]);

  const setWallet = useCallback(
    (wallet) => {
      if (shared) return;
      try {
        setOwnGarage(garageStore.setWallet(wallet));
        setSaveError(garageStore.persistent ? '' : STORAGE_WARNING);
      } catch (error) {
        setSaveError(`Your credits were not saved (${error.message}).`);
      }
    },
    [shared]
  );

  const copyShareLink = useCallback(async () => {
    const url = shareUrl(catalogue.cars, ownGarage);
    const owned = Object.values(ownGarage.cars).filter((c) => c.owned).length;
    try {
      await navigator.clipboard.writeText(url);
      showToast('Share link copied. Keep it somewhere safe: it brings your garage back.');
    } catch {
      // Clipboard refused (an old browser, or no permission): show it instead.
      // eslint-disable-next-line no-alert
      window.prompt('Copy your share link:', url);
    }
    recordBackup(owned);
    setBackupTick((n) => n + 1);
  }, [catalogue, ownGarage, showToast]);

  const exportGarage = useCallback(() => {
    downloadGarage();
    recordBackup(Object.values(ownGarage.cars).filter((c) => c.owned).length);
    setBackupTick((n) => n + 1);
  }, [ownGarage]);

  const snoozeBackup = useCallback(() => {
    snoozeBackupNudge();
    setBackupTick((n) => n + 1);
  }, []);

  const leaveShared = useCallback(() => {
    clearShareFromUrl();
    setShared(null);
    setRegister(Object.values(ownGarage.cars).some((c) => c.owned) ? 'missing' : 'all');
    window.scrollTo({ top: 0 });
  }, [ownGarage]);

  const adoptShared = useCallback(() => {
    if (!shared) return;
    const mine = Object.keys(ownGarage.cars).length;
    const question = mine
      ? `Replace your garage with this one (${plural(shared.owned.length, 'car')})? Your own ticks, shortlist, notes and prices would be lost. Export your garage first if you might want it back.`
      : `Save these ${plural(shared.owned.length, 'car')} as your garage in this browser?`;
    // eslint-disable-next-line no-alert
    if (!window.confirm(question)) return;
    try {
      setOwnGarage(garageStore.replace(sharedGarage(shared.owned), isKnownCar));
      clearShareFromUrl();
      setShared(null);
      setRegister('missing');
      showToast(`Saved as your garage: ${plural(shared.owned.length, 'car')}`);
    } catch (error) {
      setSaveError(`That garage was not saved (${error.message}).`);
    }
  }, [shared, ownGarage, isKnownCar, showToast]);

  const openDetail = useCallback((entry, el) => {
    const r = el.getBoundingClientRect();
    setDetail({ id: entry.id, rect: { top: r.top, left: r.left, width: r.width, height: r.height }, dir: 0 });
  }, []);

  const stepDetail = useCallback((dir) => {
    const { detail: open, flat: list } = navRef.current;
    if (!open) return;
    const idx = list.findIndex((e) => e.id === open.id);
    const next = idx + dir;
    if (idx === -1 || next < 0 || next >= list.length) return;
    setDetail((d) => (d ? { ...d, id: list[next].id, dir } : d));
  }, []);

  const showRegister = useCallback((id) => {
    setRegister(id);
    // Changing view from below the fold brings the grid's top into view.
    const top = gridRef.current?.getBoundingClientRect().top;
    if (typeof top === 'number' && top < 0) gridRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  // On a phone the totals card would cover the first screen (and its button),
  // so it waits until the grid it totals has scrolled into view. A scroll
  // listener rather than an IntersectionObserver: a fast fling can jump the
  // anchor from below the screen to above it without ever "intersecting".
  useEffect(() => {
    if (loadState !== 'ready') return undefined;
    const phone = window.matchMedia('(max-width: 640px)');
    let frame = 0;
    const update = () => {
      frame = 0;
      const anchor = gridRef.current;
      if (!anchor || !phone.matches) {
        setLedgerTucked(false);
        return;
      }
      setLedgerTucked(anchor.getBoundingClientRect().top > window.innerHeight - 40);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    // Content above the grid can change height without any scrolling (a card
    // appears, an overlay closes), so watch the page's size too.
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    resize?.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [loadState, shared, rollCall]);

  // -------------------------------------------------------------------------
  // Keyboard: "/" searches, Escape closes, ← → step through the detail view.
  // -------------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e) => {
      const t = e.target;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if (e.key === 'Escape' && detail) {
        e.preventDefault();
        setDetail(null);
        return;
      }
      if (typing || rollCall || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/' && !detail) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (detail && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        stepDetail(e.key === 'ArrowLeft' ? -1 : 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detail, rollCall, stepDetail]);

  // No page scroll behind an open overlay.
  useEffect(() => {
    document.body.style.overflow = detail || rollCall ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [detail, rollCall]);

  const onImport = async (file) => {
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const n = Object.values(data.cars || {}).filter((c) => c?.owned).length;
      // eslint-disable-next-line no-alert
      if (!window.confirm(`Replace the garage in this browser with this export (${plural(n, 'owned car')})?`)) return;
      setOwnGarage(garageStore.replace(data, isKnownCar));
      setSaveError(garageStore.persistent ? '' : STORAGE_WARNING);
      showToast(`Garage imported: ${plural(n, 'owned car')}`);
    } catch (error) {
      setSaveError(`That file could not be imported (${error.message}).`);
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  };

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------
  if (loadState === 'loading') {
    return (
      <div className="boot" aria-busy="true">
        <span className="spinner" aria-hidden="true" />
      </div>
    );
  }
  if (loadState === 'error') {
    return (
      <div className="boot is-error" role="alert">
        <p>The car list could not be loaded. Check your connection and try again.</p>
        <button type="button" className="btn btn-primary" onClick={() => { setLoadState('loading'); loadAll(); }}>
          Try again
        </button>
      </div>
    );
  }

  const muteMode = activeRegister === 'all' ? 'missing' : activeRegister === 'dealers' ? 'owned' : null;
  const filtered = countFilters(filters) > 0 || query.trim();

  return (
    <EditContext.Provider value={canEdit}>
      <Header
        ref={searchRef}
        register={activeRegister}
        counts={counts}
        onRegister={showRegister}
        query={query}
        onQuery={setQuery}
        onRollCall={() => setRollCall(true)}
      />

      <div className="page">
        {tipAsk && !shared && (
          <TipCard
            ask={tipAsk}
            onTip={() => {
              recordTipClick();
              setTipAsk(null);
              showToast('Thank you. It really does help.');
            }}
            onDismiss={() => {
              recordTipDismiss();
              setTipAsk(null);
            }}
          />
        )}
        {shared && <ShareBar shared={shared} total={entries.length} onSave={adoptShared} onLeave={leaveShared} />}
        <Hero
          stats={overall}
          entries={entries}
          onShowStock={() => showRegister('dealers')}
          onRollCall={() => setRollCall(true)}
          exampleUrl={EXAMPLE_GARAGE_URL}
        />

        {showBackup && !tipAsk && (
          <BackupBar owned={overall.owned} onShare={copyShareLink} onExport={exportGarage} onSnooze={snoozeBackup} />
        )}

        <div ref={gridRef} className="grid-anchor" />
        <Controls
          register={activeRegister}
          groupBy={groupBy}
          onGroupBy={setGroupBy}
          sort={sort}
          onSort={setSort}
          filters={filters}
          onFilters={setFilters}
          query={query}
          onQuery={setQuery}
          newCount={newCount}
          count={visible.length}
        />

        {saveError && (
          <p className="notice" role="alert">
            {saveError}
          </p>
        )}

        {activeRegister === 'dealers' && (
          <p className="stock-intro">
            Stock for {formatLongDay(catalogue.dealershipDate)}. Both dealerships change at midnight UTC, in {countdown.long}.
            Cars you need come first.{' '}
            <button
              type="button"
              className="link"
              disabled={checking}
              onClick={async () => {
                setChecking(true);
                await checkForUpdate({ announce: true });
                setChecking(false);
              }}
            >
              {checking ? 'Checking' : 'Check for new stock'}
            </button>
          </p>
        )}

        <main className="register">
          {groups.length === 0 || flat.length === 0 ? (
            <div className="empty">
              {filtered ? (
                <>
                  <p className="empty-title">No cars match</p>
                  <p className="empty-body">
                    Search reads the model, maker, class, year, country and dealership. Try fewer words, or clear the filters.
                  </p>
                  <button type="button" className="btn btn-quiet" onClick={() => { setFilters(EMPTY_FILTERS); setQuery(''); }}>
                    Clear search and filters
                  </button>
                </>
              ) : activeRegister === 'garage' ? (
                <>
                  <p className="empty-title">No cars in your garage yet</p>
                  <p className="empty-body">Run a roll call, or press Own it on any car.</p>
                </>
              ) : activeRegister === 'shortlist' ? (
                <>
                  <p className="empty-title">Your shortlist is empty</p>
                  <p className="empty-body">Star the cars you are saving for, and the total at the bottom adds up exactly those.</p>
                </>
              ) : activeRegister === 'missing' ? (
                <>
                  <p className="empty-title">Nothing missing</p>
                  <p className="empty-body">Every car in Gran Turismo 7 is in your garage.</p>
                </>
              ) : (
                <p className="empty-title">Nothing here yet</p>
              )}
            </div>
          ) : (
            groups.map((group) => (
              <GroupSection
                key={`${activeRegister}-${groupBy}-${group.key}`}
                group={group}
                register={activeRegister}
                context={contextStats?.get(group.key)}
                muteMode={muteMode}
                onOpen={openDetail}
                onToggleOwned={toggleOwned}
                onToggleShortlist={toggleShortlist}
              />
            ))
          )}
        </main>

        <footer className="page-foot">
          {canEdit && (
            <>
              <div className="foot-actions">
                <button type="button" className="link quiet" onClick={copyShareLink}>
                  Copy a share link
                </button>
                <button type="button" className="link quiet" onClick={exportGarage}>
                  Export your garage
                </button>
                <button type="button" className="link quiet" onClick={() => importRef.current?.click()}>
                  Import a garage
                </button>
                <input ref={importRef} type="file" accept="application/json,.json" hidden onChange={(e) => onImport(e.target.files?.[0])} />
                {KOFI_URL && (
                  <a className="link quiet" href={KOFI_URL} target="_blank" rel="noreferrer noopener">
                    Found it useful? Buy me a coffee
                  </a>
                )}
              </div>
              <p className="foot-storage">
                Your garage is saved in this browser only, with no account. Clearing this site’s data deletes it, so export it
                now and then. A share link opens your cars on another device, where you can make them that device’s garage.
              </p>
            </>
          )}
          <p>
            The car list, prices and daily dealership history come from{' '}
            <a href="https://github.com/ddm999/gt7info" target="_blank" rel="noreferrer">gt7info</a> (MIT-0). Specs and
            photographs come from the{' '}
            <a href="https://www.gran-turismo.com/us/gt7/carlist/" target="_blank" rel="noreferrer">official GT7 car list</a>,
            and current Brand Central prices from the{' '}
            <a href="https://gran-turismo.fandom.com/" target="_blank" rel="noreferrer">Gran Turismo Wiki</a> (CC BY-SA). This
            catalogue was built on {formatFullDate(catalogue.generatedAt)}, with dealership stock for{' '}
            {formatDay(catalogue.dealershipDate)}.
          </p>
          <p>
            A free, fan-made tracker with no ads, not affiliated with Polyphony Digital or Sony Interactive Entertainment.{' '}
            <a href="https://github.com/devinp-24/Parc-Ferme-Web" target="_blank" rel="noreferrer noopener">Source on GitHub</a>.
          </p>
        </footer>
      </div>

      <Ledger
        register={activeRegister}
        scope={describeScope(activeRegister, filters, query)}
        stats={scopeStats}
        wallet={garage.wallet}
        onWallet={setWallet}
        tucked={ledgerTucked}
      />

      {detail && detailEntry && (
        <motion.div
          className="overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.18 }}
          onClick={() => setDetail(null)}
        >
          <DetailPanel
            detail={{ ...detail, entry: detailEntry }}
            position={{ index: detailIndex, total: flat.length }}
            hasPrev={detailIndex > 0}
            hasNext={detailIndex >= 0 && detailIndex < flat.length - 1}
            onStep={stepDetail}
            onClose={() => setDetail(null)}
            onPatch={onPatch}
            today={today}
          />
        </motion.div>
      )}

      {rollCall && (
        <div className="overlay rc-overlay">
          <RollCall
            entries={entries}
            makers={makersSorted}
            onPatch={onPatch}
            onBulk={onBulk}
            onClose={() => setRollCall(false)}
          />
        </div>
      )}

      <Toast
        toast={toast}
        onUndo={() => {
          toast?.undo?.();
          setToast(null);
        }}
      />
    </EditContext.Provider>
  );
}
