const test = require('node:test');
const assert = require('node:assert/strict');
const storage = require('../src/common/storage.js');
const game = require('../src/common/game.js');
const random = require('../src/common/random.js');
const fs = require('node:fs');
const vm = require('node:vm');

function pageWithPlatform(platform, timers = {}) {
  let script = fs.readFileSync(require.resolve('../src/pages/index/index.ux'), 'utf8').split('<script>')[1].split('</script>')[0];
  script = script.replace(/import game from '[^']+'/g, 'const game = deps.game')
    .replace(/import chart from '[^']+'/g, 'const chart = deps.chart')
    .replace(/import battles from '[^']+'/g, 'const battles = deps.battles')
    .replace(/import random from '[^']+'/g, 'const random = deps.random')
    .replace(/import storage from '[^']+'/g, 'const storage = deps.storage')
    .replace(/import platformStorage from '[^']+'/g, 'const platformStorage = deps.platform')
    .replace('export default {', 'module.exports = {');
  const context = { module: { exports: {} }, deps: { game, storage, platform, chart: require('../src/common/chart.js'), battles: require('../src/common/battles.js'), random: require('../src/common/random.js') }, setInterval: timers.setInterval || (() => 1), clearInterval: timers.clearInterval || (() => {}), Date: timers.Date || Date, console };
  vm.runInNewContext(script, context);
  const definition = context.module.exports;
  return Object.assign({}, definition.private, definition);
}

test('legacy records with missing or invalid dates restore as unknown and survive re-save', async () => {
  let raw = '';
  const adapter = storage.create(storage.velaBackend({ get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } }), game.validateSnapshot);
  const state = game.newGame({ seed: 1201, nowMs: 0 });
  state.accounts.sim.records = [
    { pair: 'EUR/USD', side: 'long', pnl: 0, liquidation: false },
    { pair: 'GBP/USD', side: 'short', pnl: 0, liquidation: false, date: 'not-a-date' },
    { pair: 'USD/JPY', side: 'long', pnl: 0, liquidation: false, date: '2026-11-13' }
  ];
  delete state.recordClockMs;
  raw = JSON.stringify({ version: 1, snapshot: state });
  const loaded = await adapter.load();
  assert.equal(loaded.ok, true);
  const migrated = game.restore(loaded.value);
  assert.deepEqual(migrated.accounts.sim.records.map((item) => item.date), [null, null, '2026-11-13']);
  assert.deepEqual(await adapter.save(migrated), { ok: true });
  assert.deepEqual(game.restore((await adapter.load()).value), migrated);
  const page = pageWithPlatform({ get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } });
  await page.onInit(); page.showRecords();
  assert.ok(page.recordItems.some((item) => item.label.includes('日期未知')));
});

test('missing transaction clock never fabricates a date from new-game time or legacy phase', () => {
  let state = game.open(game.newGame({ seed: 1202, nowMs: 1000000000000 }), 'long');
  const id = state.accounts.sim.positions[0].id;
  const closed = game.close(state, id);
  assert.equal(closed.accounts.sim.records[0].date, null);
  delete state.recordClockMs;
  state.accounts.sim.positions[0].warned = true;
  state.markets.sim.pairs['EUR/USD'].quote = state.accounts.sim.positions[0].entry * .95;
  const liquidated = game.checkRisk(state);
  assert.equal(liquidated.accounts.sim.records[0].date, null);
});

test('new games require explicit time and seed and never call the ambient clock or random', () => {
  const originalNow = Date.now; const originalRandom = Math.random;
  try {
    Date.now = () => { throw Error('ambient clock called'); };
    Math.random = () => { throw Error('ambient randomness called'); };
    assert.throws(() => game.newGame(), /Invalid time/);
    assert.throws(() => game.newGame({ nowMs: 1000 }), /seed/i);
    const state = game.newGame({ seed: 1203, nowMs: 1000 });
    assert.deepEqual(game.newGame({ seed: 1203, nowMs: 1000 }), state);
    assert.doesNotThrow(() => game.close(game.open(state, 'long')));
  } finally { Date.now = originalNow; Math.random = originalRandom; }
});

test('manual settlement uses injected local date identically after save and resume', async () => {
  let raw = '';
  const adapter = storage.create(storage.velaBackend({ get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } }), game.validateSnapshot);
  const state = game.open(game.newGame({ seed: 1101, nowMs: 0 }), 'long');
  const id = state.accounts.sim.positions[0].id;
  await adapter.save(state);
  const resumed = game.restore((await adapter.load()).value);
  const when = new Date(2026, 10, 13, 12).getTime();
  const first = game.close(state, id, when);
  const second = game.close(resumed, id, when);
  assert.equal(first.accounts.sim.records[0].date, '2026-11-13');
  assert.deepEqual(second, first);
  assert.equal(game.close(second, id, when), second);
  await adapter.save(second);
  assert.deepEqual((await adapter.load()).value, second);
});

test('risk liquidation uses injected local date identically after save and resume', async () => {
  let raw = '';
  const adapter = storage.create(storage.velaBackend({ get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } }), game.validateSnapshot);
  let state = game.open(game.newGame({ seed: 1102, nowMs: 0 }), 'long');
  const position = state.accounts.sim.positions[0];
  const market = state.markets.sim.pairs[position.pair];
  market.quote = position.entry * .95;
  market.history.at(-1).close = market.quote;
  market.history.at(-1).low = Math.min(market.history.at(-1).low, market.quote);
  state = game.checkRisk(state);
  await adapter.save(state);
  const resumed = game.restore((await adapter.load()).value);
  const when = new Date(2026, 10, 13, 12).getTime();
  const first = game.resolveRisk(state, { action: 'dismiss' }, when);
  const second = game.resolveRisk(resumed, { action: 'dismiss' }, when);
  assert.equal(first.accounts.sim.records[0].date, '2026-11-13');
  assert.equal(first.accounts.sim.records[0].liquidation, true);
  assert.deepEqual(second, first);
  await adapter.save(second);
  assert.deepEqual((await adapter.load()).value, second);
});

test('settlement rejects invalid injected clock values without changing state', () => {
  const state = game.open(game.newGame({ seed: 1103, nowMs: 0 }), 'long');
  const position = state.accounts.sim.positions[0];
  const before = JSON.stringify(state);
  for (const value of [NaN, Infinity, 8640000000000001]) {
    assert.throws(() => game.close(state, position.id, value));
    assert.throws(() => game.checkRisk(state, value));
    assert.throws(() => game.tick(state, 1500, () => .5, value));
    assert.throws(() => game.newGame({ seed: 1, nowMs: value }));
  }
  assert.equal(JSON.stringify(state), before);
});

test('page passes the current local clock to manual settlement and persists it', async () => {
  const instant = new Date(2021, 4, 6, 12).getTime();
  class Clock extends Date { static now() { return instant; } }
  let raw = '';
  const page = pageWithPlatform({ get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } }, { Date: Clock });
  await page.onInit();
  page.state = game.open(page.state, 'long'); page.sync(); page.closePosition();
  await page.storageAdapter.load();
  assert.equal(page.state.accounts.sim.records[0].date, '2021-05-06');
  assert.equal(JSON.parse(raw).snapshot.accounts.sim.records[0].date, '2021-05-06');
});

test('battle settlement records operation date rather than synthetic replay date', () => {
  let state = game.selectBattle(game.newGame({ seed: 1104, nowMs: 0 }), 'franc-2015');
  state = game.open(state, 'long');
  const id = state.accounts.battle.positions[0].id;
  state = game.close(state, id, new Date(2026, 10, 13, 12).getTime());
  assert.equal(state.accounts.battle.records[0].date, '2026-11-13');
});

test('foreground simulation liquidation records controller clock and legacy saves still restore', async () => {
  const instant = new Date(2021, 4, 6, 12).getTime();
  class Clock extends Date { static now() { return instant; } }
  let callback; let raw = '';
  const page = pageWithPlatform({ get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } },
    { Date: Clock, setInterval(fn) { callback = fn; return 1; }, clearInterval() {} });
  await page.onInit();
  page.state = game.open(page.state, 'long');
  const position = page.state.accounts.sim.positions[0];
  const market = page.state.markets.sim.pairs[position.pair];
  market.quote = position.entry * .95;
  market.history.at(-1).close = market.quote;
  market.history.at(-1).low = Math.min(market.history.at(-1).low, market.quote);
  position.warned = true;
  delete page.state.recordClockMs;
  assert.equal(game.validateSnapshot(page.state), true);
  page.onShow(); callback(); page.onDestroy();
  assert.equal(page.state.accounts.sim.records[0].date, '2021-05-06');
  assert.equal(page.state.accounts.sim.records[0].liquidation, true);
  await page.storageAdapter.load();
  assert.equal(JSON.parse(raw).snapshot.accounts.sim.records[0].date, '2021-05-06');
});

function exerciseGameplayHandlers(page) {
  const template = fs.readFileSync(require.resolve('../src/pages/index/index.ux'), 'utf8').split('<template>')[1].split('</template>')[0];
  const handlers = [...new Set([...template.matchAll(/\bon(?:click|change)="([\w]+)(?:\([^\"]*\))?"/g)].map((match) => match[1]))];
  for (const name of handlers.filter((item) => item !== 'retryLoad')) {
    assert.doesNotThrow(() => page[name]({ value: '10' }), `queued ${name} must be inert before load`);
  }
}

test('pending storage load blocks all gameplay handlers without mutation or writes', async () => {
  let finishRead; let writes = 0;
  const page = pageWithPlatform({ get({ success }) { finishRead = success; }, set({ success }) { writes++; success(); } });
  const init = page.onInit();
  await Promise.resolve();
  const controls = JSON.stringify([page.screen, page.orderMargin, page.loanAmount, page.repairAmount, page.confirmingReset]);
  exerciseGameplayHandlers(page);
  assert.equal(JSON.stringify([page.screen, page.orderMargin, page.loanAmount, page.repairAmount, page.confirmingReset]), controls);
  assert.equal(page.state, null);
  assert.equal(writes, 0);
  page.onDestroy(); finishRead(''); await init;
});

