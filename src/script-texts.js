// Fire Charts — the texts of "My indicators" kept apart from the state.
//
// A saved script used to live inside the state (state.x.scripts), and the
// state is sent to a backend whole on every change: so all the texts together
// were held to a little over 100 KB. A Pine Script is often longer than that
// alone (a third of the open scripts are over 20,000 characters, the longest
// near 250,000). So a text is a record of its own — in the browser (IndexedDB,
// one record per script) and, for a signed-in user, in the host's backend (the
// `scripts` provider, docs/API.md, "My indicators" → "Where the texts are
// kept") — and the state keeps only what it needs to know about it:
// { id, name, lang, at, size, h }.
//
// Here are the pure parts both the browser and a host's server use: the
// limits, the language and the fingerprint of a text, the check of a text
// against the limits, and two stores with one interface — IndexedDB and memory.
// No DOM, no chart engine.
import { LIMITS as FORMULA_LIMITS } from './script.js';
import { LIMITS as COMPAT_LIMITS } from './compat/errors.js';
import { detectLanguage } from './compat/detect.js';

/**
 * Limits of the texts kept apart.
 *   scripts — saved scripts of one user
 *   fcs     — characters in a formula-language script (the engine's own limit)
 *   compat  — characters in a Pine Script (the compatible engine's own limit)
 *   bytes   — UTF-8 bytes of one text, in any language (256 KB)
 *   total   — UTF-8 bytes of all the texts of one user together (4 MB)
 */
export const TEXT_LIMITS = Object.freeze({ scripts: 50, fcs: FORMULA_LIMITS.source, compat: COMPAT_LIMITS.source, bytes: 256 * 1024, total: 4 * 1024 * 1024 });
/** Languages of a text: the formula language and Pine Script (the compatible mode). */
export const TEXT_LANGS = Object.freeze(['fcs', 'compat']);
/** Script ids: 4–12 capital letters and digits. */
export const TEXT_ID = /^[A-Z0-9]{4,12}$/;
const HASH_OK = /^[0-9a-f]{16}$/;
export const okHash = (h) => typeof h === 'string' && HASH_OK.test(h);

/** Bytes of a string in UTF-8 (what a backend receives). */
export function utf8Size(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}
/** Script text as it is stored: \n line ends, no control characters except tab and line feed. */
export const cleanSource = (v) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '') : '');
/** The language of a text: 'compat' for Pine Script, 'fcs' for the formula language. */
export const textLang = (src) => (detectLanguage(src) === 'compat' ? 'compat' : 'fcs');
/** Characters a text of this language may have. */
export const charLimit = (lang) => (lang === 'compat' ? TEXT_LIMITS.compat : TEXT_LIMITS.fcs);

/**
 * A fingerprint of a text: tells "this copy is the version the state speaks
 * of" from "it is another one". Two 32-bit FNV-1a passes, 16 hex digits — an
 * identity check between the user's own devices, not a security hash.
 */
export function textHash(src) {
  const text = typeof src === 'string' ? src : '';
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c ^ (i & 0xff), 0x01000193) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/**
 * What is wrong with a clean text, or '': 'empty'; 'long' — more characters
 * than its language allows; 'big' — more than TEXT_LIMITS.bytes in UTF-8.
 */
export function textProblem(src, lang = textLang(src)) {
  if (typeof src !== 'string' || !src.trim()) return 'empty';
  if (src.length > charLimit(lang)) return 'long';
  if (src.length > TEXT_LIMITS.bytes / 3 && utf8Size(src) > TEXT_LIMITS.bytes) return 'big';
  return '';
}

/** A record of a store of texts: { id, src, lang, h, size, at }. The text must be clean. */
export const textRecord = (id, src, at) => ({ id, src, lang: textLang(src), h: textHash(src), size: utf8Size(src), at: Math.floor(Number(at) || 0) });

/** A record read from a store (or the network), checked and rebuilt — null when it is junk or over the limits. */
export function okRecord(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !TEXT_ID.test(raw.id) || typeof raw.src !== 'string') return null;
  const src = cleanSource(raw.src);
  if (src !== raw.src || textProblem(src)) return null;
  return textRecord(raw.id, src, Number.isFinite(raw.at) && raw.at > 0 ? raw.at : 0);
}

