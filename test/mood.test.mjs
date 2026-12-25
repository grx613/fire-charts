// Mentions and tone (features/mood.js) and the server of examples/mood.html.
// The answers of the API are made up. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import mood, { NAME, normMood, dayOf, alignMood, lastKnown, toneRuns } from '../src/features/mood.js';
import { assetfeed, createMoodServer } from '../examples/mood-server.mjs';

const DAY = 86_400_000;
const TODAY = Date.UTC(2026, 2, 12);
const date = (back) => new Date(TODAY - back * DAY).toISOString().slice(0, 10);
// Seven days that end the day before yesterday, oldest first; one day of tone is not known
const WEEK = [8, 7, 6, 5, 4, 3, 2];
const MENTIONS = [410, 395, 180, 160, 420, 0, 450].map((value, i) => ({ date: date(WEEK[i]), value }));
const TONE = [61, 58, 55, null, 47, 52, 66].map((value, i) => ({ date: date(WEEK[i]), value }));
// Daily candles up to today
const BARS = [9, 8, 7, 6, 5, 4, 3, 2, 1, 0].map((back) => ({ timestamp: TODAY - back * DAY }));

test('seven days go on their candles; today and yesterday stay empty', () => {
  const res = alignMood(BARS, normMood({ mentions: MENTIONS, tone: TONE }));
  assert.equal(res.filter((r) => r.date).length, 7);
  assert.deepEqual(res[0], {});
  assert.deepEqual(res[1], { date: date(8), mentions: 410, tone: 61 });
  assert.deepEqual(res[8], {});
  assert.deepEqual(res[9], {});
  assert.equal(lastKnown(res), 7);
});

test('null is not a zero: no value and a break in the tone line; a real zero stays', () => {
  const res = alignMood(BARS, normMood({ mentions: MENTIONS, tone: TONE }));
  assert.equal('tone' in res[4], false);
  assert.equal(res[6].mentions, 0);
  assert.deepEqual(toneRuns(res).map((run) => run.map((p) => p.tone)), [[61, 58, 55], [47, 52, 66]]);
  // the newest day with nothing known at all is not the one the legend shows
  const open = normMood({ mentions: [{ date: date(3), value: 5 }, { date: date(2), value: null }], tone: [{ date: date(2), value: null }] });
  assert.equal(lastKnown(alignMood(BARS, open)), 6);
});

test('the answer of the provider is checked', () => {
  for (const junk of [undefined, null, 0, 'text', {}, { mentions: 'no' }]) assert.equal(normMood(junk), null);
  assert.deepEqual(normMood({ mentions: [null, { date: 'x', value: 1 }, { date: date(2), value: '7' }, { date: date(2), value: -1 }], tone: [{ date: date(2), value: 101 }] }), {});
  assert.deepEqual(normMood({ mentions: [], tone: [] }), {});
});

test('a candle that opens before UTC midnight belongs to the next day; a replay hides unfinished days', () => {
  assert.equal(dayOf(Date.UTC(2026, 2, 9, 21)), '2026-03-10');
  assert.equal(dayOf(Date.UTC(2026, 2, 10, 4)), '2026-03-10');
  const days = normMood({ mentions: MENTIONS, tone: TONE });
  const res = alignMood(BARS, days, TODAY - 5 * DAY);
  assert.equal(res[3].date, date(6));
  assert.deepEqual(res[4], {});
});

