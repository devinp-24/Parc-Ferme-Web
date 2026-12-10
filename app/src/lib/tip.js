// When to ask for a tip, and when to stop asking.
//
// What the research says, and what this file does about it:
//   - Ask at the moment someone has just got value, not while they browse.
//     Eclipse saw donations rise 5-6x after moving its ask to the moment a
//     download started. Here that moment is closing a roll call with a real
//     number of cars ticked.
//   - Ask once, then leave people alone. A tool that nags loses goodwill, and
//     a desperate ask makes a project look like it might disappear.
//   - Anyone who taps the tip button is never asked again on this device.
//
// Stored per browser, like the garage; nothing leaves the device.

const KEY = 'parc-ferme:tip';
export const MIN_ADDED = 10; // cars ticked in one roll call before we ask
const SNOOZE_DAYS = 30;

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

/** Should the card show after a roll call that added `added` cars? */
export function shouldAskForTip(added) {
  if (added < MIN_ADDED) return false;
  const info = read();
  if (info.tippedAt) return false;
  if (info.dismissedAt && Date.now() - Date.parse(info.dismissedAt) < SNOOZE_DAYS * 86_400_000) return false;
  return true;
}

export const recordTipClick = () => write({ ...read(), tippedAt: new Date().toISOString() });
export const recordTipDismiss = () => write({ ...read(), dismissedAt: new Date().toISOString() });
