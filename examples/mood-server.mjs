// The local server of examples/mood.html: serves the example and answers
// /mood with daily mentions and tone from AssetFeed
// (https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=fire-charts). The API key stays here — the page
// never sees it. No dependencies.
//
//   ASSETFEED_API_KEY=... node examples/mood-server.mjs
//   ASSETFEED_DAYS=30 asks for more than the 7 days of the default, if the key covers them.
//   http://localhost:8080/examples/mood.html
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const API = 'https://api.assetfeed.com/api/v2/get_chart_data';
const DAYS = 7;
/** The windows the API accepts. What a key may ask for depends on the key. */
export const DAY_CHOICES = [3, 7, 14, 30, 90, 180, 365];
// The figures are daily
const TTL = 12 * 60 * 60_000;
const CLASSES = ['crypto', 'stock', 'etf', 'forex', 'commodity'];
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };

/** What happened and what to do, for a request the API refused. */
async function refusal(res) {
  const code = await res.json().then((body) => body?.error?.code, () => undefined);
  if (res.status === 401) return 'AssetFeed rejected the API key. Check ASSETFEED_API_KEY.';
  if (code === 'tier_restricted') return 'AssetFeed: this key does not include that many days, use 7 or fewer (ASSETFEED_DAYS).';
  if (['credits_exhausted', 'insufficient_credits', 'member_limit_reached'].includes(code)) return 'AssetFeed: this key has no requests left for now.';
  if (res.status === 429) return 'AssetFeed: too many requests for now. Try again later.';
  return `AssetFeed request failed (HTTP ${res.status}).`;
}

/**
 * (class, identifier) → the answer of providers.mood: { mentions, tone }, or
 * null when AssetFeed has neither. An answer is kept for twelve hours.
 */
export function assetfeed({ key, days = DAYS, fetch = globalThis.fetch, now = Date.now }) {
  if (!DAY_CHOICES.includes(Number(days))) throw new Error(`ASSETFEED_DAYS must be one of ${DAY_CHOICES.join(', ')}.`);
  const kept = new Map();
  async function series(cls, identifier, kind) {
    const url = `${API}?${new URLSearchParams({ class: cls, identifier, kind, days: String(Number(days)) })}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
    if (res.status === 422) return []; // this asset has no data of this kind
    if (!res.ok) throw new Error(await refusal(res));
    const list = (await res.json())?.data?.series;
    if (!Array.isArray(list)) throw new Error('AssetFeed answer has no series');
    return list.map((p) => ({ date: p.date, value: p.value }));
  }
  return async (cls, identifier) => {
    const id = `${cls}/${identifier}`;
    const hit = kept.get(id);
    if (hit && now() - hit.at < TTL) return hit.answer;
    const mentions = await series(cls, identifier, 'mentions');
    const tone = await series(cls, identifier, 'index');
    const answer = mentions.length || tone.length ? { mentions, tone } : null;
    if (kept.size >= 500) kept.clear();
    kept.set(id, { at: now(), answer });
    return answer;
  };
}

export function createMoodServer(source) {
  return http.createServer(async (req, res) => {
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
      res.end(body);
    };
    // Only pages opened on this machine: another site cannot reach the server by a name of its own
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return send(403, 'forbidden', 'text/plain');
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/mood') {
        const cls = url.searchParams.get('class');
        const id = url.searchParams.get('id') || '';
        if (!CLASSES.includes(cls) || !/^[A-Za-z0-9.-]{1,40}$/.test(id)) return send(400, '{"error":"bad class or id"}');
        try {
          return send(200, JSON.stringify(await source(cls, id)));
        } catch (e) {
          console.error(e.message);
          // Messages that start with "AssetFeed" are written for the reader of the chart
          const why = e.message.startsWith('AssetFeed') ? e.message : 'could not load';
          return send(502, JSON.stringify({ error: why }));
        }
      }
      if (url.pathname === '/') {
        res.writeHead(302, { Location: '/examples/mood.html' });
        return res.end();
      }
      const file = path.join(ROOT, decodeURIComponent(url.pathname));
      const [top] = path.relative(ROOT, file).split(path.sep);
      if (!['examples', 'src', 'vendor'].includes(top) || !TYPES[path.extname(file)]) return send(404, 'not found', 'text/plain');
      return send(200, await readFile(file), TYPES[path.extname(file)]);
    } catch {
      return send(404, 'not found', 'text/plain');
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const key = process.env.ASSETFEED_API_KEY;
  if (!key) {
    console.error('Set ASSETFEED_API_KEY first (https://assetfeed.com/market-data/api?utm_source=github&utm_medium=pr&utm_campaign=integrations&utm_content=fire-charts).');
    process.exit(1);
  }
  const port = Number(process.env.PORT) || 8080;
  const source = assetfeed({ key, days: process.env.ASSETFEED_DAYS || DAYS });
  createMoodServer(source).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/examples/mood.html`));
}