test('failed read blocks gameplay while preserving recoverable saved bytes', async () => {
  const raw = JSON.stringify({ version: 1, snapshot: game.open(game.newGame({ seed: 991, nowMs: 0 }), 'long') });
  let stored = raw; let writes = 0;
  const page = pageWithPlatform({ get({ fail }) { fail('read failed', 9); }, set({ value, success }) { writes++; stored = value; success(); } });
  await page.onInit();
  exerciseGameplayHandlers(page);
  assert.equal(page.state, null);
  assert.equal(stored, raw);
  assert.equal(writes, 0);
  assert.match(page.notice, /read failed/);
});

test('retry after read error restores one state and starts only one foreground timer', async () => {
  const saved = game.open(game.newGame({ seed: 992, nowMs: 0 }), 'long');
  const raw = JSON.stringify({ version: 1, snapshot: saved });
  let reads = 0; let intervals = 0;
  const page = pageWithPlatform({ get({ fail, success }) { if (++reads === 1) fail('temporary', 9); else success(raw); }, set({ success }) { success(); } },
    { setInterval() { intervals++; return intervals; }, clearInterval() { intervals--; } });
  await page.onInit(); page.onShow(); page.onShow();
  assert.equal(intervals, 0);
  assert.equal(typeof page.retryLoad, 'function');
  await Promise.all([page.retryLoad(), page.retryLoad()]);
  assert.equal(reads, 2);
  assert.equal(page.state.rng, saved.rng);
  assert.equal(page.state.accounts.sim.positions.length, 1);
  assert.equal(page.storageError, '');
  assert.equal(intervals, 1);
  page.onDestroy();
});

test('page restores saved progress before allowing ticks and saves subsequent state', async () => {
  const saved = game.open(game.newGame({ seed: 711, nowMs: 0 }), 'long');
  let raw = JSON.stringify({ version: 1, snapshot: saved });
  const platform = { get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } };
  const page = pageWithPlatform(platform);
  await page.onInit();
  assert.equal(page.state.accounts.sim.positions.length, 1);
  assert.equal(page.state.rng, saved.rng);
  page.closePosition();
  await page.storageAdapter.load();
  assert.equal(JSON.parse(raw).snapshot.accounts.sim.positions.length, 0);
});

test('foreground timer is singular, pauses while hidden, and uses resumed logical time', async () => {
  let callback; let count = 0; let now = 1000;
  class Clock extends Date { static now() { return now; } }
  const timers = { Date: Clock, setInterval(fn) { callback = fn; count++; return count; }, clearInterval() { count--; callback = null; } };
  const saved = game.newGame({ seed: 713, nowMs: 123 });
  const raw = JSON.stringify({ version: 1, snapshot: saved });
  const page = pageWithPlatform({ get({ success }) { success(raw); }, set({ success }) { success(); } }, timers);
  await page.onInit();
  page.onShow(); page.onShow();
  assert.equal(count, 1);
  callback();
  const expected = game.tick(saved, 1623);
  assert.equal(page.state.markets.sim.pairs['EUR/USD'].quote, expected.markets.sim.pairs['EUR/USD'].quote);
  page.onHide();
  assert.equal(count, 0);
  now += 100000;
  page.onShow();
  assert.equal(page.state.tickCount, 1);
  callback();
  const nextExpected = game.tick(expected, 3123);
  assert.equal(page.state.markets.sim.pairs['EUR/USD'].quote, nextExpected.markets.sim.pairs['EUR/USD'].quote);
  page.onDestroy();
  assert.equal(count, 0);
});

test('hide stops ticks but leaves already queued saves to finish without a second flush', async () => {
  let raw = ''; let held; let ready; let holding = false; let writes = 0; let active = 0; let callback;
  const platform = {
    get({ success }) { success(raw); },
    set(options) {
      writes++;
      if (holding) { held = options; ready(); }
      else { raw = options.value; options.success(); }
    }
  };
  const page = pageWithPlatform(platform, { setInterval(fn) { callback = fn; active++; return active; }, clearInterval() { active--; } });
  await page.onInit(); await page.storageAdapter.load();
  page.onShow(); page.onShow();
  assert.equal(active, 1);
  holding = true;
  const started = new Promise((resolve) => { ready = resolve; });
  callback();
  await started;
  const snapshot = JSON.stringify(page.state);
  const writesBeforeHide = writes;
  const staleCallback = callback;
  page.onHide(); page.onHide(); staleCallback();
  assert.equal(active, 0);
  assert.equal(JSON.stringify(page.state), snapshot);
  assert.equal(writes, writesBeforeHide);
  raw = held.value; held.success(); holding = false;
  assert.deepEqual((await page.storageAdapter.load()).value, page.state);
  for (let repeat = 0; repeat < 2; repeat++) {
    page.onShow(); page.onShow();
    assert.equal(active, 1);
    assert.equal(JSON.stringify(page.state), snapshot);
    page.onHide();
    assert.equal(active, 0);
  }
  page.onDestroy(); page.onShow();
  assert.equal(active, 0);
});

test('a queued timer callback cannot advance after hide or destroy', async () => {
  let callback;
  const timers = { setInterval(fn) { callback = fn; return 1; }, clearInterval() {} };
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } }, timers);
  await page.onInit();
  page.onShow();
  const queued = callback;
  page.onHide();
  const before = JSON.stringify(page.state);
  queued();
  assert.equal(JSON.stringify(page.state), before);
  page.onShow();
  const queuedAgain = callback;
  page.onDestroy();
  queuedAgain();
  assert.equal(JSON.stringify(page.state), before);
});

test('storage load finishing after destroy cannot create a game, write a save, or start a timer', async () => {
  let finishRead; let writes = 0; let intervals = 0;
  const platform = {
    get({ success }) { finishRead = success; },
    set({ success }) { writes++; success(); }
  };
  const page = pageWithPlatform(platform, { setInterval() { intervals++; return 1; }, clearInterval() { intervals--; } });
  const init = page.onInit();
  page.onShow();
  await Promise.resolve();
  page.onDestroy();
  finishRead('');
  await init;
  await Promise.resolve();
  assert.equal(page.state === null, true);
  assert.equal(writes, 0);
  assert.equal(intervals, 0);
});

test('twenty foreground callbacks accrue one interest day and preserve debt over restart', async () => {
  let callback; let raw = '';
  const platform = { get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } };
  const timers = { setInterval(fn) { callback = fn; return 1; }, clearInterval() {} };
  const page = pageWithPlatform(platform, timers);
  await page.onInit();
  page.state = game.borrow(page.state, 10000);
  page.sync();
  page.onShow();
  for (let i = 0; i < 20; i++) callback();
  assert.equal(page.state.accounts.sim.debt, 10001);
  page.onHide();
  await page.storageAdapter.load();
  const restarted = pageWithPlatform(platform, timers);
  await restarted.onInit();
  assert.equal(restarted.state.accounts.sim.debt, 10001);
  assert.equal(restarted.state.accounts.sim.debtTicks, 0);
  assert.equal(restarted.state.tickCount, 20);
});

test('pending risk survives hide, reload and repeated show without ticking or accruing debt', async () => {
  let callback; let timersActive = 0; let raw = '';
  const platform = { get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } };
  const timers = { setInterval(fn) { callback = fn; timersActive++; return timersActive; }, clearInterval() { timersActive--; } };
  const page = pageWithPlatform(platform, timers);
  await page.onInit();
  page.state = game.borrow(page.state, 10000);
  page.state = game.open(page.state, 'long');
  const position = page.state.accounts.sim.positions[0];
  const data = page.state.markets.sim.pairs[position.pair];
  data.history.at(-1).close = position.entry * .969;
  data.history.at(-1).low = Math.min(data.history.at(-1).low, data.history.at(-1).close);
  data.quote = data.history.at(-1).close;
  page.state = game.checkRisk(page.state);
  page.sync();
  await page.storageAdapter.load();
  page.onShow(); page.onShow();
  assert.equal(timersActive, 1);
  const before = JSON.stringify(page.state);
  for (let i = 0; i < 20; i++) callback();
  assert.equal(JSON.stringify(page.state), before);
  page.onHide();
  assert.equal(timersActive, 0);
  await page.storageAdapter.load();
  const restarted = pageWithPlatform(platform, timers);
  await restarted.onInit();
  assert.equal(JSON.stringify(restarted.state), before);
  restarted.onShow();
  assert.equal(timersActive, 1);
  callback();
  assert.equal(JSON.stringify(restarted.state), before);
  restarted.onDestroy();
  assert.equal(timersActive, 0);
});

test('page refuses to overwrite corrupt save and exposes an error', async () => {
  let writes = 0;
  const platform = { get({ success }) { success('{broken'); }, set({ success }) { writes++; success(); } };
  const page = pageWithPlatform(platform);
  await page.onInit();
  page.onShow();
  assert.equal(page.state, null);
  assert.equal(writes, 0);
  assert.ok(page.notice.length > 0);
});

test('storage read failure leaves the previous saved bytes untouched and cannot start a fresh timer', async () => {
  let raw = JSON.stringify({ version: 1, snapshot: game.open(game.newGame({ seed: 984, nowMs: 0 }), 'long') });
  const before = raw;
  let writes = 0; let intervals = 0;
  const platform = { get({ fail }) { fail('read error', 9); }, set({ value, success }) { writes++; raw = value; success(); } };
  const page = pageWithPlatform(platform, { setInterval() { intervals++; return intervals; }, clearInterval() { intervals--; } });
  await page.onInit();
  page.onShow();
  assert.equal(page.state, null);
  assert.equal(raw, before);
  assert.equal(writes, 0);
  assert.equal(intervals, 0);
  assert.match(page.notice, /read error/);
});

test('page reports native storage write failure rather than silently claiming a save', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ fail }) { fail('quota', 42); } });
  await page.onInit();
  await page.storageAdapter.load();
  await Promise.resolve();
  assert.match(page.storageError, /quota/);
  assert.equal(page.notice, page.storageError);
  assert.ok(page.state);
});

