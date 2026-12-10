// When to ask for a tip, and when to stop asking.
//
// What the research says, and what this file does about it:
//   - Ask at the moment someone has just got value, not while they browse.
//     Eclipse saw donations rise 5-6x after moving its ask to the moment a
//     download started. Here there are three such moments, and whichever
//     comes first gets the (single) ask:
//       1. closing a roll call with 10+ cars ticked;
//       2. a garage reaching 25 cars by any route (the + buttons, an import,
//          adopting a share link);
//       3. a third visit on a third different day: coming back is the clearest
//          sign the tool is useful, and it reaches people who only check the
//          dealerships and never tick anything.
//   - Ask once, then leave people alone. A tool that nags loses goodwill, and
//     a desperate ask makes a project look like it might disappear.
//   - Anyone who taps the tip button is never asked again on this device;
//     "Maybe later" waits 30 days.
//
// Stored per browser, like the garage; nothing leaves the device.

const KEY = 'parc-ferme:tip';
export const MIN_ROLL_CALL = 10; // cars ticked in one roll call
export const GARAGE_MILESTONE = 25; // cars in the garage, by any route
export const RETURN_DAYS = 3; // distinct days the site has been opened
export const RETURN_DELAY_MS = 25_000; // let a returning visitor use the page first
const SNOOZE_DAYS = 30;
const KEEP_DAYS = 10;

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
}
function write(info) {
  try {
    localStorage.setItem(KEY, JSON.stringify(info));
  } catch {
    // storage refused: worst case the card can show again next visit
  }
}

/** True unless this browser has tipped, or said "Maybe later" in the last 30 days. */
export function mayAskForTip() {
  const info = read();
  if (info.tippedAt) return false;
  if (info.dismissedAt && Date.now() - Date.parse(info.dismissedAt) < SNOOZE_DAYS * 86_400_000) return false;
  return true;
}

/** Note today's visit; returns how many different days the site has been opened. */
export function recordVisitDay() {
  const info = read();
  const today = new Date().toISOString().slice(0, 10);
  const days = Array.isArray(info.visitDays) ? info.visitDays.filter((d) => typeof d === 'string') : [];
  if (!days.includes(today)) days.push(today);
  const kept = days.sort().slice(-KEEP_DAYS);
  // The count is capped by what we keep, which is all the threshold needs.
  write({ ...info, visitDays: kept });
  return kept.length;
}

export const recordTipClick = () => write({ ...read(), tippedAt: new Date().toISOString() });
export const recordTipDismiss = () => write({ ...read(), dismissedAt: new Date().toISOString() });
