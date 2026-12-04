// Fire Charts — the sounds of alerts: six short sounds made by the browser
// itself (Web Audio: oscillators and envelopes — no sound files, nothing to
// license or download) and "no sound". The alerts module plays one when a
// local alert fires; a host page plays the sound of an alert its server fired
// (the site — public/app.js, on 'live-alert'). The key of a sound is kept with
// the alert (`snd`): an alert without one is silent — alerts made before there
// were sounds, and those made elsewhere (a form of the host, a bot), stay as
// quiet as they were. The sound a new alert gets and the volume of all of them
// are the browser's own choice (localStorage, SOUND_PREF_KEY), the same on
// every page of the site.
//
// Nothing runs at import: the file is imported by the server too (the list
// of keys, to clean what a browser sends). The notes and the player are in
// sounds-play.js, which comes with the first sound: playSound() here loads it.

/** Keys of the sounds in menu order; 'none' — silence. */
export const SOUND_KEYS = ['bell', 'chime', 'beep', 'ding', 'alarm', 'drop', 'none'];
/** The sound of new alerts and the volume of a browser that chose nothing: the bell at 60%. */
export const SOUND_DEFAULT = { k: 'bell', v: 0.6 };
export const SOUND_PREF_KEY = 'fc-alert-sound';

/** A sound key from anything: one of SOUND_KEYS or '' (none kept — the alert is silent). */
export const cleanSound = (v) => (typeof v === 'string' && SOUND_KEYS.includes(v) ? v : '');

/** The sound of new alerts and the volume of this browser, cleaned. */
export function soundPref(store = globalThis.localStorage) {
  try {
    const raw = JSON.parse(store?.getItem(SOUND_PREF_KEY) || 'null');
    const k = cleanSound(raw?.k) || SOUND_DEFAULT.k;
    const v = Number(raw?.v);
    return { k, v: Number.isFinite(v) && v >= 0 && v <= 1 ? Math.round(v * 100) / 100 : SOUND_DEFAULT.v };
  } catch {
    return { ...SOUND_DEFAULT };
  }
}
export function setSoundPref(pref, store = globalThis.localStorage) {
  const k = cleanSound(pref?.k) || SOUND_DEFAULT.k;
  const v = Math.min(1, Math.max(0, Number(pref?.v)));
  try {
    store?.setItem(SOUND_PREF_KEY, JSON.stringify({ k, v: Number.isFinite(v) ? Math.round(v * 100) / 100 : SOUND_DEFAULT.v }));
  } catch {
    // a closed storage: the choice lives until the page is closed
  }
}

/** The sound a new alert is made with: the choice of this browser. */
export const newAlertSound = (store = globalThis.localStorage) => soundPref(store).k;

let player = null;
/**
 * Play a sound: `key` — the sound of the alert ('' — none: silence),
 * `volume` — 0…1 (the browser's choice when not given). Resolves to
 * true when it played. A page that has not been touched yet may stay silent:
 * browsers start sound only after the first press on the page.
 */
export function playSound(key = '', volume = null, Ctx) {
  const k = cleanSound(key);
  if (!k || k === 'none') return Promise.resolve(false);
  const v = volume === null ? soundPref().v : Math.min(1, Math.max(0, Number(volume) || 0));
  if (!(v > 0)) return Promise.resolve(false);
  player ||= import('./sounds-play.js').catch((e) => {
    player = null;
    throw e;
  });
  return player.then((m) => m.play(k, v, Ctx)).catch(() => false);
}