test('page order confirmation uses adjusted terms and permits another position', async () => {
  const platform = { get({ success }) { success(''); }, set({ success }) { success(); } };
  const page = pageWithPlatform(platform);
  await page.onInit();
  page.increaseMargin();
  page.increaseLeverage();
  page.openLong();
  assert.equal(page.state.accounts.sim.positions.length, 0);
  assert.match(page.orderSummary, /510/);
  page.confirmOrder();
  assert.equal(page.state.accounts.sim.positions[0].margin, 510);
  assert.equal(page.state.accounts.sim.positions[0].leverage, 21);
  page.openShort();
  page.confirmOrder();
  assert.equal(page.state.accounts.sim.positions.length, 2);
});

test('pair selection persists through order cancellation and confirmation displays exact fee and cash', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.nextPair();
  assert.equal(page.state.selectedPair, 'GBP/USD');
  const before = JSON.stringify(page.state);
  page.openLong();
  assert.match(page.orderSummary, /费用 \$1\.50/);
  assert.match(page.orderSummary, /现金 \$10000\.00/);
  page.cancelOrder();
  assert.equal(JSON.stringify(page.state), before);
  page.openLong(); page.confirmOrder();
  assert.equal(page.state.accounts.sim.positions[0].pair, 'GBP/USD');
  assert.equal(page.state.accounts.sim.cash, 9498.5);
  page.showPositions(); page.goHome();
  assert.equal(page.state.selectedPair, 'GBP/USD');
  page.onDestroy();
});

test('quote and entry use the pair precision even after the price crosses ten', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state.selectedPair = 'USD/JPY';
  const yen = page.state.markets.sim.pairs['USD/JPY'];
  yen.history.at(-1).close = 9.87654;
  yen.history.at(-1).low = 9.8;
  yen.quote = 9.87654;
  page.state = game.open(page.state, { pair: 'USD/JPY', side: 'long', margin: 10, leverage: 1 });
  page.sync();
  assert.equal(page.quote, '9.877');
  assert.equal(page.entry, '9.877');
  page.state.selectedPair = 'EUR/USD';
  const euro = page.state.markets.sim.pairs['EUR/USD'];
  euro.history.at(-1).close = 10.123456;
  euro.history.at(-1).high = 10.2;
  euro.quote = 10.123456;
  page.sync();
  assert.equal(page.quote, '10.12346');
});

test('restoring profitable manual trade history backfills its achievement', async () => {
  const saved = game.newGame({ seed: 712, nowMs: 0 });
  saved.accounts.battle.records.push({ pair: 'EUR/USD', side: 'long', pnl: 1, liquidation: false, date: '2026-11-11' });
  const raw = JSON.stringify({ version: 1, snapshot: saved });
  const page = pageWithPlatform({ get({ success }) { success(raw); }, set({ success }) { success(); } });
  await page.onInit();
  assert.equal(page.state.achievements['profitable-close'], true);
});

test('startup backfill excludes losing and liquidated trades and rejects invalid history', async () => {
  const state = game.newGame({ seed: 953, nowMs: 0 });
  state.accounts.sim.records = [
    { pair: 'EUR/USD', side: 'long', pnl: -1, liquidation: false, date: '2026-11-11' },
    { pair: 'GBP/USD', side: 'short', pnl: 1, liquidation: true, date: '2026-11-11' },
    { pair: 'EUR/USD', side: 'short', pnl: 0, profit: 200, liquidation: false, date: '2026-11-11' }
  ];
  const original = JSON.parse(JSON.stringify(state));
  const restored = game.restore(state);
  assert.equal(restored.achievements['profitable-close'], undefined);
  assert.deepEqual(state, original);
  const invalid = structuredClone(state);
  invalid.accounts.sim.records[0].pnl = NaN;
  assert.throws(() => game.restore(invalid));
  state.accounts.sim.records.push({ pair: 'EUR/USD', side: 'long', pnl: .01, liquidation: false, date: '2026-11-11' });
  const once = game.restore(state);
  assert.equal(once.achievements['profitable-close'], true);
  assert.deepEqual(game.restore(once), once);
});

test('page borrowing and repayment use virtual funds and keep challenge borrowing disabled', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.borrowCash();
  assert.equal(page.state.accounts.sim.debt, 1000);
  page.repayCash();
  assert.equal(page.state.accounts.sim.debt, 0);
  page.state = game.startChallenge(page.state, '2026-11-11', 714, 1);
  page.borrowCash();
  assert.equal(page.state.accounts.challenge.debt, 0);
});

test('page rejects repayment exceeding debt tolerance rather than silently repaying a smaller amount', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.changeLoanAmount({ value: '100' }); page.borrowCash();
  const before = JSON.stringify(page.state.accounts.sim);
  page.changeLoanAmount({ value: '100.01' }); page.repayCash();
  assert.equal(JSON.stringify(page.state.accounts.sim), before);
  assert.match(page.notice, /无法偿还/);
  page.changeLoanAmount({ value: '100.001' }); page.repayCash();
  assert.equal(page.state.accounts.sim.debt, 0);
});

test('risk interruption blocks mode changes and closing a position until risk is resolved', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.open(page.state, 'long');
  const p = page.state.accounts.sim.positions[0];
  page.state.markets.sim.pairs[p.pair].quote = p.entry * 0.95;
  page.state = game.checkRisk(page.state);
  page.sync();
  const pendingId = page.state.pendingRisk.positionId;
  page.selectMode();
  page.closePosition();
  assert.equal(page.state.mode, 'sim');
  assert.equal(page.state.pendingRisk.positionId, pendingId);
  assert.equal(page.state.accounts.sim.positions.length, 1);
  page.dismissRisk();
  assert.equal(page.state.pendingRisk, null);
  assert.equal(page.state.accounts.sim.positions.length, 0);
});

test('queued navigation and pair actions cannot alter interrupted screen or pair under risk', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.open(page.state, 'long');
  const p = page.state.accounts.sim.positions[0];
  const market = page.state.markets.sim.pairs[p.pair];
  market.history.at(-1).close = p.entry * .969;
  market.history.at(-1).low = Math.min(market.history.at(-1).low, market.history.at(-1).close);
  market.quote = market.history.at(-1).close;
  page.screen = 'tutorial';
  page.state = game.checkRisk(page.state);
  page.sync();
  const before = JSON.stringify(page.state);
  for (const action of ['nextPair', 'showPositions', 'showRecords', 'showTutorial', 'showAchievements', 'showSettings', 'goHome']) page[action]();
  assert.equal(page.screen, 'tutorial');
  assert.equal(JSON.stringify(page.state), before);
});

test('queued order and reset confirmations cannot replace the interrupted state under risk', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.open(page.state, 'long');
  const p = page.state.accounts.sim.positions[0];
  const market = page.state.markets.sim.pairs[p.pair];
  market.history.at(-1).close = p.entry * .969;
  market.history.at(-1).low = Math.min(market.history.at(-1).low, market.history.at(-1).close);
  market.quote = market.history.at(-1).close;
  page.state = game.checkRisk(page.state);
  page.screen = 'positions'; page.confirmingOrder = true; page.confirmingReset = true;
  page.sync();
  const before = JSON.stringify(page.state);
  page.confirmOrder(); page.cancelOrder(); page.confirmReset(); page.cancelReset();
  assert.equal(page.confirmingOrder, true);
  assert.equal(page.confirmingReset, true);
  assert.equal(page.screen, 'positions');
  assert.equal(JSON.stringify(page.state), before);
});

test('queued non-risk settings and input handlers cannot alter interrupted controls during risk', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.open(page.state, 'long');
  const p = page.state.accounts.sim.positions[0];
  const market = page.state.markets.sim.pairs[p.pair];
  market.history.at(-1).close = p.entry * .969;
  market.history.at(-1).low = Math.min(market.history.at(-1).low, market.history.at(-1).close);
  market.quote = market.history.at(-1).close;
  page.state = game.checkRisk(page.state); page.sync();
  const values = [page.orderMargin, page.orderLeverage, page.loanAmount, page.positionMarginAmount, page.battlePeriod, page.recordAscending];
  page.increaseMargin(); page.increaseLeverage(); page.changeLoanAmount({ value: '99' });
  page.changePositionMargin({ value: '99' }); page.setMonth(); page.toggleRecordSort();
  assert.deepEqual([page.orderMargin, page.orderLeverage, page.loanAmount, page.positionMarginAmount, page.battlePeriod, page.recordAscending], values);
});

test('risk from every page retains the interrupted view until sequential warnings are resolved', async () => {
  for (const screen of ['home', 'positions', 'positionDetail', 'records', 'tutorial', 'achievements', 'achievementDetail', 'settings', 'battlePicker', 'challengeLobby']) {
    const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
    await page.onInit();
    page.state = game.open(game.open(page.state, 'long'), 'long');
    const [first, second] = page.state.accounts.sim.positions;
    const market = page.state.markets.sim.pairs[first.pair];
    market.history.at(-1).close = first.entry * .969;
    market.history.at(-1).low = Math.min(market.history.at(-1).low, market.history.at(-1).close);
    market.quote = market.history.at(-1).close;
    page.screen = screen;
    page.state = game.checkRisk(page.state); page.sync();
    assert.equal(page.state.pendingRisk.positionId, first.id, screen);
    assert.equal(page.riskVisible, true, screen);
    page.dismissRisk();
    assert.equal(page.screen, screen);
    assert.equal(page.riskVisible, true);
    assert.equal(page.state.pendingRisk.positionId, second.id);
    page.repairCash();
    assert.equal(page.state.pendingRisk, null);
    assert.equal(page.riskVisible, false);
    assert.equal(page.screen, screen);
    page.onDestroy();
  }
});