// The part of the terminal the module uses (docs/FEATURES.md)
function terminal(provider, tf = '1d') {
  const handlers = {};
  const drawn = [];
  let def = null;
  let api = null;
  const cell = { st: { ref: 'BTCUSDT', tf, type: 'candle', inds: [{ n: NAME, p: [], main: false }] }, chart: { overrideIndicator: (o) => drawn.push(o.extendData) } };
  mood.setup({
    T: (s) => s,
    C: { TIMELESS_TYPES: ['renko'], LIMITS: { inds: 40 } },
    provider: () => provider,
    symbolInfo: async (ref) => ({ ref }),
    indicators: { register: (d) => (def = d) },
    theme: { color: (name, fallback) => fallback, alpha: (c) => c },
    on: (event, fn) => (handlers[event] = fn),
    pipe: (name, value) => value,
    cells: () => [cell],
    active: () => cell,
    save: () => {},
    applyIndicators: () => {},
    expose: (methods) => (api = methods),
  });
  const legend = (dataIndex) => {
    const indicator = { extendData: drawn.at(-1) };
    indicator.result = def.template.calc(BARS, indicator);
    // as the engine does: away from the chart — the last candle and no pane
    const crosshair = dataIndex === undefined ? { dataIndex: BARS.length - 1 } : { dataIndex, paneId: 'candle_pane' };
    return { indicator, tip: def.template.createTooltipDataSource({ indicator, crosshair }) };
  };
  return { cell, handlers, drawn, legend, api: () => api, def: () => def };
}
const texts = (tip) => tip.legends.map((l) => l.title.text + l.value.text.trim());
const settle = () => new Promise((r) => setTimeout(r, 0));

test('the pane: asks the provider once, fills the candles, the legend names the newest day', async () => {
  const asked = [];
  const t = terminal(async (req) => (asked.push(req), { mentions: MENTIONS, tone: TONE }));
  t.handlers['cell:ready'](t.cell);
  await settle();
  t.handlers['cell:data'](t.cell, { phase: 'tick' });
  await settle();
  assert.deepEqual(asked, [{ ref: 'BTCUSDT', info: { ref: 'BTCUSDT' } }]);
  const { indicator, tip } = t.legend();
  assert.equal(indicator.result[7].mentions, 450);
  assert.equal(tip.calcParamsText, ` · ${date(2)}`);
  assert.deepEqual(texts(tip), ['Mentions: 450', 'Tone 0–100: 66']);
  // under the crosshair: a day without tone, and today
  assert.deepEqual(texts(t.legend(4).tip), ['Mentions: 160', 'Tone 0–100: —']);
  assert.deepEqual(texts(t.legend(9).tip), ['Mentions: —', 'Tone 0–100: —']);
});

test('the pane: other intervals are not asked for; a failure and "no data" are said in the legend', async () => {
  let calls = 0;
  const hourly = terminal(async () => (calls++, null), '1h');
  hourly.handlers['cell:ready'](hourly.cell);
  await settle();
  assert.equal(calls, 0);
  assert.match(hourly.legend().tip.name, /daily candles only/);
  for (const [provider, note] of [[async () => null, /no data for this symbol/], [async () => { throw new Error('502'); }, /could not load/]]) {
    const t = terminal(provider);
    t.handlers['cell:ready'](t.cell);
    await settle();
    assert.match(t.legend().tip.name, note);
  }
});

test('the module stays off without a provider; show() adds the pane once', () => {
  let touched = false;
  mood.setup({ T: (s) => s, provider: () => null, indicators: { register: () => (touched = true) } });
  assert.equal(touched, false);
  const t = terminal(async () => null);
  t.cell.st.inds = [];
  assert.equal(t.api().mood.show(), true);
  assert.equal(t.api().mood.show(), true);
  assert.deepEqual(t.cell.st.inds, [{ n: 'MOOD', p: [], main: false }]);
});

const reply = (status, series) => ({ status, ok: status < 300, json: async () => ({ success: true, data: { series } }) });

test('server: asks for mentions and index over 7 days with the key in a header, keeps the answer', async () => {
  const calls = [];
  let time = 0;
  const source = assetfeed({ key: 'test-key', now: () => time, fetch: async (url, init) => (calls.push([url, init.headers.Authorization]), reply(200, url.includes('kind=index') ? TONE : MENTIONS)) });
  const got = await source('crypto', 'bitcoin');
  assert.deepEqual(got, { mentions: MENTIONS, tone: TONE });
  assert.deepEqual(calls, ['mentions', 'index'].map((kind) => [`https://api.assetfeed.com/api/v2/get_chart_data?class=crypto&identifier=bitcoin&kind=${kind}&days=7`, 'Bearer test-key']));
  await source('crypto', 'bitcoin');
  assert.equal(calls.length, 2);
  time = 12 * 3600_000 + 1;
  await source('crypto', 'bitcoin');
  assert.equal(calls.length, 4);
});