// A store of texts — the same interface for any place they live in:
//   all()        → Promise of every record [{ id, src, lang, h, size, at }]
//   put(records) → Promise, resolves once they are written, rejects otherwise
//   remove(ids)  → Promise
// A store that cannot work rejects; the module then keeps the texts in the state.

/** Texts in memory: a page that must not write anything (a shared chart), tests. */
export function memoryTexts(start = []) {
  const map = new Map();
  for (const r of start) {
    const ok = okRecord(r);
    if (ok) map.set(ok.id, ok);
  }
  return {
    all: async () => [...map.values()].map((r) => ({ ...r })),
    put: async (records) => {
      for (const r of records) map.set(r.id, { ...r });
    },
    remove: async (ids) => {
      for (const id of ids) map.delete(id);
    },
    size: () => map.size,
  };
}

const STORE = 'texts';
/**
 * Texts in the browser's IndexedDB: database `name`, one record per script.
 * IndexedDB and not localStorage: a browser reads the whole localStorage of a
 * site into memory before the first read on every page of the site, so
 * megabytes of scripts there would slow down pages that never show a chart;
 * and its quota is about 5 MB for the whole site. null when the browser has no
 * IndexedDB; a store that does not answer within `timeout` ms rejects.
 */
export function idbTexts(name, { idb = globalThis.indexedDB, timeout = 4000 } = {}) {
  if (!idb || typeof idb.open !== 'function' || typeof name !== 'string' || !name) return null;
  let opened = null;
  // Opens the database; one without the store of texts (made by an older page, an upgrade that
  // failed halfway) is opened once more with the next version, which creates the store
  const attempt = (version, timer, resolve, reject, again) => {
    let req;
    try {
      req = version ? idb.open(name, version) : idb.open(name);
    } catch (e) {
      clearTimeout(timer);
      reject(e);
      return;
    }
    req.onupgradeneeded = () => {
      try {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      } catch {
        // the open request fails then, and so does the store
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const next = (Number(db.version) || 1) + 1;
        db.close();
        if (again) return attempt(next, timer, resolve, reject, false);
        clearTimeout(timer);
        reject(new Error('indexedDB: no store'));
        return;
      }
      clearTimeout(timer);
      // Another tab upgrades the database: let it, and open again next time
      db.onversionchange = () => {
        db.close();
        opened = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      clearTimeout(timer);
      reject(req.error || new Error('indexedDB: open failed'));
    };
  };
  const open = () =>
    opened ||
    (opened = new Promise((resolve, reject) => {
      // A database another tab keeps open on an old version, a browser that never answers: give up
      const timer = setTimeout(() => reject(new Error('indexedDB: no answer')), timeout);
      attempt(0, timer, resolve, reject, true);
    }).catch((e) => {
      opened = null;
      throw e;
    }));
  const run = (mode, fn) =>
    open().then(
      (db) =>
        new Promise((resolve, reject) => {
          let tx;
          let req;
          try {
            tx = db.transaction(STORE, mode);
            req = fn(tx.objectStore(STORE));
          } catch (e) {
            reject(e);
            return;
          }
          tx.oncomplete = () => resolve(req && typeof req === 'object' && 'result' in req ? req.result : undefined);
          tx.onerror = () => reject(tx.error || new Error('indexedDB: write failed'));
          tx.onabort = () => reject(tx.error || new Error('indexedDB: aborted'));
        })
    );
  return {
    all: () => run('readonly', (s) => s.getAll()).then((list) => (Array.isArray(list) ? list.map(okRecord).filter(Boolean) : [])),
    put: (records) =>
      run('readwrite', (s) => {
        for (const r of records) s.put({ id: r.id, src: r.src, lang: r.lang, h: r.h, size: r.size, at: r.at });
      }).then(() => undefined),
    remove: (ids) =>
      run('readwrite', (s) => {
        for (const id of ids) s.delete(id);
      }).then(() => undefined),
  };
}