test('risk borrowed repair works in simulation but cannot bypass challenge borrowing', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  for (const mode of ['sim', 'challenge']) {
    if (mode === 'challenge') page.state = game.startChallenge(page.state, '2026-11-13', 1250, 1);
    page.state = game.open(page.state, 'long');
    const position = page.state.accounts[mode].positions.at(-1);
    const market = page.state.markets[mode === 'sim' ? 'sim' : 'challengeSim'].pairs[position.pair];
    market.history.at(-1).close = position.entry * .969;
    market.history.at(-1).low = Math.min(market.history.at(-1).low, market.history.at(-1).close);
    market.quote = market.history.at(-1).close;
    page.state = game.checkRisk(page.state); page.sync();
    const before = JSON.stringify(page.state);
    page.repairBorrow();
    if (mode === 'sim') {
      assert.ok(page.state.accounts.sim.debt > 0);
      assert.equal(page.state.pendingRisk, null);
    } else {
      assert.equal(JSON.stringify(page.state), before);
      assert.equal(page.state.accounts.challenge.debt, 0);
      assert.equal(page.riskVisible, true);
      assert.match(page.notice, /修复失败/);
    }
  }
  page.onDestroy();
});

test('risk repair accepts a user-adjusted amount instead of forcing the suggestion', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.open(page.state, 'long');
  const p = page.state.accounts.sim.positions[0];
  const pair = page.state.markets.sim.pairs[p.pair];
  const bar = pair.history[pair.history.length - 1];
  bar.close = p.entry * 0.969;
  bar.low = Math.min(bar.low, bar.close);
  pair.quote = bar.close;
  page.state = game.checkRisk(page.state);
  page.sync();
  const suggested = Number(page.suggestedAmount);
  page.increaseRepair();
  page.repairCash();
  assert.equal(page.state.accounts.sim.positions[0].margin, 500 + suggested + 1);
  assert.equal(page.state.pendingRisk, null);
});

test('numeric amount fields allow precise cash repair and repayment and reject invalid entry', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.changeLoanAmount({ value: '5000.25' });
  page.borrowCash();
  assert.equal(page.state.accounts.sim.debt, 5000.25);
  page.changeLoanAmount({ value: '0.01' });
  page.repayCash();
  assert.equal(page.state.accounts.sim.debt, 5000.24);
  page.changeLoanAmount({ value: 'not a number' });
  assert.equal(page.loanAmount, .01);
  page.state = game.open(page.state, 'long');
  const p = page.state.accounts.sim.positions[0];
  page.state.markets.sim.pairs[p.pair].quote = p.entry * .969;
  page.state = game.checkRisk(page.state);
  page.sync();
  page.changeRepairAmount({ value: '100.50' });
  page.repairCash();
  assert.equal(page.state.accounts.sim.positions[0].margin, 600.5);
});

test('resetting battle opens the event picker and selecting an event starts its first row', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.selectBattle(page.state, 'brexit-2016');
  page.sync();
  page.askReset();
  page.confirmReset();
  assert.equal(page.screen, 'battlePicker');
  assert.equal(page.state.battle.selectedId, '');
  page.pickFranc();
  assert.equal(page.state.battle.selectedId, 'franc-2015');
  assert.equal(page.state.battle.index, 0);
  assert.equal(page.screen, 'home');
});

test('battle picker restarts the chosen event rather than resuming its previous cursor', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.selectBattle(page.state, 'franc-2015');
  page.state = game.seekBattle(page.state, 45);
  page.sync();
  assert.equal(page.state.battle.shownNews.length, 3);
  page.nextBattle(); page.pickFranc();
  assert.equal(page.screen, 'home');
  assert.equal(page.state.battle.index, 0);
  assert.deepEqual(page.state.battle.shownNews, []);
  assert.equal(page.state.accounts.battle.positions.length, 0);
});

test('each battle picker action opens its named event at the first row', async () => {
  for (const [action, id] of [['pickFranc', 'franc-2015'], ['pickBrexit', 'brexit-2016'], ['pickEuro', 'euro-2022'], ['pickYen', 'yen-2022']]) {
    const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
    await page.onInit();
    const sim = JSON.stringify(page.state.accounts.sim);
    page.nextBattle();
    assert.equal(page.screen, 'battlePicker');
    page[action]();
    assert.equal(page.screen, 'home');
    assert.equal(page.state.battle.selectedId, id);
    assert.equal(page.state.battle.index, 0);
    assert.equal(JSON.stringify(page.state.accounts.sim), sim);
    page.onDestroy();
  }
});

test('active challenge reset is refused at page entry without changing attempts or other accounts', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.startChallenge(page.state, '2026-11-13', 1251, 1);
  page.sync();
  const before = JSON.stringify(page.state);
  page.askReset(); page.confirmReset();
  assert.equal(page.confirmingReset, false);
  assert.equal(JSON.stringify(page.state), before);
  assert.match(page.notice, /不能重置/);
  page.onDestroy();
});

test('battle playback is explicitly controlled, seeks without next-day achievements and changes chart period', async () => {
  let callback;
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } },
    { setInterval(fn) { callback = fn; return 1; }, clearInterval() {} });
  await page.onInit();
  page.state = game.selectBattle(page.state, 'franc-2015');
  page.sync();
  page.onShow();
  callback();
  assert.equal(page.state.battle.index, 0);
  page.seekForward();
  assert.equal(page.state.battle.index, 7);
  page.seekBackward();
  assert.equal(page.state.battle.index, 0);
  page.setWeek();
  assert.equal(page.battlePeriod, 'week');
  page.togglePlayback();
  callback();
  assert.equal(page.state.battle.index, 1);
  page.togglePlayback();
  callback();
  assert.equal(page.state.battle.index, 1);
  page.onDestroy();
});

test('mode cycle returns to the previously selected battle with its open position and cursor intact', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.selectBattle(page.state, 'brexit-2016');
  page.state = game.seekBattle(page.state, 12);
  page.state = game.open(page.state, { pair: 'GBP/USD', side: 'short', margin: 100, leverage: 1 });
  const before = JSON.parse(JSON.stringify(page.state.accounts.battle));
  page.state = game.startChallenge(page.state, '2026-11-12', 981, 1);
  page.sync();
  page.selectMode();
  assert.equal(page.state.mode, 'battle');
  assert.equal(page.state.battle.selectedId, 'brexit-2016');
  assert.equal(page.state.battle.index, 12);
  assert.deepEqual(page.state.accounts.battle, before);
});

test('playing and paused replay resume with period, cursor and seen news while hidden time never advances', async () => {
  let raw = ''; let callback;
  const platform = { get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } };
  const timers = { setInterval(fn) { callback = fn; return 1; }, clearInterval() {} };
  const page = pageWithPlatform(platform, timers);
  await page.onInit();
  page.state = game.selectBattle(page.state, 'franc-2015');
  page.state = game.seekBattle(page.state, 45);
  page.sync(); page.setWeek(); page.togglePlayback();
  await page.storageAdapter.load();
  const restored = pageWithPlatform(platform, timers);
  await restored.onInit();
  assert.equal(restored.playbackActive, true);
  assert.equal(restored.battlePeriod, 'week');
  assert.equal(restored.state.battle.index, 45);
  assert.equal(restored.state.battle.shownNews.length, 3);
  restored.onShow(); callback();
  assert.equal(restored.state.battle.index, 46);
  restored.togglePlayback();
  await restored.storageAdapter.load();
  restored.onDestroy();
  const paused = pageWithPlatform(platform, timers);
  await paused.onInit();
  assert.equal(paused.playbackActive, false);
  assert.equal(paused.battlePeriod, 'week');
  assert.equal(paused.state.battle.index, 46);
  paused.onShow(); callback();
  assert.equal(paused.state.battle.index, 46);
  paused.onDestroy();
});

test('foreground battle updates both simulation markets while paused without advancing replay or battle loss time', async () => {
  let callback;
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } },
    { setInterval(fn) { callback = fn; return 1; }, clearInterval() {} });
  await page.onInit();
  page.state = game.selectBattle(page.state, 'franc-2015');
  page.state = game.open(page.state, 'long');
  const before = JSON.parse(JSON.stringify(page.state));
  page.onShow();
  callback();
  assert.equal(page.state.battle.index, 0);
  assert.equal(page.state.tickCount, before.tickCount + 1);
  for (const name of ['sim', 'challengeSim']) assert.notEqual(page.state.markets[name].pairs['EUR/USD'].quote, before.markets[name].pairs['EUR/USD'].quote);
  assert.equal(page.state.accounts.battle.positions[0].losingMs, 0);
  assert.equal(page.state.newsCountdown, before.newsCountdown);
  page.onDestroy();
});

test('battle position input seeks to an exact row and exposes event news after the seek', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.selectBattle(page.state, 'franc-2015');
  page.sync();
  page.changeBattleIndex({ value: '45' });
  page.seekBattleIndex();
  assert.equal(page.state.battle.index, 45);
  assert.equal(page.battleDate, '2015-01-15');
  assert.match(page.battleNews, /2015-01-15/);
  assert.equal(page.state.achievements['franc-date'], undefined);
  page.changeBattleIndex({ value: 'bad' });
  assert.equal(page.battleTarget, 45);
});

test('replay index input selects every daily row and rejects invalid changes without mutation', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.selectBattle(page.state, 'franc-2015'); page.sync();
  const rows = page.state.battle.rows;
  assert.equal(page.battleLastIndex, rows.length - 1);
  for (let index = 0; index < rows.length; index++) {
    page.changeBattleIndex({ value: String(index) }); page.seekBattleIndex();
    assert.equal(page.state.battle.index, index);
    assert.equal(page.battleDate, rows[index].date);
    if (rows[index].date === '2015-01-15') assert.match(page.battleNews, /2015-01-15/);
  }
  const before = JSON.stringify(page.state);
  const target = page.battleTarget;
  for (const value of ['', '-1', String(rows.length), '1.5', 'bad', 'Infinity']) {
    page.changeBattleIndex({ value });
    assert.equal(page.battleTarget, target, value);
    assert.equal(JSON.stringify(page.state), before, value);
  }
  page.onDestroy();
});

test('risk interrupt stops battle autoplay even when raised outside its timer', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.selectBattle(page.state, 'franc-2015');
  page.state = game.open(page.state, 'long');
  page.togglePlayback();
  page.state.accounts.battle.positions[0].entry *= 1.04;
  page.state = game.checkRisk(page.state);
  page.sync();
  assert.ok(page.state.pendingRisk);
  assert.equal(page.playbackActive, false);
});