test('server: a kind without data is empty (422), no data at all is null, other answers fail', async () => {
  const only = assetfeed({ key: 'k', fetch: async (url) => (url.includes('kind=index') ? reply(422) : reply(200, MENTIONS)) });
  assert.deepEqual(await only('stock', 'AAPL'), { mentions: MENTIONS, tone: [] });
  assert.equal(await assetfeed({ key: 'k', fetch: async () => reply(422) })('stock', 'ZZZ'), null);
});

test('server: a refused request says what happened', async () => {
  // status and error code as the API sends them
  const cases = [
    [401, 'invalid_api_key', /rejected the API key/],
    [403, 'tier_restricted', /does not include that many days, use 7 or fewer/],
    [429, 'credits_exhausted', /no requests left for now/],
    [429, 'insufficient_credits', /no requests left for now/],
    [429, 'member_limit_reached', /no requests left for now/],
    [429, 'rate_limited', /too many requests for now/],
    [500, 'server_error', /HTTP 500/],
  ];
  for (const [status, code, message] of cases) {
    const fetch = async () => ({ status, ok: false, json: async () => ({ success: false, error: { code } }) });
    await assert.rejects(assetfeed({ key: 'k', fetch })('crypto', 'bitcoin'), message);
  }
});

test('server: days can be raised to a window the API has', async () => {
  const urls = [];
  await assetfeed({ key: 'k', days: '30', fetch: async (url) => (urls.push(url), reply(200, MENTIONS)) })('crypto', 'bitcoin');
  assert.equal(urls.every((url) => url.endsWith('&days=30')), true);
  assert.throws(() => assetfeed({ key: 'k', days: '45' }), /ASSETFEED_DAYS must be one of/);
});

test('the legend shows the reason a provider gives', async () => {
  const why = 'AssetFeed: this key has no requests left for now.';
  const t = terminal(async () => { throw Object.assign(new Error('502'), { userMessage: why }); });
  t.handlers['cell:ready'](t.cell);
  await settle();
  assert.match(t.legend().tip.name, /no requests left for now/);
});

test('server: /mood and the files of the example, nothing else, only for this machine', async (t) => {
  t.mock.method(console, 'error', () => {});
  const server = createMoodServer(async (cls, id) => {
    if (id === 'broken') throw new Error('AssetFeed: this key has no requests left for now.');
    return { mentions: MENTIONS, tone: TONE };
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const get = (path, host) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port: server.address().port, path, headers: host ? { host } : {}, agent: false }, (res) => {
          let body = '';
          res.on('data', (c) => (body += c));
          res.on('end', () => resolve([res.statusCode, body]));
        })
        .on('error', reject);
    });
  assert.deepEqual(await get('/mood?class=crypto&id=bitcoin'), [200, JSON.stringify({ mentions: MENTIONS, tone: TONE })]);
  assert.equal((await get('/mood?class=nope&id=bitcoin'))[0], 400);
  assert.equal((await get('/mood?class=crypto&id=a%20b'))[0], 400);
  const [status, body] = await get('/mood?class=crypto&id=broken');
  assert.equal(status, 502);
  assert.match(body, /no requests left/);
  assert.equal((await get('/examples/mood.html'))[0], 200);
  assert.equal((await get('/src/features/mood.js'))[0], 200);
  assert.equal((await get('/package.json'))[0], 404);
  assert.equal((await get('/examples/..%2fpackage.json'))[0], 404);
  assert.equal((await get('/mood?class=crypto&id=bitcoin', 'example.org'))[0], 403);
});