test('risk-interrupted battle restores paused playback and retains warning and row', async () => {
  let raw = '';
  const platform = { get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } };
  const page = pageWithPlatform(platform);
  await page.onInit();
  page.state = game.selectBattle(page.state, 'franc-2015');
  page.state = game.seekBattle(page.state, 20);
  page.state = game.open(page.state, 'long');
  page.sync(); page.setMonth(); page.togglePlayback();
  page.state.accounts.battle.positions[0].entry *= 1.04;
  page.state = game.checkRisk(page.state);
  page.sync();
  await page.storageAdapter.load();
  const restarted = pageWithPlatform(platform);
  await restarted.onInit();
  assert.equal(restarted.playbackActive, false);
  assert.equal(restarted.battlePeriod, 'month');
  assert.equal(restarted.state.battle.index, 20);
  assert.equal(restarted.state.pendingRisk.positionId, page.state.pendingRisk.positionId);
});

test('autoplay stops at last battle row and never moves past the end', async () => {
  let callback;
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } },
    { setInterval(fn) { callback = fn; return 1; }, clearInterval() {} });
  await page.onInit();
  page.state = game.selectBattle(page.state, 'brexit-2016');
  page.state = game.seekBattle(page.state, page.state.battle.rows.length - 2);
  page.sync();
  page.togglePlayback();
  page.onShow();
  callback();
  assert.equal(page.state.battle.index, page.state.battle.rows.length - 1);
  assert.equal(page.playbackActive, false);
  callback();
  assert.equal(page.state.battle.index, page.state.battle.rows.length - 1);
  page.onDestroy();
});

test('challenge attempt date uses local calendar instead of UTC', async () => {
  class Clock extends Date {
    static now() { return Date.UTC(2026, 10, 10, 23); }
    getFullYear() { return 2026; }
    getMonth() { return 10; }
    getDate() { return 11; }
  }
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } }, { Date: Clock });
  await page.onInit();
  page.selectMode(); page.startChallenge();
  assert.equal(page.state.challenge.dateKey, '2026-11-11');
});

test('W39 challenge lobby only starts or resumes on explicit action', async () => {
  class Clock extends Date { static now() { return new Date(2026, 10, 11, 12).getTime(); } }
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } }, { Date: Clock });
  await page.onInit();
  const markets = JSON.stringify(page.state.markets);
  const accounts = JSON.stringify(page.state.accounts);
  const rng = page.state.rng;
  page.selectMode();
  assert.equal(page.state.mode, 'challenge');
  assert.equal(page.screen, 'challengeLobby');
  assert.equal(page.state.challenge.attempts, 0);
  assert.equal(page.state.challenge.active, false);
  assert.equal(JSON.stringify(page.state.markets), markets);
  assert.equal(JSON.stringify(page.state.accounts), accounts);
  assert.equal(page.state.rng, rng);
  page.sync(); page.sync();
  assert.equal(page.state.challenge.attempts, 0);
  page.selectMode(); page.selectMode(); page.selectMode();
  assert.equal(page.screen, 'challengeLobby');
  assert.equal(page.state.challenge.attempts, 0);
  assert.equal(JSON.stringify(page.state.markets), markets);
  assert.equal(JSON.stringify(page.state.accounts), accounts);
  assert.equal(page.state.rng, rng);
  page.startChallenge();
  assert.equal(page.screen, 'home');
  assert.equal(page.state.challenge.attempts, 1);
  page.state = game.open(page.state, 'long'); page.sync();
  const active = JSON.stringify({ rng: page.state.rng, accounts: page.state.accounts, markets: page.state.markets, challenge: page.state.challenge });
  page.selectMode(); page.selectMode(); page.selectMode();
  assert.equal(page.screen, 'challengeLobby');
  assert.equal(page.state.challenge.attempts, 1);
  page.startChallenge();
  assert.equal(JSON.stringify({ rng: page.state.rng, accounts: page.state.accounts, markets: page.state.markets, challenge: page.state.challenge }), active);
  for (let attempt = 2; attempt <= 3; attempt++) {
    page.retireChallenge(); page.startChallenge();
    assert.equal(page.state.challenge.attempts, attempt);
  }
  page.retireChallenge();
  const exhausted = JSON.stringify(page.state);
  page.startChallenge();
  assert.equal(JSON.stringify(page.state), exhausted);
  assert.match(page.notice, /次数已用完/);
  page.onDestroy();
});

test('W39 challenge retirement records local settlement date but groups result by start date', async () => {
  let now = new Date(2026, 10, 11, 23, 59).getTime();
  class Clock extends Date { static now() { return now; } }
  let raw = '';
  const platform = { get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } };
  const page = pageWithPlatform(platform, { Date: Clock });
  await page.onInit();
  page.startChallenge();
  page.state = game.open(page.state, 'long'); page.sync();
  now = new Date(2026, 10, 12, 0, 1).getTime();
  page.retireChallenge();
  assert.equal(page.state.accounts.challenge.records[0].date, '2026-11-12');
  assert.equal(page.state.challenge.results[0].date, '2026-11-11');
  assert.equal(page.state.challenge.dateKey, '2026-11-11');
  assert.equal(page.state.challenge.attempts, 1);
  await page.storageAdapter.load();
  const resumed = pageWithPlatform(platform, { Date: Clock });
  await resumed.onInit();
  const before = JSON.stringify(resumed.state);
  resumed.retireChallenge();
  assert.equal(JSON.stringify(resumed.state), before);
  page.onDestroy(); resumed.onDestroy();
});

test('challenge attempts reset when local timezone date changes at the same instant', async () => {
  let day = 11;
  class Clock extends Date {
    static now() { return Date.UTC(2026, 10, 10, 23); }
    getFullYear() { return 2026; }
    getMonth() { return 10; }
    getDate() { return day; }
  }
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } }, { Date: Clock });
  await page.onInit();
  page.startChallenge(); page.retireChallenge(); page.startChallenge(); page.retireChallenge();
  assert.equal(page.state.challenge.attempts, 2);
  day = 10;
  page.startChallenge();
  assert.equal(page.state.challenge.dateKey, '2026-11-10');
  assert.equal(page.state.challenge.attempts, 1);
  assert.equal(page.state.challenge.active, true);
  assert.equal(page.state.challenge.results.length, 2);
});

test('challenge screen can start another attempt after retirement and shows remaining attempts', async () => {
  class Clock extends Date { static now() { return new Date('2026-11-11T12:00:00').getTime(); } }
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } }, { Date: Clock });
  await page.onInit();
  page.startChallenge();
  assert.equal(page.state.challenge.attempts, 1);
  assert.equal(page.challengeAttempts, 1);
  page.retireChallenge();
  page.startChallenge();
  assert.equal(page.state.challenge.attempts, 2);
  assert.equal(page.state.challenge.active, true);
  assert.equal(page.challengeAttempts, 2);
});

test('resuming an active same-day challenge does not request a fresh seed or consume an attempt', async () => {
  class Clock extends Date { static now() { return new Date('2026-11-11T12:00:00').getTime(); } }
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } }, { Date: Clock });
  await page.onInit();
  page.state = game.startChallenge(page.state, '2026-11-11', 932, 1);
  page.state = game.open(page.state, 'long');
  page.state = { ...page.state, mode: 'sim' };
  const before = JSON.parse(JSON.stringify(page.state));
  const random = require('../src/common/random.js');
  const original = random.freshSeed;
  let seeds = 0;
  try {
    random.freshSeed = () => { seeds++; return 933; };
    page.startChallenge();
    assert.equal(seeds, 0);
    assert.equal(page.state.challenge.attempts, 1);
    assert.equal(page.state.rng, before.rng);
    assert.deepEqual(page.state.markets, before.markets);
    assert.deepEqual(page.state.accounts, before.accounts);
  } finally { random.freshSeed = original; }
});

test('exhausted challenge does not request another new-run seed', async () => {
  class Clock extends Date { static now() { return new Date('2026-11-11T12:00:00').getTime(); } }
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } }, { Date: Clock });
  await page.onInit();
  page.state.challenge.dateKey = '2026-11-11';
  page.state.challenge.attempts = 3;
  const random = require('../src/common/random.js');
  const original = random.freshSeed;
  let calls = 0;
  try {
    random.freshSeed = () => { calls++; return 1; };
    page.startChallenge();
    assert.equal(calls, 0);
    assert.equal(page.state.challenge.attempts, 3);
  } finally { random.freshSeed = original; }
});

test('records screen exposes individual local challenge outcomes without changing game state', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.startChallenge(page.state, '2026-11-11', 717, 1);
  page.state = game.retireChallenge(page.state, '2026-11-11');
  const before = JSON.stringify(page.state);
  page.showRecords();
  assert.equal(page.screen, 'records');
  assert.match(page.screenBody, /2026-11-11/);
  assert.match(page.screenBody, /0\.00/);
  page.goHome();
  assert.equal(JSON.stringify(page.state), before);
});

test('loaded active challenge survives same-session midnight mode changes without reseeding or consuming an attempt', async () => {
  let now = new Date(2026, 10, 11, 23, 59).getTime();
  class Clock extends Date { static now() { return now; } }
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } }, { Date: Clock });
  await page.onInit();
  page.startChallenge();
  page.state = game.open(page.state, 'long');
  page.state.accounts.challenge.debt = 0;
  page.sync();
  page.state.challenge.attempts = 3;
  page.state.accounts.challenge.positions[0].entry = 1;
  page.state.markets.challengeSim.pairs['EUR/USD'].quote = 1.01;
  const before = structuredClone({ rng: page.state.rng, tickCount: page.state.tickCount, timePhase: page.state.timePhase,
    recordClockMs: page.state.recordClockMs, challenge: page.state.challenge, challengeAccount: page.state.accounts.challenge,
    challengeMarket: page.state.markets.challengeSim, pendingRisk: page.state.pendingRisk, achievements: page.state.achievements });
  let seedCalls = 0;
  const seed = random.freshSeed;
  try {
    random.freshSeed = () => { seedCalls++; return 999; };
    page.selectMode(); page.selectMode();
    assert.equal(page.state.mode, 'sim');
    now = new Date(2026, 10, 12, 0, 1).getTime();
    page.selectMode();
    assert.equal(page.state.mode, 'challenge');
    page.startChallenge();
    assert.deepEqual({ rng: page.state.rng, tickCount: page.state.tickCount, timePhase: page.state.timePhase,
      recordClockMs: page.state.recordClockMs, challenge: page.state.challenge, challengeAccount: page.state.accounts.challenge,
      challengeMarket: page.state.markets.challengeSim, pendingRisk: page.state.pendingRisk, achievements: page.state.achievements }, before);
    assert.equal(seedCalls, 0);
    page.onHide(); page.onShow(); page.onShow();
    assert.deepEqual({ rng: page.state.rng, tickCount: page.state.tickCount, timePhase: page.state.timePhase,
      recordClockMs: page.state.recordClockMs, challenge: page.state.challenge, challengeAccount: page.state.accounts.challenge,
      challengeMarket: page.state.markets.challengeSim, pendingRisk: page.state.pendingRisk, achievements: page.state.achievements }, before);
    assert.equal(seedCalls, 0);
  } finally { random.freshSeed = seed; page.onDestroy(); }
});

test('cold mismatched challenge expiry clears only its account and pending risk without settlement or collateral mutation', async () => {
  const original = new Date(2026, 10, 11, 12).getTime();
  let now = new Date(2026, 10, 12, 0, 1).getTime();
  class Clock extends Date { static now() { return now; } }
  let saved = game.startChallenge(game.newGame({ seed: 1401, nowMs: original }), '2026-11-11', 1402, original);
  saved = game.open(saved, 'long');
  const position = saved.accounts.challenge.positions[0];
  saved.markets.challengeSim.pairs[position.pair].quote = position.entry * .969;
  saved.markets.challengeSim.pairs[position.pair].history.at(-1).close = position.entry * .969;
  saved.markets.challengeSim.pairs[position.pair].history.at(-1).low = position.entry * .969;
  saved = game.checkRisk(saved);
  assert.ok(saved.pendingRisk);
  saved.challenge.results.push({ date: '2026-11-10', profit: 12, score: 0 });
  saved.achievements['keep-achievement'] = true;
  saved.accounts.sim.cash = 8765;
  const simBefore = structuredClone(saved.accounts.sim);
  const marketBefore = structuredClone(saved.markets.sim);
  const challengeMarketBefore = structuredClone(saved.markets.challengeSim);
  let raw = JSON.stringify({ version: 1, snapshot: saved });
  const page = pageWithPlatform({ get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } }, { Date: Clock });
  await page.onInit();
  assert.equal(page.state.challenge.dateKey, '2026-11-12');
  assert.equal(page.state.challenge.attempts, 0);
  assert.equal(page.state.challenge.active, false);
  assert.deepEqual(page.state.accounts.challenge, { cash: 10000, positions: [], records: [], debt: 0, principal: 0, rate: 0, debtTicks: 0 });
  assert.equal(page.state.pendingRisk, null);
  assert.deepEqual(page.state.challenge.results, saved.challenge.results);
  assert.deepEqual(page.state.accounts.sim, simBefore);
  assert.deepEqual(page.state.markets.sim, marketBefore);
  assert.deepEqual(page.state.markets.challengeSim, challengeMarketBefore);
  assert.equal(page.state.achievements['keep-achievement'], true);
  assert.equal(game.validateSnapshot(page.state), true);
  assert.equal(page.state.accounts.challenge.records.length, 0);
  page.startChallenge();
  assert.equal(page.state.challenge.attempts, 1);
  assert.equal(page.state.challenge.active, true);
  page.onDestroy();
});

test('cold mismatched challenge without a risk interruption expires cleanly and permits only an explicit start', async () => {
  const old = new Date(2026, 10, 11, 12).getTime();
  class Clock extends Date { static now() { return new Date(2026, 10, 12, 0, 1).getTime(); } }
  let saved = game.startChallenge(game.newGame({ seed: 1451, nowMs: old }), '2026-11-11', 1452, old);
  saved = game.open(saved, 'long');
  const raw = JSON.stringify({ version: 1, snapshot: saved });
  const page = pageWithPlatform({ get({ success }) { success(raw); }, set({ success }) { success(); } }, { Date: Clock });
  await page.onInit();
  assert.equal(page.state.challenge.dateKey, '2026-11-12');
  assert.equal(page.state.challenge.attempts, 0);
  assert.equal(page.state.challenge.active, false);
  assert.equal(page.state.pendingRisk, null);
  assert.deepEqual(page.state.accounts.challenge.positions, []);
  assert.equal(page.state.challenge.results.length, 0);
  assert.equal(game.validateSnapshot(page.state), true);
  page.sync(); page.selectMode(); page.selectMode(); page.selectMode();
  assert.equal(page.state.challenge.attempts, 0);
  assert.equal(page.state.challenge.active, false);
  page.startChallenge();
  assert.equal(page.state.challenge.attempts, 1);
  assert.equal(page.state.challenge.active, true);
  page.onDestroy();
});

test('cold expiry preserves a valid unrelated-mode pending risk and same-date cold restore preserves challenge state', async () => {
  const old = new Date(2026, 10, 11, 12).getTime();
  let now = new Date(2026, 10, 12, 12).getTime();
  class Clock extends Date { static now() { return now; } }
  let stale = game.startChallenge(game.newGame({ seed: 1411, nowMs: old }), '2026-11-11', 1412, old);
  stale = game.open(stale, 'long');
  stale = { ...stale, mode: 'sim' };
  stale.accounts.sim.positions.push({ ...stale.accounts.challenge.positions[0], id: 50001 });
  stale.accounts.sim.positions[0].warned = true;
  stale.pendingRisk = { positionId: 50001, ratio: .6, suggestedAmount: 1, dismissed: false };
  const page = pageWithPlatform({ get({ success }) { success(JSON.stringify({ version: 1, snapshot: stale })); }, set({ success }) { success(); } }, { Date: Clock });
  await page.onInit();
  assert.equal(page.state.pendingRisk.positionId, stale.pendingRisk.positionId);
  assert.deepEqual(page.state.accounts.sim, stale.accounts.sim);
  assert.deepEqual(page.state.accounts.challenge.positions, []);
  assert.equal(game.validateSnapshot(page.state), true);
  page.onDestroy();

  now = old;
  let matching = game.startChallenge(game.newGame({ seed: 1421, nowMs: old }), '2026-11-11', 1422, old);
  matching = game.open(matching, 'long');
  matching.accounts.challenge.positions[0].warned = true;
  matching.markets.challengeSim.pairs['EUR/USD'].quote *= .97;
  matching.markets.challengeSim.pairs['EUR/USD'].history.at(-1).close = matching.markets.challengeSim.pairs['EUR/USD'].quote;
  matching.markets.challengeSim.pairs['EUR/USD'].history.at(-1).low = matching.markets.challengeSim.pairs['EUR/USD'].quote;
  matching = game.checkRisk(matching);
  const matchingBefore = structuredClone(matching);
  const restoredPage = pageWithPlatform({ get({ success }) { success(JSON.stringify({ version: 1, snapshot: matching })); }, set({ success }) { success(); } }, { Date: Clock });
  await restoredPage.onInit();
  assert.deepEqual(restoredPage.state, matchingBefore);
  assert.equal(game.validateSnapshot(restoredPage.state), true);
  restoredPage.onDestroy();
});

test('deferred cold load samples local date once when applying after midnight and uses that sample for expiry', async () => {
  let now = new Date(2026, 10, 11, 23, 59).getTime();
  let samples = 0;
  class Clock extends Date { static now() { samples++; return now; } }
  const old = now;
  let saved = game.startChallenge(game.newGame({ seed: 1431, nowMs: old }), '2026-11-11', 1432, old);
  saved = game.open(saved, 'long');
  let finishRead; let writes = 0; let intervals = 0;
  const platform = { get({ success }) { finishRead = success; }, set({ success }) { writes++; success(); } };
  const page = pageWithPlatform(platform, { Date: Clock, setInterval() { intervals++; return intervals; }, clearInterval() { intervals--; } });
  const init = page.onInit();
  await Promise.resolve();
  assert.equal(samples, 0);
  now = new Date(2026, 10, 12, 0, 1).getTime();
  finishRead(JSON.stringify({ version: 1, snapshot: saved }));
  await init;
  assert.equal(samples, 1);
  assert.equal(page.state.challenge.dateKey, '2026-11-12');
  assert.equal(page.state.challenge.attempts, 0);
  assert.equal(page.state.accounts.challenge.positions.length, 0);
  assert.equal(page.state.pendingRisk, null);
  assert.equal(game.validateSnapshot(page.state), true);
  page.onShow(); page.onShow(); page.onHide(); page.onShow();
  assert.equal(samples, 1);
  assert.equal(intervals, 1);
  assert.equal(writes, 1);
  page.onDestroy();
  assert.equal(intervals, 0);
});

test('deferred cold load applies one matching completion date and preserves the saved active risk run', async () => {
  let now = new Date(2026, 10, 12, 23, 59).getTime();
  let samples = 0;
  class Clock extends Date { static now() { samples++; return now; } }
  let saved = game.startChallenge(game.newGame({ seed: 1441, nowMs: now }), '2026-11-12', 1442, now);
  saved = game.open(saved, 'long');
  const position = saved.accounts.challenge.positions[0];
  saved.markets.challengeSim.pairs[position.pair].quote = position.entry * .969;
  saved.markets.challengeSim.pairs[position.pair].history.at(-1).close = position.entry * .969;
  saved.markets.challengeSim.pairs[position.pair].history.at(-1).low = position.entry * .969;
  saved = game.checkRisk(saved);
  assert.ok(saved.pendingRisk);
  const before = structuredClone(saved);
  let finishRead;
  const page = pageWithPlatform({ get({ success }) { finishRead = success; }, set({ success }) { success(); } }, { Date: Clock });
  const init = page.onInit();
  await Promise.resolve();
  now = new Date(2026, 10, 12, 23, 59, 30).getTime();
  finishRead(JSON.stringify({ version: 1, snapshot: saved }));
  await init;
  assert.equal(samples, 1);
  assert.deepEqual(page.state, before);
  assert.equal(game.validateSnapshot(page.state), true);
  page.onDestroy();
});

test('old-date retirement after midnight keeps start-date result, then fresh start resets quota exactly once', async () => {
  let now = new Date(2026, 10, 11, 23, 59).getTime();
  class Clock extends Date { static now() { return now; } }
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } }, { Date: Clock });
  await page.onInit();
  page.startChallenge();
  page.state = game.open(page.state, 'long');
  page.state.challenge.attempts = 3;
  now = new Date(2026, 10, 12, 0, 1).getTime();
  page.retireChallenge();
  assert.equal(page.state.accounts.challenge.records[0].date, '2026-11-12');
  assert.equal(page.state.challenge.results[0].date, '2026-11-11');
  assert.equal(page.state.challenge.attempts, 3);
  page.selectMode(); page.selectMode(); page.selectMode();
  const beforeStart = structuredClone(page.state);
  page.startChallenge();
  assert.equal(page.state.challenge.dateKey, '2026-11-12');
  assert.equal(page.state.challenge.attempts, 1);
  assert.equal(page.state.challenge.active, true);
  assert.deepEqual(page.state.challenge.results, beforeStart.challenge.results);
  page.selectMode(); page.selectMode(); page.selectMode();
  const beforeResume = structuredClone({ rng: page.state.rng, challenge: page.state.challenge, challengeAccount: page.state.accounts.challenge,
    challengeMarket: page.state.markets.challengeSim, pendingRisk: page.state.pendingRisk });
  page.startChallenge();
  assert.deepEqual({ rng: page.state.rng, challenge: page.state.challenge, challengeAccount: page.state.accounts.challenge,
    challengeMarket: page.state.markets.challengeSim, pendingRisk: page.state.pendingRisk }, beforeResume);
  for (let attempt = 2; attempt <= 3; attempt++) {
    page.retireChallenge(); page.startChallenge();
    assert.equal(page.state.challenge.attempts, attempt);
  }
  page.retireChallenge();
  const exhausted = structuredClone(page.state);
  page.startChallenge();
  assert.deepEqual(page.state, exhausted);
  assert.match(page.notice, /次数已用完/);
  page.onDestroy();
});

test('position detail navigation shows the selected position and closes only that position', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.open(page.state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  page.state = game.open(page.state, { pair: 'GBP/USD', side: 'short', margin: 100, leverage: 5 });
  page.sync();
  page.showPositions();
  page.nextPosition();
  assert.match(page.positionDetail, /GBP\/USD/);
  assert.match(page.positionDetail, /100\.00/);
  assert.match(page.positionDetail, /做空/);
  page.closePosition();
  assert.equal(page.state.accounts.sim.positions.length, 1);
  assert.equal(page.state.accounts.sim.positions[0].pair, 'EUR/USD');
  page.goHome();
  assert.equal(page.screen, 'home');
});

test('position list exposes every open position and opens the chosen detail without mutating game state', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.open(page.state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  page.state = game.open(page.state, { pair: 'GBP/USD', side: 'short', margin: 100, leverage: 5 });
  page.sync();
  const before = JSON.stringify(page.state);
  page.showPositions();
  assert.equal(page.positionItems.length, 2);
  assert.match(page.positionItems[0].label, /EUR\/USD/);
  assert.match(page.positionItems[1].label, /GBP\/USD/);
  page.selectPosition(1);
  assert.equal(page.screen, 'positionDetail');
  assert.match(page.positionDetail, /GBP\/USD/);
  page.backToPositions();
  assert.equal(page.screen, 'positions');
  assert.equal(JSON.stringify(page.state), before);
});

test('position detail cash top-up affects only the selected position', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.open(page.state, 'long');
  page.state = game.open(page.state, { pair: 'GBP/USD', side: 'short', margin: 100, leverage: 5 });
  page.showPositions(); page.selectPosition(1);
  page.changePositionMargin({ value: '25.50' });
  page.addPositionMargin();
  assert.equal(page.state.accounts.sim.positions[0].margin, 500);
  assert.equal(page.state.accounts.sim.positions[1].margin, 125.5);
  assert.equal(page.state.accounts.sim.positions[1].notional, 500);
});

test('page renders the latest chart as 20 bounded color cells', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  assert.equal(page.chart.length, 20);
  assert.equal(page.chartBars.length, 20);
  assert.ok(page.chartBars.every((item) => /^bar bar-[1-8]$/.test(item.css)));
});

test('achievement screen describes all eleven local conditions and reflects unlocked status', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.borrow(page.state, 100000);
  page.showAchievements();
  const lines = page.screenBody.split('\n');
  assert.equal(lines.length, 11);
  assert.equal(lines.filter((line) => line.startsWith('已解锁')).length, 1);
  assert.match(lines.find((line) => line.startsWith('已解锁')), /100000/);
  assert.equal(lines.filter((line) => line.startsWith('未解锁')).length, 10);
});

test('records sorting and achievement detail navigation preserve the active game', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state.accounts.sim.records.push(
    { date: '2026-11-09', pair: 'EUR/USD', side: 'long', pnl: 1, liquidation: false },
    { date: '2026-11-10', pair: 'GBP/USD', side: 'short', pnl: -2, liquidation: true }
  );
  page.state.achievements['large-loan'] = true;
  const before = JSON.stringify(page.state);
  page.showRecords();
  assert.equal(page.recordItems.length, 2);
  assert.match(page.recordItems[0].label, /2026-11-10/);
  page.toggleRecordSort();
  assert.match(page.recordItems[0].label, /2026-11-09/);
  page.showAchievements();
  assert.equal(page.achievementItems.length, 11);
  page.selectAchievement(7);
  assert.equal(page.screen, 'achievementDetail');
  assert.match(page.screenBody, /已解锁/);
  assert.match(page.screenBody, /100000/);
  page.backToAchievements();
  assert.equal(page.screen, 'achievements');
  page.goHome();
  assert.equal(JSON.stringify(page.state), before);
});

test('tutorial offers separately readable offline, order, risk, loan and challenge sections', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  const before = JSON.stringify(page.state);
  page.showTutorial();
  assert.ok(page.tutorialItems.length >= 5);
  const content = page.tutorialItems.map((item) => item.label).join('\n');
  for (const word of ['离线', '保证金', '手续费', '风险', '借款', '挑战']) assert.ok(content.includes(word));
  page.goHome();
  assert.equal(JSON.stringify(page.state), before);
});

test('navigating all information screens preserves active challenge, market, positions and battle date', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.startChallenge(page.state, '2026-11-12', 965, 1);
  page.state = game.open(page.state, 'long');
  page.state = game.selectBattle(page.state, 'franc-2015');
  page.state = game.seekBattle(page.state, 25);
  page.sync();
  const before = JSON.stringify(page.state);
  for (const [open, screen] of [['showPositions', 'positions'], ['showRecords', 'records'], ['showTutorial', 'tutorial'], ['showAchievements', 'achievements'], ['showSettings', 'settings'], ['nextBattle', 'battlePicker']]) {
    page[open]();
    assert.equal(page.screen, screen);
    page.goHome();
    assert.equal(page.screen, 'home');
    assert.equal(JSON.stringify(page.state), before);
  }
  page.askReset(); page.cancelReset();
  assert.equal(JSON.stringify(page.state), before);
  assert.equal(page.confirmingReset, false);
});

test('a queued reset confirmation after cancel does not reset the game', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.open(page.state, 'long');
  const before = JSON.stringify(page.state);
  page.askReset(); page.cancelReset(); page.confirmReset();
  assert.equal(JSON.stringify(page.state), before);
  assert.equal(page.confirmingReset, false);
});

test('news settings change visibility and frequency without resetting market or account', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  const markets = JSON.stringify(page.state.markets);
  const accounts = JSON.stringify(page.state.accounts);
  page.showSettings();
  page.toggleNews();
  assert.equal(page.state.newsEnabled, false);
  page.cycleNewsFrequency();
  assert.equal(page.state.newsFrequency, 'high');
  page.toggleNews();
  assert.equal(page.state.newsEnabled, true);
  assert.equal(JSON.stringify(page.state.markets), markets);
  assert.equal(JSON.stringify(page.state.accounts), accounts);
  page.goHome();
  assert.equal(page.screen, 'home');
});

test('visible simulated news appears on the home feed and hides without altering its effect', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state.newsCountdown = 1;
  let calls = 0;
  page.state = game.tick(page.state, 0, () => calls++ < 70 ? .5 : 0);
  page.sync();
  assert.equal(page.latestNews, 'Rate outlook shifts');
  page.toggleNews();
  assert.equal(page.latestNews, '');
  assert.equal(page.state.activeNews.index, 0);
});

test('hiding news suppresses battle news display without altering seen-event tracking', async () => {
  const page = pageWithPlatform({ get({ success }) { success(''); }, set({ success }) { success(); } });
  await page.onInit();
  page.state = game.selectBattle(page.state, 'franc-2015');
  page.state = game.seekBattle(page.state, 45);
  page.sync();
  assert.match(page.battleNews, /2015-01-15/);
  const seen = JSON.stringify(page.state.battle.shownNews);
  page.toggleNews();
  assert.equal(page.battleNews, '');
  assert.equal(JSON.stringify(page.state.battle.shownNews), seen);
});

test('versioned async adapter saves and restores complete valid snapshots', async () => {
  const values = new Map();
  const adapter = storage.create({ get: async (key) => values.get(key), set: async (key, value) => values.set(key, value) }, game.validateSnapshot);
  const snapshot = game.newGame({ seed: 7, nowMs: 4321 });
  assert.deepEqual(await adapter.save(snapshot), { ok: true });
  assert.deepEqual((await adapter.load()).value, snapshot);
});

test('active news, countdown and lifetime survive callback storage and match uninterrupted ticks', async () => {
  let raw = '';
  const adapter = storage.create(storage.velaBackend({ get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } }), game.validateSnapshot);
  let running = game.newGame({ seed: 1219, nowMs: 123 });
  running.newsCountdown = 1;
  let draws = 0;
  running = game.tick(running, 1623, () => draws++ < 70 ? .5 : 0);
  assert.equal(running.activeNews.index, 0);
  assert.equal(running.activeNews.lifetime, 4);
  assert.equal(running.newsCountdown, 24);
  assert.deepEqual(await adapter.save(running), { ok: true });
  const loaded = await adapter.load();
  assert.equal(loaded.ok, true);
  let resumed = game.restore(loaded.value);
  assert.deepEqual(resumed, running);
  for (let tick = 2; tick <= 6; tick++) {
    running = game.tick(running, 123 + tick * 1500, () => .5);
    resumed = game.tick(resumed, 123 + tick * 1500, () => .5);
    assert.deepEqual(resumed, running);
    assert.equal(resumed.newsCountdown, 25 - tick);
    assert.equal(resumed.activeNews ? resumed.activeNews.lifetime : 0, Math.max(0, 5 - tick));
  }
});

test('saved position, debt, RNG and clock resume identically to uninterrupted future ticks', async () => {
  let raw = '';
  const adapter = storage.create(storage.velaBackend({ get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } }), game.validateSnapshot);
  let running = game.borrow(game.newGame({ seed: 921, nowMs: 123 }), 10000);
  running = game.open(running, { pair: 'GBP/USD', side: 'short', margin: 10, leverage: 1 });
  for (let i = 1; i <= 19; i++) running = game.tick(running, 123 + i * 1500);
  assert.deepEqual(await adapter.save(running), { ok: true });
  const loaded = await adapter.load();
  assert.equal(loaded.ok, true);
  let resumed = game.restore(loaded.value);
  assert.deepEqual(resumed, running);
  for (let i = 20; i <= 120; i++) {
    running = game.tick(running, 123 + i * 1500);
    resumed = game.tick(resumed, 123 + i * 1500);
    assert.deepEqual(resumed, running);
  }
  assert.equal(resumed.accounts.sim.positions.length, 1);
  assert.equal(resumed.accounts.sim.debt, 10006);
  assert.equal(resumed.timePhase, 123);
  assert.equal(resumed.tickCount, 120);
});

test('multi-mode snapshot preserves paused challenge risk, other positions, debt phase and battle news through resume', async () => {
  let raw = '';
  const adapter = storage.create(storage.velaBackend({ get({ success }) { success(raw); }, set({ value, success }) { raw = value; success(); } }), game.validateSnapshot);
  let state = game.borrow(game.newGame({ seed: 950, nowMs: 123 }), 10000);
  state = game.open(state, { pair: 'GBP/USD', side: 'long', margin: 10, leverage: 1 });
  for (let i = 1; i <= 7; i++) state = game.tick(state, 123 + 1500 * i);
  state = game.startChallenge(state, '2026-11-11', 951, 1);
  state = game.retireChallenge(state, '2026-11-11');
  state = game.startChallenge(state, '2026-11-11', 952, 2);
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  state = game.selectBattle(state, 'franc-2015');
  state = game.seekBattle(state, 45);
  state = game.open(state, { pair: 'EUR/CHF', side: 'short', margin: 10, leverage: 1 });
  state = game.startChallenge(state, '2026-11-11', 999, 3);
  const position = state.accounts.challenge.positions[0];
  const market = state.markets.challengeSim.pairs[position.pair];
  market.history.at(-1).close = position.entry * .96;
  market.history.at(-1).low = Math.min(market.history.at(-1).low, market.history.at(-1).close);
  market.quote = market.history.at(-1).close;
  state = game.checkRisk(state);
  assert.ok(state.pendingRisk);
  assert.equal(state.accounts.sim.debtTicks, 7);
  assert.equal(state.battle.index, 45);
  assert.equal(state.battle.shownNews.length, 3);
  assert.equal(state.challenge.results.length, 1);
  assert.equal(state.challenge.attempts, 2);
  assert.equal(game.validateSnapshot(state), true);
  assert.deepEqual(await adapter.save(state), { ok: true });
  const loaded = await adapter.load();
  assert.equal(loaded.ok, true);
  let resumed = game.restore(loaded.value);
  assert.deepEqual(resumed, state);
  assert.equal(game.tick(resumed, 12123), resumed);
  let continuous = game.resolveRisk(state, { action: 'cash', amount: 1000 });
  resumed = game.resolveRisk(resumed, { action: 'cash', amount: 1000 });
  for (let i = 8; i < 18; i++) {
    continuous = game.tick(continuous, 123 + i * 1500);
    resumed = game.tick(resumed, 123 + i * 1500);
    assert.deepEqual(resumed, continuous);
  }
});

test('corrupt data and backend read/write failures remain visible', async () => {
  const adapter = storage.create({ get: async () => ({ version: 99 }), set: async () => { throw Error('disk full'); } }, game.validateSnapshot);
  assert.equal((await adapter.load()).ok, false);
  assert.deepEqual(await adapter.save(game.newGame({ seed: 8, nowMs: 0 })), { ok: false, error: 'disk full' });
});

test('Vela callback backend serializes JSON, restores it, and exposes platform errors', async () => {
  let raw = '';
  const platform = {
    get({ key, success }) { assert.equal(key, storage.KEY); success(raw); },
    set({ key, value, success }) { assert.equal(key, storage.KEY); raw = value; success(); }
  };
  const adapter = storage.create(storage.velaBackend(platform), game.validateSnapshot);
  assert.deepEqual(await adapter.load(), { ok: true, value: null });
  const state = game.newGame({ seed: 704, nowMs: 0 });
  assert.deepEqual(await adapter.save(state), { ok: true });
  assert.equal(typeof raw, 'string');
  assert.deepEqual((await adapter.load()).value, state);
  raw = '{';
  assert.equal((await adapter.load()).ok, false);
  platform.set = ({ fail }) => fail('quota', 123);
  const failed = await adapter.save(state);
  assert.equal(failed.ok, false);
  assert.match(failed.error, /quota/);
});

test('asynchronous writes complete in invocation order and snapshot input is captured', async () => {
  const writes = [];
  const releases = [];
  const adapter = storage.create({ get: async () => null, set: (key, value) => new Promise((resolve) => {
    writes.push(value); releases.push(resolve);
  }) }, game.validateSnapshot);
  const first = game.newGame({ seed: 705, nowMs: 0 });
  const second = game.newGame({ seed: 706, nowMs: 0 });
  const a = adapter.save(first);
  const b = adapter.save(second);
  first.accounts.sim.cash = 1;
  await Promise.resolve();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].snapshot.accounts.sim.cash, 10000);
  releases[0]();
  assert.equal((await a).ok, true);
  await Promise.resolve();
  assert.equal(writes.length, 2);
  releases[1]();
  assert.equal((await b).ok, true);
});

test('failed callback write releases the queue and later captured snapshot wins', async () => {
  let raw = '';
  const writes = [];
  let firstReady; let secondReady;
  const firstStarted = new Promise((resolve) => { firstReady = resolve; });
  const secondStarted = new Promise((resolve) => { secondReady = resolve; });
  const backend = storage.velaBackend({
    get({ key, success }) { assert.equal(key, storage.KEY); success(raw); },
    set(options) {
      assert.equal(options.key, storage.KEY);
      writes.push(options);
      if (writes.length === 1) firstReady();
      if (writes.length === 2) secondReady();
    }
  });
  const adapter = storage.create(backend, game.validateSnapshot);
  const a = game.newGame({ seed: 1238, nowMs: 0 });
  const b = game.open(game.newGame({ seed: 1239, nowMs: 0 }), 'long');
  const expected = structuredClone(b);
  const first = adapter.save(a);
  await firstStarted;
  const second = adapter.save(b);
  b.accounts.sim.cash = 1;
  b.accounts.sim.positions[0].margin = 999;
  assert.equal(writes.length, 1);
  writes[0].fail('first write failed', 42);
  assert.deepEqual(await first, { ok: false, error: 'first write failed (42)' });
  await secondStarted;
  assert.equal(writes.length, 2);
  raw = writes[1].value;
  writes[1].success();
  assert.deepEqual(await second, { ok: true });
  assert.deepEqual(await adapter.load(), { ok: true, value: expected });
  assert.notEqual(JSON.parse(writes[0].value).snapshot.rng, expected.rng);
});

test('page write errors and recovery preserve the game and a single foreground timer', async () => {
  let raw = ''; let hold = false; let activeTimers = 0; let notifyWrite;
  const writes = [];
  const nextWrite = () => new Promise((resolve) => { notifyWrite = resolve; });
  const platform = {
    get({ success }) { success(raw); },
    set(options) {
      if (!hold) { raw = options.value; options.success(); return; }
      writes.push(options);
      if (notifyWrite) { const ready = notifyWrite; notifyWrite = null; ready(options); }
    }
  };
  const page = pageWithPlatform(platform, { setInterval() { activeTimers++; return activeTimers; }, clearInterval() { activeTimers--; } });
  await page.onInit();
  await page.storageAdapter.load();
  page.onShow(); page.onShow();
  assert.equal(activeTimers, 1);
  hold = true;
  const firstStarted = nextWrite();
  page.sync();
  const first = await firstStarted;
  page.state = game.open(page.state, 'long');
  const expected = JSON.parse(JSON.stringify(page.state));
  const secondStarted = nextWrite();
  page.sync();
  assert.equal(writes.length, 1);
  first.fail('delayed quota', 42);
  const second = await secondStarted;
  await Promise.resolve();
  assert.match(page.storageError, /delayed quota \(42\)/);
  assert.equal(activeTimers, 1);
  assert.deepEqual(page.state, expected);
  raw = second.value; second.success();
  assert.deepEqual((await page.storageAdapter.load()).value, expected);
  const thirdStarted = nextWrite();
  page.sync();
  const third = await thirdStarted;
  third.fail('second quota', 43);
  await page.storageAdapter.load();
  await Promise.resolve();
  assert.match(page.storageError, /second quota \(43\)/);
  assert.equal(activeTimers, 1);
  assert.deepEqual(page.state, expected);
  assert.deepEqual(JSON.parse(raw).snapshot, expected);
  page.onDestroy();
  assert.equal(activeTimers, 0);
});
