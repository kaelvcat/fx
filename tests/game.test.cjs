const test = require('node:test');
const assert = require('node:assert/strict');
const game = require('../src/common/game.js');
const random = require('../src/common/random.js');
const battles = require('../src/common/battles.js');

function achievementQuote(state, marketName, pair, quote) {
  const market = state.markets[marketName].pairs[pair];
  const bar = market.history[market.history.length - 1];
  bar.close = quote;
  bar.high = Math.max(bar.high, bar.open, quote);
  bar.low = Math.min(bar.low, bar.open, quote);
  market.quote = quote;
}

function achievementSurvivesRestoreAndReset(state, key) {
  assert.equal(state.achievements[key], true, key);
  const restored = game.restore(JSON.parse(JSON.stringify(state)));
  assert.equal(restored.achievements[key], true, key);
  const reset = game.resetMode(restored, 'sim', 998, 0);
  assert.equal(reset.achievements[key], true, key);
  assert.equal(Object.keys(reset.achievements).filter((item) => item === key).length, 1);
}

test('serializable random state is deterministic, advances, and stays in the unit interval', () => {
  const first = random.next(random.create(1));
  assert.deepEqual(first, random.next(random.create(1)));
  assert.notEqual(first.state, random.create(1));
  assert.ok(first.value >= 0 && first.value < 1);
  assert.throws(() => random.create(NaN));
});

test('new game seeds all 76 bars for seven pairs and controlled seeds differ', () => {
  const state = game.newGame({ seed: 1, nowMs: 0 });
  const same = game.newGame({ seed: 1, nowMs: 0 });
  const other = game.newGame({ seed: 2, nowMs: 0 });
  assert.equal(Object.keys(state.markets.sim.pairs).length, 7);
  assert.equal(state.markets.sim.pairs['EUR/USD'].history.length, 76);
  assert.deepEqual(state.markets, same.markets);
  assert.notDeepEqual(state.markets, other.markets);
  const rng = random.next(state.rng);
  assert.ok(rng.value >= 0 && rng.value < 1);
  assert.equal(game.PAIRS[2][1], 149.382);
});

test('market seeding consumes countdown then exactly 2128 ordered draws across every bar and pair', () => {
  const original = random.next;
  let calls = 0;
  try {
    const seedDraw = (index) => index === 0 ? 0 : index === 1 ? .5 : index === 2 ? 0 : (index % 997) / 997;
    random.next = (state) => ({ state: state + 1, value: seedDraw(calls++) });
    const state = game.newGame({ seed: 1, nowMs: 0 });
    assert.equal(calls, 2129);
    assert.equal(state.rng, 2130);
    assert.equal(state.newsCountdown, 8);
    const quotes = [1.08742, 1.27486, 149.382, .88521, .94170, .65432, 1.37185];
    const names = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'USD/CHF', 'EUR/CHF', 'AUD/USD', 'USD/CAD'];
    for (const [marketIndex, marketName] of ['sim', 'challengeSim'].entries()) {
      for (let p = 0; p < 7; p++) {
        const history = state.markets[marketName].pairs[names[p]].history;
        assert.equal(history.length, 76);
        let open = quotes[p];
        for (let i = 0; i < 76; i++) {
          const offset = 1 + (marketIndex * 7 * 76 + p * 76 + i) * 2;
          const close = open * (1 + Math.sin(i * .43 + p * 1.9) * .0008 + Math.cos(i * .19 + p) * .00055 + (seedDraw(offset) - .5) * .0019);
          const spread = open * (.0005 + seedDraw(offset + 1) * .00065);
          assert.ok(Math.abs(history[i].open - open) < 1e-10);
          assert.ok(Math.abs(history[i].close - close) < 1e-10);
          assert.ok(Math.abs(history[i].high - (Math.max(open, close) + spread)) < 1e-10);
          assert.ok(Math.abs(history[i].low - (Math.min(open, close) - spread)) < 1e-10);
          open = close;
        }
      }
    }
    const first = state.markets.sim.pairs['EUR/USD'].history[0];
    assert.equal(first.close, 1.08742 * (1 + .00055));
    assert.equal(first.high, first.close + 1.08742 * .0005);
  } finally { random.next = original; }
});

test('initial news countdown uses the first draw at both endpoints', () => {
  const original = random.next;
  try {
    for (const [firstDraw, expected] of [[0, 8], [.999999, 15]]) {
      let count = 0;
      random.next = (state) => ({ state: state + 1, value: count++ === 0 ? firstDraw : .5 });
      const state = game.newGame({ seed: 1, nowMs: 0 });
      assert.equal(state.newsCountdown, expected);
      assert.equal(count, 2129);
    }
  } finally { random.next = original; }
});

test('each tick advances seeded markets with rolling bounded history', () => {
  let state = game.newGame({ seed: 3, nowMs: 0 });
  const previous = state.markets.sim.pairs['EUR/USD'].quote;
  for (let i = 1; i <= 300; i += 1) state = game.tick(state, i * 1500);
  const pair = state.markets.sim.pairs['EUR/USD'];
  assert.equal(pair.history.length, 150);
  assert.notEqual(pair.quote, previous);
  assert.equal(state.tickCount, 300);
  assert.equal(state.ended, false);
});

test('two thousand foreground ticks continue without ending and retain exactly 150 bars per pair', () => {
  let state = game.newGame({ seed: 929, nowMs: 0 });
  const first = state.markets.sim.pairs['EUR/USD'].quote;
  for (let i = 1; i <= 2000; i++) state = game.tick(state, i * 1500);
  assert.equal(state.tickCount, 2000);
  assert.equal(state.ended, false);
  assert.notEqual(state.markets.sim.pairs['EUR/USD'].quote, first);
  for (const name of ['sim', 'challengeSim']) for (const [pair] of game.PAIRS) assert.equal(state.markets[name].pairs[pair].history.length, 150);
  assert.equal(game.validateSnapshot(state), true);
});

test('order fees and pair-aware floating P/L use unrounded calculations', () => {
  let state = game.newGame({ seed: 20, nowMs: 0 });
  const next = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  assert.equal(next.accounts.sim.cash, 9498.5);
  assert.equal(state.accounts.sim.cash, 10000);
  const position = next.accounts.sim.positions[0];
  next.markets.sim.pairs['EUR/USD'].quote = position.entry * 1.01;
  assert.ok(Math.abs(game.pnl(next) - 100) < 1e-9);
  const settled = game.close(next, position.id);
  assert.ok(Math.abs(settled.accounts.sim.cash - 10098.5) < 1e-9);
  assert.equal(game.close(settled, position.id), settled);
});

test('every pair and side uses its own entry and quotes, with fees retained on flat close', () => {
  const pairs = [['EUR/USD', 1.08742, 5], ['GBP/USD', 1.27486, 5], ['USD/JPY', 149.382, 3], ['USD/CHF', .88521, 5], ['EUR/CHF', .94170, 5], ['AUD/USD', .65432, 5], ['USD/CAD', 1.37185, 5]];
  assert.deepEqual(game.PAIRS, pairs);
  for (const [pair] of pairs) for (const side of ['long', 'short']) for (const [leverage, fee] of [[1, .0275], [20, 1.5], [100, 27.5]]) {
    const initial = game.newGame({ seed: 982, nowMs: 0 });
    const opened = game.open(initial, { pair, side, margin: 500, leverage });
    assert.ok(Math.abs(opened.accounts.sim.cash - (9500 - fee)) < 1e-9);
    const position = opened.accounts.sim.positions[0];
    const flat = game.close(opened, position.id);
    assert.ok(Math.abs(flat.accounts.sim.cash - (10000 - fee)) < 1e-9);
    achievementQuote(opened, 'sim', pair, position.entry * 1.01);
    assert.ok(Math.abs(game.pnl(opened, position.id) - (side === 'long' ? 1 : -1) * 500 * leverage * .01) < 1e-8);
    const settled = game.close(opened, position.id);
    assert.ok(Math.abs(settled.accounts.sim.cash - (10000 - fee + (side === 'long' ? 1 : -1) * 500 * leverage * .01)) < 1e-8);
  }
});

test('invalid orders reject atomically and challenge positions cannot exceed five', () => {
  const state = game.newGame({ seed: 21, nowMs: 0 });
  assert.throws(() => game.open(state, { pair: 'BAD', side: 'long', margin: 500, leverage: 20 }));
  assert.throws(() => game.open(state, { pair: 'EUR/USD', side: 'long', margin: 9.99, leverage: 20 }));
  assert.equal(state.accounts.sim.positions.length, 0);
});

test('order decimal margins, leverage bounds and cash tolerance are atomic', () => {
  const initial = game.newGame({ seed: 912, nowMs: 0 });
  for (const leverage of [1, 100]) {
    const opened = game.open(initial, { pair: 'EUR/USD', side: 'long', margin: 10.01, leverage });
    assert.equal(opened.accounts.sim.positions[0].margin, 10.01);
    assert.equal(opened.accounts.sim.positions[0].leverage, leverage);
  }
  for (const leverage of [0, 101, 1.1]) assert.throws(() => game.open(initial, { pair: 'EUR/USD', side: 'long', margin: 10, leverage }));
  const priced = structuredClone(initial);
  priced.accounts.sim.cash = 10.00055 - .001;
  const accepted = game.open(priced, { pair: 'EUR/USD', side: 'long', margin: 10, leverage: 1 });
  assert.equal(accepted.accounts.sim.positions.length, 1);
  priced.accounts.sim.cash -= .00001;
  assert.equal(game.open(priced, { pair: 'EUR/USD', side: 'long', margin: 10, leverage: 1 }), priced);
});

test('invalid order fields reject with the same error without changing any game state', () => {
  const state = game.newGame({ seed: 1252, nowMs: 0 });
  const before = structuredClone(state);
  const valid = { pair: 'EUR/USD', side: 'long', margin: 10, leverage: 1 };
  for (const order of [null, { ...valid, pair: 'BAD' }, { ...valid, side: 'buy' },
    ...[NaN, Infinity, -Infinity, 9.99, '10'].map((margin) => ({ ...valid, margin })),
    ...[0, 101, 1.5, NaN, Infinity, '1'].map((leverage) => ({ ...valid, leverage }))]) {
    assert.throws(() => game.open(state, order), { name: 'TypeError', message: 'Invalid order' });
    assert.deepEqual(state, before);
  }
  for (const [margin, leverage] of [[10, 1], [10.01, 100]]) {
    const next = game.open(state, { ...valid, margin, leverage });
    assert.equal(next.accounts.sim.positions[0].margin, margin);
    assert.equal(next.accounts.sim.positions[0].leverage, leverage);
    assert.deepEqual(state, before);
  }
});

test('settlement retains only newest 25 records and duplicate close cannot add another', () => {
  let state = game.newGame({ seed: 913, nowMs: 0 });
  for (let i = 0; i < 27; i++) {
    state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 10, leverage: 1 });
    const position = state.accounts.sim.positions[0];
    state = game.close(state, position.id);
  }
  assert.equal(state.accounts.sim.records.length, 25);
  const before = structuredClone(state);
  assert.equal(game.close(state, -1), state);
  assert.deepEqual(state, before);
});

test('gap liquidation credits raw uncapped loss and can leave negative cash', () => {
  let state = game.newGame({ seed: 961, nowMs: 0 });
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 1000, leverage: 100 });
  const position = state.accounts.sim.positions[0];
  state.markets.sim.pairs[position.pair].quote = position.entry * .5;
  state = game.checkRisk(state);
  assert.ok(state.pendingRisk);
  const closed = game.resolveRisk(state, { action: 'dismiss' });
  assert.equal(closed.accounts.sim.positions.length, 0);
  assert.ok(Math.abs(closed.accounts.sim.records[0].pnl + 50000) < 1e-8);
  assert.equal(closed.accounts.sim.cash, -40055);
});

test('snapshot validator requires versioned RNG, markets, accounts, and logical time', () => {
  const state = game.newGame({ seed: 22, nowMs: 1234 });
  assert.equal(game.validateSnapshot(state), true);
  assert.equal(game.validateSnapshot({ ...state, version: 99 }), false);
});

test('four local event-inspired battles have simulated not historical provenance', () => {
  const items = battles.list();
  assert.equal(items.length, 4);
  for (const item of items) {
    const rows = battles.rows(item.id);
    assert.ok(rows.length > 1);
    assert.equal(item.provenance, 'Simulated sequence — not historical prices');
    assert.ok(rows.every((row, index) => row.price > 0 && (!index || row.date > rows[index - 1].date)));
  }
});

test('synthetic event metadata and daily ranges match approved dates and pairs', () => {
  const expected = [
    ['franc-2015', 'EUR/CHF', '2015-01-15', '2014-12-01', '2015-02-20', ['2014-12-18', '2015-01-12', '2015-01-15']],
    ['brexit-2016', 'GBP/USD', '2016-06-24', '2016-05-16', '2016-07-22', ['2016-06-14', '2016-06-23', '2016-06-24']],
    ['euro-2022', 'EUR/USD', '2022-07-12', '2022-06-01', '2022-08-12', ['2022-06-09', '2022-07-12', '2022-07-21']],
    ['yen-2022', 'USD/JPY', '2022-09-22', '2022-08-15', '2022-10-28', ['2022-09-07', '2022-09-22', '2022-10-21']]
  ];
  const events = battles.list();
  assert.deepEqual(events.map((e) => [e.id, e.pair, e.eventDate, e.start, e.end, e.news.map((n) => n.date)]), expected);
  for (const event of events) {
    const rows = battles.rows(event.id);
    assert.equal(rows[0].date, event.start);
    assert.equal(rows.at(-1).date, event.end);
    for (let i = 1; i < rows.length; i++) assert.equal(Date.parse(rows[i].date) - Date.parse(rows[i - 1].date), 86400000);
    assert.deepEqual(battles.rows(event.id), rows);
    assert.ok(event.news.every((item) => item.label.length > 0));
  }
});

test('all synthetic battle sequences move in their declared event direction', () => {
  for (const [id, direction] of [['franc-2015', -1], ['brexit-2016', -1], ['euro-2022', -1], ['yen-2022', 1]]) {
    const rows = battles.rows(id);
    assert.equal(Math.sign(rows.at(-1).price - rows[0].price), direction, id);
    assert.ok(rows.every((row) => Number.isFinite(row.price) && row.price > 0), id);
  }
});

test('challenge is offline, enforces three daily attempts, resumes active run, and prohibits loans', () => {
  let state = game.newGame({ seed: 23, nowMs: 0 });
  const started = game.startChallenge(state, '2026-11-11', 24, 10);
  assert.equal(started.challenge.attempts, 1);
  const resumed = game.startChallenge({ ...started, mode: 'sim' }, '2026-11-11', 99, 20);
  assert.equal(resumed.rng, started.rng);
  assert.equal(resumed.mode, 'challenge');
  assert.deepEqual(resumed.accounts, started.accounts);
  assert.throws(() => game.borrow(started, 100));
  state = game.retireChallenge(started, '2026-11-11');
  state = game.startChallenge(state, '2026-11-11', 25, 30);
  assert.equal(state.challenge.attempts, 2);
  assert.equal(state.challenge.active, true);
  state = game.retireChallenge(state, '2026-11-11');
  state = game.startChallenge(state, '2026-11-11', 26, 40);
  assert.equal(state.challenge.attempts, 3);
  assert.equal(state.challenge.active, true);
  state = game.retireChallenge(state, '2026-11-11');
  const beforeExhausted = structuredClone(state);
  assert.throws(() => game.startChallenge(state, '2026-11-11', 27, 50));
  assert.deepEqual(state, beforeExhausted);
  assert.ok(state.challenge.results.every((result) => !('rank' in result)));
});

test('starting challenge preserves every non-challenge account, market, and global achievement', () => {
  const initial = game.newGame({ seed: 31, nowMs: 0 });
  const opened = game.open(initial, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  opened.achievements.keep = true;
  const before = structuredClone({ accounts: opened.accounts, sim: opened.markets.sim, battle: opened.markets.battle, achievements: opened.achievements });
  const challenge = game.startChallenge(opened, '2026-11-11', 32, 1500);
  assert.deepEqual({ accounts: challenge.accounts, sim: challenge.markets.sim, battle: challenge.markets.battle, achievements: challenge.achievements }, before);
  assert.equal(challenge.mode, 'challenge');
});

test('P/L for a requested position is per-position while aggregate P/L sums all positions', () => {
  let state = game.newGame({ seed: 33, nowMs: 0 });
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  state = game.open(state, { pair: 'GBP/USD', side: 'short', margin: 500, leverage: 20 });
  const [long, short] = state.accounts.sim.positions;
  state.markets.sim.pairs['EUR/USD'].quote = long.entry * 1.01;
  state.markets.sim.pairs['GBP/USD'].quote = short.entry * 1.02;
  assert.ok(Math.abs(game.pnl(state, long.id) - 100) < 1e-8);
  assert.ok(Math.abs(game.pnl(state, short.id) + 200) < 1e-8);
  assert.ok(Math.abs(game.pnl(state) + 100) < 1e-8);
});

test('requesting P/L for an unknown position never returns the unrelated aggregate', () => {
  let state = game.open(game.newGame({ seed: 958, nowMs: 0 }), 'long');
  const position = state.accounts.sim.positions[0];
  state.markets.sim.pairs[position.pair].quote = position.entry * 1.01;
  assert.ok(game.pnl(state) > 0);
  assert.equal(game.pnl(state, -1), 0);
});

test('equity includes all used margins and pair-specific floating P/L minus debt', () => {
  let state = game.newGame({ seed: 911, nowMs: 0 });
  state = game.borrow(state, 1000);
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  state = game.open(state, { pair: 'GBP/USD', side: 'short', margin: 500, leverage: 20 });
  const [long, short] = state.accounts.sim.positions;
  state.markets.sim.pairs[long.pair].quote = long.entry * 1.01;
  state.markets.sim.pairs[short.pair].quote = short.entry * 1.02;
  assert.ok(Math.abs(game.accountEquity(state) - 9897) < 1e-8);
});

test('deep snapshot and injected draw validation rejects malformed or nonfinite input atomically', () => {
  assert.equal(game.validateSnapshot({ version: 1, rng: 0, markets: {}, accounts: {}, timePhase: 0 }), false);
  assert.throws(() => game.newGame({ seed: NaN, nowMs: 0 }));
  const initial = game.newGame({ seed: 34, nowMs: 0 });
  assert.throws(() => game.tick(initial, 1500, () => NaN));
  assert.equal(initial.tickCount, 0);
  assert.throws(() => game.tick(initial, NaN));
  const corrupt = structuredClone(initial);
  corrupt.markets.sim.pairs['EUR/USD'].history[0].close = NaN;
  assert.equal(game.validateSnapshot(corrupt), false);
  assert.throws(() => game.tick(corrupt, 1500));
  const corruptNews = structuredClone(initial); corruptNews.newsCountdown = NaN;
  const corruptBattle = structuredClone(initial); corruptBattle.battle.rows = [{ date: '2020-01-01', price: NaN }];
  const corruptDebt = structuredClone(initial); corruptDebt.accounts.sim.records = [{ pnl: NaN }];
  assert.equal(game.validateSnapshot(corruptNews), false);
  assert.equal(game.validateSnapshot(corruptBattle), false);
  assert.equal(game.validateSnapshot(corruptDebt), false);
});

test('deep validator rejects inconsistent quotes, impossible accounts, dangling risk, and malformed event state', () => {
  const valid = game.newGame({ seed: 56, nowMs: 0 });
  const mutations = [
    (state) => { state.markets.sim.pairs['EUR/USD'].quote *= 2; },
    (state) => { state.accounts.challenge.positions = Array.from({ length: 6 }, (_, index) => ({ id: index, pair: 'EUR/USD', side: 'long', entry: 1, margin: 10, leverage: 1, notional: 10, losingMs: 0, losingDays: 0 })); },
    (state) => { state.pendingRisk = { positionId: 456, ratio: 0.6, suggestedAmount: 1, dismissed: false }; },
    (state) => { state.challenge.active = true; state.challenge.attempts = 0; state.challenge.dateKey = '2026-11-11'; },
    (state) => { state.newsFeed = [NaN]; },
    (state) => { state.accounts.sim.debt = 20; state.accounts.sim.principal = 10; }
  ];
  for (const mutate of mutations) {
    const candidate = structuredClone(valid);
    mutate(candidate);
    assert.equal(game.validateSnapshot(candidate), false);
    const before = structuredClone(candidate);
    assert.throws(() => game.tick(candidate, 1500));
    assert.deepEqual(candidate, before);
  }
});

test('restoring a validated snapshot tolerates unrelated account extension data', () => {
  const state = game.newGame({ seed: 1211, nowMs: 0 });
  state.accounts.extension = { futureData: true };
  const before = structuredClone(state);
  assert.equal(game.validateSnapshot(state), true);
  const restored = game.restore(state);
  assert.deepEqual(restored, before);
  assert.deepEqual(state, before);
});

test('snapshot validator rejects null battle news without throwing or mutating input', () => {
  const state = game.selectBattle(game.newGame({ seed: 1212, nowMs: 0 }), 'franc-2015');
  state.battle.news = [null];
  const before = structuredClone(state);
  assert.equal(game.validateSnapshot(state), false);
  assert.deepEqual(state, before);
  assert.throws(() => game.restore(state), /Invalid snapshot/);
});

test('challenge retirement settles only its own account once and never mutates input', () => {
  const initial = game.newGame({ seed: 35, nowMs: 0 });
  const challenge = game.startChallenge(initial, '2026-11-11', 36, 1000);
  const before = structuredClone(challenge);
  const retired = game.retireChallenge(challenge, '2026-11-11');
  assert.deepEqual(challenge, before);
  assert.equal(retired.challenge.results.length, 1);
  assert.equal(game.retireChallenge(retired, '2026-11-11'), retired);
  const simMode = { ...challenge, mode: 'sim' };
  assert.equal(game.retireChallenge(simMode, '2026-11-11').accounts.sim.cash, 10000);
});

test('W39 retirement without a clock records unknown date and rejects an invalid clock atomically', () => {
  let state = game.startChallenge(game.newGame({ seed: 1260, nowMs: 0 }), '2026-11-11', 1261, 1);
  state = game.open(state, 'long');
  const before = structuredClone(state);
  assert.throws(() => game.retireChallenge(state, '2026-11-11', NaN), /Invalid settlement time/);
  assert.deepEqual(state, before);
  const retired = game.retireChallenge(state, '2026-11-11');
  assert.equal(retired.accounts.challenge.records[0].date, null);
  assert.equal(retired.challenge.results[0].date, '2026-11-11');
  assert.deepEqual(state, before);
});

test('challenge retirement uses challenge prices and account even after switching selected mode', () => {
  let state = game.startChallenge(game.newGame({ seed: 54, nowMs: 0 }), '2026-11-11', 55, 1);
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 1 });
  const challengePosition = state.accounts.challenge.positions[0];
  state.markets.challengeSim.pairs['EUR/USD'].quote = challengePosition.entry * 1.1;
  state.markets.sim.pairs['EUR/USD'].quote = challengePosition.entry * 0.5;
  const simPosition = { ...challengePosition, id: 456, entry: state.markets.sim.pairs['EUR/USD'].quote, pair: 'GBP/USD' };
  state.accounts.sim.positions.push(simPosition);
  const switched = { ...state, mode: 'sim' };
  const before = structuredClone(switched);
  const retired = game.retireChallenge(switched, '2026-11-11');
  assert.deepEqual(switched, before);
  assert.equal(retired.accounts.challenge.positions.length, 0);
  assert.ok(retired.accounts.challenge.cash > 10000);
  assert.deepEqual(retired.accounts.sim.positions, before.accounts.sim.positions);
  assert.equal(retired.challenge.results.length, 1);
});

test('restored retirement settles multiple challenge positions once using challenge prices', () => {
  let state = game.startChallenge(game.newGame({ seed: 1235, nowMs: 0 }), '2026-11-13', 1236, 1);
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 1000, leverage: 10 });
  state = game.open(state, { pair: 'GBP/USD', side: 'short', margin: 1000, leverage: 10 });
  state.accounts.challenge.positions.forEach((position) => { position.entry = 1; });
  achievementQuote(state, 'challengeSim', 'EUR/USD', 1.02);
  achievementQuote(state, 'challengeSim', 'GBP/USD', 1.01);
  achievementQuote(state, 'sim', 'EUR/USD', .5);
  achievementQuote(state, 'sim', 'GBP/USD', .5);
  state = { ...state, mode: 'sim' };
  const before = structuredClone(state);
  const retired = game.retireChallenge(game.restore(JSON.parse(JSON.stringify(state))), '2026-11-13');
  assert.deepEqual(state, before);
  assert.deepEqual(retired.accounts.sim, before.accounts.sim);
  assert.deepEqual(retired.accounts.battle, before.accounts.battle);
  assert.equal(retired.accounts.challenge.positions.length, 0);
  assert.ok(Math.abs(retired.accounts.challenge.cash - 10098) < 1e-8);
  assert.equal(retired.accounts.challenge.records.length, 2);
  assert.ok(Math.abs(retired.accounts.challenge.records[0].pnl + 100) < 1e-8);
  assert.ok(Math.abs(retired.accounts.challenge.records[1].pnl - 200) < 1e-8);
  assert.ok(Math.abs(retired.challenge.results[0].profit - 98) < 1e-8);
  assert.equal(retired.challenge.results[0].score, 0);
  const restored = game.restore(JSON.parse(JSON.stringify(retired)));
  const again = game.retireChallenge(restored, '2026-11-13');
  assert.equal(again, restored);
  assert.deepEqual(again.accounts.challenge, restored.accounts.challenge);
  assert.equal(again.challenge.results.length, 1);
});

test('challenge caps five positions, resets attempts on backward date, and clamps retirement scores', () => {
  let state = game.startChallenge(game.newGame({ seed: 906, nowMs: 0 }), '2026-11-11', 907, 1);
  for (let i = 0; i < 5; i++) state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 10, leverage: 1 });
  const beforeSixth = state;
  assert.equal(game.open(state, { pair: 'EUR/USD', side: 'long', margin: 10, leverage: 1 }), beforeSixth);
  const retired = game.retireChallenge(state, '2026-11-11');
  assert.equal(retired.accounts.challenge.positions.length, 0);
  assert.equal(retired.accounts.challenge.records.length, 5);
  assert.equal(game.retireChallenge(retired, '2026-11-11'), retired);
  const backward = game.startChallenge(retired, '2026-11-10', 908, 2);
  assert.equal(backward.challenge.attempts, 1);
  assert.equal(backward.challenge.dateKey, '2026-11-10');
  for (const [profit, score] of [[199, 1], [-199, -1], [2000000000, 16777215], [-2000000000, -16777216]]) {
    const sample = game.startChallenge(game.newGame({ seed: 909, nowMs: 0 }), '2026-11-11', 910, 1);
    sample.accounts.challenge.cash = 10000 + profit;
    assert.equal(game.retireChallenge(sample, '2026-11-11').challenge.results[0].score, score);
  }
});

test('local challenge results remain chronological after backward and forward date changes', () => {
  let state = game.newGame({ seed: 1221, nowMs: 0 });
  for (const [date, profit, score, seed] of [
    ['2026-11-12', 199, 1, 1222],
    ['2026-11-10', -199, -1, 1223],
    ['2026-11-13', 250, 2, 1224]
  ]) {
    state = game.startChallenge(state, date, seed, 0);
    assert.equal(state.challenge.attempts, 1);
    state.accounts.challenge.cash = 10000 + profit;
    state = game.retireChallenge(state, date);
  }
  assert.deepEqual(state.challenge.results, [
    { date: '2026-11-10', profit: -199, score: -1 },
    { date: '2026-11-12', profit: 199, score: 1 },
    { date: '2026-11-13', profit: 250, score: 2 }
  ]);
  assert.equal(game.validateSnapshot(state), true);
  assert.deepEqual(game.restore(JSON.parse(JSON.stringify(state))).challenge.results, state.challenge.results);
});

test('a retired challenge cannot open an orphan position before the next attempt', () => {
  const started = game.startChallenge(game.newGame({ seed: 986, nowMs: 0 }), '2026-11-13', 987, 0);
  const retired = game.retireChallenge(started, '2026-11-13');
  const before = structuredClone(retired);
  const after = game.open(retired, { pair: 'EUR/USD', side: 'long', margin: 10, leverage: 1 });
  assert.equal(after.accounts.challenge.positions.length, 0);
  assert.deepEqual(after, before);
});

test('invalid challenge calendar keys are rejected without consuming attempt or creating an invalid snapshot', () => {
  const state = game.newGame({ seed: 938, nowMs: 0 });
  const before = structuredClone(state);
  for (const date of ['bad', '2026-13-01', '2026-02-30', '2026-2-01']) assert.throws(() => game.startChallenge(state, date, 939, 1));
  assert.deepEqual(state, before);
  const corrupt = structuredClone(state);
  corrupt.challenge.dateKey = '2026-02-30';
  corrupt.challenge.attempts = 1;
  assert.equal(game.validateSnapshot(corrupt), false);
  assert.throws(() => game.restore(corrupt));
});

test('news countdown triggers a local event in order and updates the next countdown', () => {
  let state = game.newGame({ seed: 37, nowMs: 0 });
  state.newsCountdown = 1;
  const draws = Array(200).fill(0);
  const next = game.tick(state, 1500, () => draws.shift());
  assert.equal(next.activeNews.index, 0);
  assert.equal(next.activeNews.lifetime, 4);
  assert.equal(next.newsCountdown, 24);
  assert.equal(state.activeNews, null);
});

test('tick draws jump conditionally and consumes news multiplier and reversal even with zero bias', () => {
  const base = game.newGame({ seed: 901, nowMs: 0 });
  base.newsCountdown = 10;
  const run = (jumpPredicate, reversal) => {
    const sequence = [jumpPredicate, ...(jumpPredicate < .018 ? [.75] : []), .4, reversal, .6, .2];
    let calls = 0;
    const state = game.tick(base, 0, () => { const value = sequence[calls]; calls++; return value === undefined ? .5 : value; });
    const first = state.markets.sim.pairs['EUR/USD'].history.at(-1);
    return { calls, first };
  };
  const jumped = run(.017999, .239999);
  const normal = run(.018, .24);
  assert.equal(jumped.calls, 71);
  assert.equal(normal.calls, 70);
  const open = base.markets.sim.pairs['EUR/USD'].quote;
  const spread = open * (.2 * .0007 + .00015);
  assert.ok(Math.abs(jumped.first.close - open * (1 + .25 * .019 + .1 * .0042)) < 1e-12);
  assert.ok(Math.abs(normal.first.close - open * (1 + .1 * .0042)) < 1e-12);
  assert.ok(Math.abs(jumped.first.high - (jumped.first.close + spread)) < 1e-12);
  assert.ok(Math.abs(jumped.first.low - (open - spread)) < 1e-12);
});

test('all fourteen market updates preserve per-pair draw order, news reversal and OHLC', () => {
  const base = game.newGame({ seed: 920, nowMs: 0 });
  base.newsCountdown = 9;
  base.activeNews = { index: 0, lifetime: 4, text: 'Rate outlook shifts' };
  const biases = [-.00045, -.00035, .00038, .00030, 0, -.00042, .00025];
  const draws = [];
  for (let n = 0; n < 14; n++) draws.push(.018, n / 20, n % 2 ? .24 : .239999, .5 + n / 100, n / 20);
  let index = 0;
  const now = 13000;
  const next = game.tick(base, now, () => draws[index++]);
  assert.equal(index, 70);
  for (const [marketIndex, marketName] of ['sim', 'challengeSim'].entries()) for (let p = 0; p < 7; p++) {
    const n = marketIndex * 7 + p;
    const name = game.PAIRS[p][0];
    const open = base.markets[marketName].pairs[name].quote;
    const effect = biases[p] * (.25 + n / 20 * 1.1) * (n % 2 ? 1 : -.6);
    const close = open * (1 + Math.sin(1 + p * 2 + marketIndex * .7) * .00036 + effect + n / 100 * .0042);
    const wick = open * (n / 20 * .0007 + .00015);
    const bar = next.markets[marketName].pairs[name].history.at(-1);
    assert.ok(Math.abs(bar.close - close) < 1e-10, `${marketName}/${name} close`);
    assert.ok(Math.abs(bar.high - (Math.max(open, close) + wick)) < 1e-10);
    assert.ok(Math.abs(bar.low - (Math.min(open, close) - wick)) < 1e-10);
  }
  assert.equal(next.activeNews.lifetime, 3);
});

test('news lifetime and countdown respect active challenge, inactive challenge, battle and risk pause', () => {
  const initial = game.newGame({ seed: 902, nowMs: 0 });
  const configure = (mode, active) => {
    let state = mode === 'battle' ? game.selectBattle(initial, 'franc-2015') : structuredClone(initial);
    state.mode = mode;
    state.challenge.active = active;
    if (active) { state.challenge.dateKey = '2026-11-11'; state.challenge.attempts = 1; }
    state.newsCountdown = 7;
    state.activeNews = { index: 0, lifetime: 3, text: 'Rate outlook shifts' };
    return state;
  };
  for (const [mode, active, countdown, lifetime] of [['sim', false, 6, 2], ['challenge', true, 6, 2], ['challenge', false, 7, 2], ['battle', false, 7, 3], ['battle', true, 7, 3]]) {
    const next = game.tick(configure(mode, active), 0, () => .5);
    assert.equal(next.newsCountdown, countdown, `${mode}/${active}`);
    assert.equal(next.activeNews.lifetime, lifetime, `${mode}/${active}`);
  }
  let paused = game.open(initial, 'long');
  paused.markets.sim.pairs['EUR/USD'].quote = paused.accounts.sim.positions[0].entry * .96;
  const data = paused.markets.sim.pairs['EUR/USD'];
  data.history.at(-1).close = data.quote;
  data.history.at(-1).low = Math.min(data.history.at(-1).low, data.quote);
  paused = game.checkRisk(paused);
  assert.equal(game.tick(paused, 0, () => { throw Error('must not draw'); }), paused);
});

test('news frequency and lifetime endpoints draw after market updates', () => {
  for (const [frequency, low, high] of [['low', 80, 160], ['mid', 24, 44], ['high', 10, 20]]) {
    for (const [draw, countdown, lifetime] of [[0, low, 4], [0.999999, high, 7]]) {
      const state = game.newGame({ seed: 903, nowMs: 0 });
      state.newsFrequency = frequency; state.newsCountdown = 1;
      let call = 0;
      const next = game.tick(state, 0, () => call++ < 70 ? .5 : draw);
      assert.equal(call, 73);
      assert.equal(next.newsCountdown, countdown);
      assert.equal(next.activeNews.lifetime, lifetime);
      assert.equal(next.activeNews.index, draw === 0 ? 0 : 5);
    }
  }
});

test('news display off suppresses feed without suppressing generation or price effects', () => {
  const initial = game.newGame({ seed: 966, nowMs: 0 });
  const off = game.setNewsSettings(initial, { enabled: false, frequency: 'high' });
  off.newsCountdown = 1;
  let calls = 0;
  const triggered = game.tick(off, 0, () => calls++ < 70 ? .5 : 0);
  assert.equal(triggered.newsFeed.length, 0);
  assert.equal(triggered.activeNews.index, 0);
  assert.equal(triggered.newsCountdown, 10);
  const enable = game.setNewsSettings({ ...triggered, newsCountdown: 100 }, { enabled: true });
  assert.equal(enable.newsCountdown, 20);
  assert.equal(enable.activeNews.index, 0);
});

test('news replacement applies old bias before the trigger and new bias on the next tick', () => {
  const state = game.newGame({ seed: 1213, nowMs: 0 });
  state.newsCountdown = 1;
  state.activeNews = { index: 0, lifetime: 3, text: 'Rate outlook shifts' };
  const before = structuredClone(state);
  let call = 0;
  const triggered = game.tick(state, 0, () => call++ < 70 ? .5 : [.2, 0, 0][call - 71]);
  const first = triggered.markets.sim.pairs['EUR/USD'].quote;
  assert.ok(Math.abs(first - before.markets.sim.pairs['EUR/USD'].quote * (1 - .00045 * .8)) < 1e-12);
  assert.equal(triggered.activeNews.index, 1);
  assert.equal(triggered.activeNews.lifetime, 4);
  assert.equal(triggered.newsCountdown, 24);
  assert.equal(triggered.newsFeed[0].index, 1);
  assert.deepEqual(state, before);
  const next = game.tick(triggered, 0, () => .5);
  assert.ok(Math.abs(next.markets.sim.pairs['EUR/USD'].quote - first * (1 + .00035 * .8)) < 1e-12);
  assert.equal(next.activeNews.lifetime, 3);
});

test('every news bias affects both markets even when the feed is hidden', () => {
  const biases = [
    [-.00045, -.00035, .00038, .00030, 0, -.00042, .00025],
    [.00035, .00030, -.00035, -.00025, 0, .00028, -.00020],
    [-.00025, -.00032, -.00022, -.00018, 0, -.00050, .00030],
    [0, 0, 0, 0, 0, 0, 0],
    [-.00028, -.00016, 0, 0, 0, .00020, -.00034],
    [0, 0, 0, 0, 0, 0, 0]
  ];
  for (let event = 0; event < biases.length; event++) {
    const state = game.newGame({ seed: 1215, nowMs: 0 });
    state.activeNews = { index: event, lifetime: 3, text: 'independent fixture' };
    state.newsEnabled = false;
    state.newsCountdown = 10;
    const next = game.tick(state, 0, () => .5);
    for (const [m, market] of ['sim', 'challengeSim'].entries()) for (let p = 0; p < 7; p++) {
      const pair = game.PAIRS[p][0];
      const open = state.markets[market].pairs[pair].quote;
      const expected = open * (1 + Math.sin(p * 2 + m * .7) * .00036 + biases[event][p] * .8);
      assert.ok(Math.abs(next.markets[market].pairs[pair].quote - expected) < 1e-10, `${event}/${market}/${pair}`);
    }
    assert.equal(next.newsFeed.length, 0);
    assert.equal(next.activeNews.lifetime, 2);
  }
});

test('simulated news feed retains only the newest forty generated events', () => {
  let state = game.newGame({ seed: 1216, nowMs: 0 });
  for (let i = 1; i <= 41; i++) {
    state.newsCountdown = 1;
    state = game.tick(state, i * 1500, () => .5);
  }
  assert.equal(state.newsFeed.length, 40);
  assert.deepEqual(state.newsFeed.map((item) => item.tick), Array.from({ length: 40 }, (_, i) => 41 - i));
  assert.ok(state.newsFeed.every((item) => item.index === 3));
  assert.equal(game.validateSnapshot(state), true);
});

test('news lifetime includes trigger tick and its last effect precedes clearing', () => {
  let state = game.newGame({ seed: 1217, nowMs: 0 });
  state.newsCountdown = 1;
  let draws = 0;
  state = game.tick(state, 0, () => draws++ < 70 ? .5 : 0);
  assert.equal(state.activeNews.lifetime, 4);
  for (const remaining of [3, 2, 1]) {
    state = game.tick(state, 0, () => .5);
    assert.equal(state.activeNews.lifetime, remaining);
  }
  const before = state.markets.sim.pairs['EUR/USD'].quote;
  state = game.tick(state, 0, () => .5);
  assert.equal(state.activeNews, null);
  assert.ok(Math.abs(state.markets.sim.pairs['EUR/USD'].quote - before * (1 - .00045 * .8)) < 1e-12);
  const after = state.markets.sim.pairs['EUR/USD'].quote;
  state = game.tick(state, 0, () => .5);
  assert.ok(Math.abs(state.markets.sim.pairs['EUR/USD'].quote - after) < 1e-12);
});

test('hidden feed preserves existing entries while generated news has identical market effects', () => {
  let visible = game.newGame({ seed: 1218, nowMs: 0 });
  visible.newsCountdown = 1;
  visible = game.tick(visible, 0, () => .5);
  visible.newsCountdown = 1;
  const hidden = game.setNewsSettings(visible, { enabled: false });
  const feed = structuredClone(hidden.newsFeed);
  const visibleNext = game.tick(visible, 0, () => .5);
  const hiddenNext = game.tick(hidden, 0, () => .5);
  assert.deepEqual(hiddenNext.newsFeed, feed);
  assert.equal(visibleNext.newsFeed.length, 2);
  assert.deepEqual(hiddenNext.markets, visibleNext.markets);
  assert.deepEqual(hiddenNext.activeNews, visibleNext.activeNews);
  assert.equal(hiddenNext.newsCountdown, visibleNext.newsCountdown);
});

test('risk pause freezes active news and feed until repair resumes simulation', () => {
  let state = game.newGame({ seed: 1220, nowMs: 0 });
  state.newsCountdown = 1;
  let draws = 0;
  state = game.tick(state, 0, () => draws++ < 70 ? .5 : 0);
  state = game.open(state, 'long');
  const position = state.accounts.sim.positions[0];
  achievementQuote(state, 'sim', position.pair, position.entry * .969);
  state = game.checkRisk(state);
  assert.ok(state.pendingRisk);
  const before = structuredClone(state);
  assert.equal(game.tick(state, 1500, () => { throw Error('paused tick drew randomness'); }), state);
  assert.deepEqual(state, before);
  state = game.resolveRisk(state, { action: 'cash', amount: 100 });
  assert.equal(state.pendingRisk, null);
  state = game.tick(state, 1500, () => .5);
  assert.equal(state.newsCountdown, 23);
  assert.equal(state.activeNews.lifetime, 3);
  assert.deepEqual(state.newsFeed, before.newsFeed);
});

test('risk uses per-position P/L, pauses on first warning, allows cash repair and liquidates after a warned gap', () => {
  let state = game.newGame({ seed: 38, nowMs: 0 });
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  const id = state.accounts.sim.positions[0].id;
  const entry = state.accounts.sim.positions[0].entry;
  state.markets.sim.pairs['EUR/USD'].quote = entry * 0.4;
  state = game.checkRisk(state);
  assert.equal(state.pendingRisk.positionId, id);
  assert.equal(state.accounts.sim.positions.length, 1);
  const repaired = game.resolveRisk(state, { action: 'cash', amount: 8000 });
  assert.equal(repaired.pendingRisk, null);
  assert.equal(repaired.accounts.sim.positions[0].margin, 8500);
  let gap = { ...state, pendingRisk: null, accounts: { ...state.accounts, sim: { ...state.accounts.sim, positions: [{ ...state.accounts.sim.positions[0], warned: true }] } } };
  gap = game.checkRisk(gap);
  assert.equal(gap.accounts.sim.positions.length, 0);
});

test('risk warning re-arms below .55, triggers at .60, and a first .80 gap warns before liquidation', () => {
  let base = game.open(game.newGame({ seed: 904, nowMs: 0 }), { pair: 'EUR/USD', side: 'long', margin: 1000, leverage: 1 });
  base.accounts.sim.positions[0].entry = 1;
  const at = (quote, warned) => {
    const state = structuredClone(base);
    state.accounts.sim.positions[0].warned = warned;
    state.markets.sim.pairs['EUR/USD'].quote = quote;
    return game.checkRisk(state);
  };
  assert.equal(at(.4001, false).pendingRisk, null);
  assert.ok(at(.4, false).pendingRisk);
  assert.equal(at(.45, true).accounts.sim.positions[0].warned, true);
  assert.equal(at(.4501, true).accounts.sim.positions[0].warned, false);
  const firstGap = at(.2, false);
  assert.ok(firstGap.pendingRisk);
  assert.equal(firstGap.accounts.sim.positions.length, 1);
  const dismissed = game.resolveRisk(firstGap, { action: 'dismiss' });
  assert.equal(dismissed.accounts.sim.positions.length, 0);
  assert.equal(dismissed.accounts.sim.records[0].liquidation, true);
  assert.equal(at(.2, true).accounts.sim.positions.length, 0);
});

test('loan rate tiers, compounding and repayment bounds use principal and cents', () => {
  const base = game.newGame({ seed: 905, nowMs: 0 });
  for (const [amount, rate] of [[1,.0001], [10000,.0001], [10000.01,.0002], [50000,.0002], [50000.01,.0003], [100000,.0003], [100000.01,.0004], [200000,.0004]]) {
    assert.equal(game.borrow(base, amount).accounts.sim.rate, rate);
  }
  assert.throws(() => game.borrow(base, 200000.01));
  let state = game.borrow(base, 50000);
  for (let i = 1; i <= 40; i++) {
    state = game.tick(state, i * 1500, () => .5);
    if (i === 20) assert.equal(state.accounts.sim.debt, 50010);
  }
  assert.equal(state.accounts.sim.debt, 50020);
  assert.throws(() => game.repay(state, .009));
  const partial = game.repay(state, .01);
  assert.equal(partial.accounts.sim.debt, 50019.99);
  const paid = game.repay(state, 50020);
  assert.equal(paid.accounts.sim.debt, 0);
  assert.equal(paid.accounts.sim.principal, 0);
  assert.equal(paid.accounts.sim.rate, 0);
});

test('risk suggestion, cash tolerance and borrowed repair boundaries preserve atomic state', () => {
  let state = game.open(game.newGame({ seed: 930, nowMs: 0 }), { pair: 'EUR/USD', side: 'long', margin: 1000, leverage: 1 });
  state.accounts.sim.positions[0].entry = 1;
  state.markets.sim.pairs['EUR/USD'].quote = .4;
  state = game.checkRisk(state);
  assert.equal(state.pendingRisk.suggestedAmount, 91);
  const before = structuredClone(state);
  assert.throws(() => game.resolveRisk(state, { action: 'cash', amount: .99 }));
  assert.throws(() => game.resolveRisk(state, { action: 'borrow', amount: 200000.01 }));
  assert.throws(() => game.resolveRisk(state, { action: 'cash', amount: state.accounts.sim.cash + .0011 }));
  assert.deepEqual(state, before);
  const cash = game.resolveRisk(state, { action: 'cash', amount: state.accounts.sim.cash + .001 });
  assert.equal(cash.accounts.sim.cash, 0);
  const borrowed = game.resolveRisk(state, { action: 'borrow', amount: 200000 });
  assert.equal(borrowed.accounts.sim.debt, 200000);
  assert.equal(borrowed.accounts.sim.positions[0].borrowed, true);
});

test('existing debt forbids another loan and borrowed risk repair without mutation', () => {
  let state = game.borrow(game.newGame({ seed: 1214, nowMs: 0 }), 10000);
  let before = structuredClone(state);
  assert.throws(() => game.borrow(state, 1), /Existing debt/);
  assert.deepEqual(state, before);
  state = game.open(state, 'long');
  const position = state.accounts.sim.positions[0];
  achievementQuote(state, 'sim', position.pair, position.entry * .969);
  state = game.checkRisk(state);
  assert.ok(state.pendingRisk);
  before = structuredClone(state);
  assert.throws(() => game.resolveRisk(state, { action: 'borrow', amount: 1 }), /unavailable/);
  assert.deepEqual(state, before);
  const repaired = game.resolveRisk(state, { action: 'cash', amount: 100 });
  assert.equal(repaired.accounts.sim.debt, 10000);
  assert.equal(repaired.accounts.sim.positions[0].margin, 600);
});

test('minimum borrowed risk repair preserves cash and adds one dollar of debt and margin', () => {
  let state = game.open(game.newGame({ seed: 1234, nowMs: 0 }), { pair: 'EUR/USD', side: 'long', margin: 1000, leverage: 1 });
  state.accounts.sim.positions[0].entry = 1;
  achievementQuote(state, 'sim', 'EUR/USD', .4);
  state = game.checkRisk(state);
  const before = structuredClone(state);
  const repaired = game.resolveRisk(state, { action: 'borrow', amount: 1 });
  assert.equal(repaired.accounts.sim.cash, before.accounts.sim.cash);
  assert.equal(repaired.accounts.sim.debt, 1);
  assert.equal(repaired.accounts.sim.principal, 1);
  assert.equal(repaired.accounts.sim.rate, .0001);
  assert.equal(repaired.accounts.sim.positions[0].margin, 1001);
  assert.equal(repaired.accounts.sim.positions[0].notional, 1000);
  assert.equal(repaired.accounts.sim.positions[0].borrowed, true);
  assert.equal(repaired.accounts.sim.records.length, 0);
  assert.equal(repaired.pendingRisk, null);
  assert.deepEqual(state, before);
});

test('cash margin top-up applies only to the selected position and leaves notional unchanged', () => {
  let state = game.open(game.newGame({ seed: 960, nowMs: 0 }), 'long');
  state = game.open(state, { pair: 'GBP/USD', side: 'short', margin: 100, leverage: 5 });
  const [first, second] = state.accounts.sim.positions;
  const cash = state.accounts.sim.cash;
  const next = game.addMargin(state, second.id, 50.25);
  assert.equal(next.accounts.sim.cash, cash - 50.25);
  assert.equal(next.accounts.sim.positions[0].margin, first.margin);
  assert.equal(next.accounts.sim.positions[1].margin, 150.25);
  assert.equal(next.accounts.sim.positions[1].notional, 500);
  const before = structuredClone(state);
  assert.throws(() => game.addMargin(state, second.id, .99));
  assert.throws(() => game.addMargin(state, second.id, cash + .0011));
  assert.deepEqual(state, before);
});

test('repayment tolerance and sub-half-cent cleanup clear all debt metadata', () => {
  const borrowed = game.borrow(game.newGame({ seed: 931, nowMs: 0 }), 100);
  borrowed.accounts.sim.debtTicks = 19;
  const almost = game.repay(borrowed, 99.996);
  assert.equal(almost.accounts.sim.debt, 0);
  assert.equal(almost.accounts.sim.principal, 0);
  assert.equal(almost.accounts.sim.rate, 0);
  assert.equal(almost.accounts.sim.debtTicks, 0);
  const tolerated = game.repay(borrowed, 100.001);
  assert.equal(tolerated.accounts.sim.debt, 0);
  assert.throws(() => game.repay(borrowed, 100.0011));
});

test('loan tiers accrue every 20 active simulation ticks and repayment clears debt', () => {
  let state = game.newGame({ seed: 39, nowMs: 0 });
  state = game.borrow(state, 10000);
  for (let i = 1; i <= 20; i += 1) state = game.tick(state, i * 1500, () => 0.5);
  assert.equal(state.accounts.sim.debt, 10001);
  const paid = game.repay(state, 10001);
  assert.equal(paid.accounts.sim.debt, 0);
  assert.equal(paid.accounts.sim.cash, state.accounts.sim.cash - 10001);
});

test('partially repaid loan remains a valid snapshot and continues accruing interest', () => {
  const borrowed = game.borrow(game.newGame({ seed: 701, nowMs: 0 }), 10000);
  let state = game.repay(borrowed, 5000);
  assert.equal(state.accounts.sim.debt, 5000);
  assert.equal(game.validateSnapshot(state), true);
  for (let i = 1; i <= 20; i++) state = game.tick(state, i * 1500, () => 0.5);
  assert.equal(state.accounts.sim.debt, 5000.5);
});

test('interest retains original principal tier after repayment and rounds each compounded day', () => {
  let state = game.borrow(game.newGame({ seed: 1225, nowMs: 0 }), 50000.01);
  state = game.repay(state, 40000);
  assert.equal(state.accounts.sim.principal, 50000.01);
  assert.equal(state.accounts.sim.rate, .0003);
  assert.ok(Math.abs(state.accounts.sim.debt - 10000.01) < 1e-8);
  for (let i = 1; i <= 40; i++) {
    state = game.tick(state, i * 1500, () => .5);
    if (i === 19) { assert.ok(Math.abs(state.accounts.sim.debt - 10000.01) < 1e-8); assert.equal(state.accounts.sim.debtTicks, 19); }
    if (i === 20) { assert.equal(state.accounts.sim.debt, 10003.01); assert.equal(state.accounts.sim.debtTicks, 0); }
  }
  assert.equal(state.accounts.sim.debt, 10006.01);
  assert.equal(state.accounts.sim.principal, 50000.01);
  assert.equal(state.accounts.sim.rate, .0003);
  let compound = game.borrow(game.newGame({ seed: 1226, nowMs: 0 }), 50000.01);
  for (let i = 1; i <= 60; i++) {
    compound = game.tick(compound, i * 1500, () => .5);
    if (i === 20) assert.equal(compound.accounts.sim.debt, 50015.01);
    if (i === 40) assert.equal(compound.accounts.sim.debt, 50030.01);
  }
  assert.equal(compound.accounts.sim.debt, 50045.02);
});

test('simulation debt day counter survives mode switches and risk pause until the twentieth active tick', () => {
  let state = game.borrow(game.newGame({ seed: 1227, nowMs: 0 }), 10000);
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  for (let i = 1; i <= 19; i++) state = game.tick(state, i * 1500, () => .5);
  assert.equal(state.accounts.sim.debtTicks, 19);
  state = game.startChallenge(state, '2026-11-13', 1228, 30000);
  for (let i = 0; i < 3; i++) state = game.tick(state, 30000 + i * 1500, () => .5);
  assert.equal(state.accounts.sim.debt, 10000);
  assert.equal(state.accounts.sim.debtTicks, 19);
  state = { ...state, mode: 'sim' };
  const position = state.accounts.sim.positions[0];
  achievementQuote(state, 'sim', position.pair, position.entry * .969);
  state = game.checkRisk(state);
  assert.ok(state.pendingRisk);
  const before = structuredClone(state);
  for (let i = 0; i < 4; i++) assert.equal(game.tick(state, 100000 + i * 1500), state);
  assert.deepEqual(state, before);
  state = game.resolveRisk(state, { action: 'cash', amount: 100 });
  assert.equal(state.pendingRisk, null);
  state = game.restore(JSON.parse(JSON.stringify(state)));
  state = game.tick(state, 200000, () => .5);
  assert.equal(state.accounts.sim.debt, 10001);
  assert.equal(state.accounts.sim.debtTicks, 0);
});

test('repayment respects cash-limited tolerance and rejects invalid values without mutation', () => {
  const state = game.borrow(game.newGame({ seed: 1229, nowMs: 0 }), 100);
  state.accounts.sim.cash = 10;
  const before = structuredClone(state);
  for (const amount of [.009, 10.0011, NaN, Infinity]) assert.throws(() => game.repay(state, amount));
  assert.deepEqual(state, before);
  const accepted = game.repay(state, 10.001);
  assert.equal(accepted.accounts.sim.cash, 0);
  assert.ok(Math.abs(accepted.accounts.sim.debt - 89.999) < 1e-10);
  assert.equal(accepted.accounts.sim.principal, 100);
  assert.equal(accepted.accounts.sim.rate, .0001);
  assert.deepEqual(state, before);
});

test('risk interruptions block normal model transitions in simulation challenge and battle', () => {
  for (const mode of ['sim', 'challenge', 'battle']) {
    let state = game.newGame({ seed: 1230, nowMs: 0 });
    if (mode === 'challenge') state = game.startChallenge(state, '2026-11-13', 1231, 0);
    if (mode === 'battle') state = game.selectBattle(state, 'franc-2015');
    state = game.open(state, 'long');
    const position = state.accounts[mode].positions[0];
    if (mode === 'battle') position.entry = state.battle.rows[0].price / .969;
    else achievementQuote(state, mode === 'challenge' ? 'challengeSim' : 'sim', position.pair, position.entry * .969);
    state = game.checkRisk(state);
    assert.ok(state.pendingRisk, mode);
    const before = structuredClone(state);
    for (const action of [
      () => game.tick(state, 1500), () => game.open(state, 'long'), () => game.close(state, position.id),
      () => game.addMargin(state, position.id, 1), () => game.borrow(state, 1), () => game.repay(state, 1),
      () => game.selectBattle(state, 'brexit-2016'), () => game.startChallenge(state, '2026-11-13', 1232, 0),
      () => game.resetMode(state, mode, 1233, 0), () => game.stepBattle(state), () => game.seekBattle(state, 1)
    ]) assert.equal(action(), state, mode);
    assert.deepEqual(state, before);
  }
});

test('battle selection, next-day, and slider replay synthetic rows without changing sim account', () => {
  const initial = game.newGame({ seed: 40, nowMs: 0 });
  const opened = game.open(initial, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  let selected = game.selectBattle(opened, 'brexit-2016');
  assert.equal(selected.mode, 'battle');
  assert.equal(selected.battle.index, 0);
  assert.equal(selected.selectedPair, 'GBP/USD');
  selected = game.open(selected, { pair: 'GBP/USD', side: 'long', margin: 500, leverage: 20 });
  const stepped = game.stepBattle(selected);
  assert.equal(stepped.battle.index, 1);
  assert.equal(stepped.accounts.sim.positions.length, 1);
  assert.equal(game.seekBattle(stepped, 4).battle.index, 4);
  assert.equal(game.selectBattle(stepped, 'franc-2015'), stepped);
});

test('battle positions use the selected synthetic row for floating P/L and close settlement', () => {
  let state = game.selectBattle(game.newGame({ seed: 57, nowMs: 0 }), 'brexit-2016');
  state = game.open(state, { pair: 'GBP/USD', side: 'long', margin: 500, leverage: 20 });
  const position = state.accounts.battle.positions[0];
  state = game.stepBattle(state);
  const expected = position.notional * (state.battle.rows[1].price / position.entry - 1);
  assert.ok(Math.abs(game.pnl(state, position.id) - expected) < 1e-8);
  const closed = game.close(state, position.id);
  assert.ok(Math.abs(closed.accounts.battle.records[0].pnl - expected) < 1e-8);
});

test('pending battle risk pauses next-day playback and slider movement', () => {
  let state = game.selectBattle(game.newGame({ seed: 58, nowMs: 0 }), 'brexit-2016');
  state = game.open(state, { pair: 'GBP/USD', side: 'long', margin: 500, leverage: 20 });
  state.accounts.battle.positions[0].entry = state.battle.rows[0].price * 1.1;
  state = game.checkRisk(state);
  assert.ok(state.pendingRisk);
  assert.equal(game.stepBattle(state), state);
  assert.equal(game.seekBattle(state, 10), state);
});

test('synthetic battle aggregation uses daily close, previous open and deterministic wick', () => {
  const daily = battles.rows('franc-2015');
  const weekly = battles.aggregate('franc-2015', 'week');
  const firstWeek = weekly[0];
  assert.equal(firstWeek.open, daily[0].price);
  assert.equal(firstWeek.close, daily.filter((row) => row.date >= '2014-12-01' && row.date <= '2014-12-07').slice(-1)[0].price);
  assert.ok(firstWeek.high > firstWeek.close && firstWeek.low < firstWeek.close);
  assert.deepEqual(weekly, battles.aggregate('franc-2015', 'week'));
  assert.ok(battles.aggregate('franc-2015', 'month').length < daily.length);
  assert.ok(battles.aggregate('franc-2015', 'day').length === daily.length);
});

test('weekly and monthly synthetic aggregation uses prior open, UTC Monday and exact FNV wick', () => {
  const daily = battles.rows('franc-2015');
  const week = battles.aggregate('franc-2015', 'week');
  const month = battles.aggregate('franc-2015', 'month');
  assert.equal(week[0].date, '2014-12-01');
  assert.equal(week[1].date, '2014-12-08');
  assert.equal(week[1].open, daily[6].price);
  assert.equal(week[0].close, daily[6].price);
  assert.equal(week[0].high, week[0].open + Math.abs(week[0].close) * (.00035 + .850 * .00095));
  assert.equal(month[0].date, '2014-12');
  assert.equal(month[0].close, daily[30].price);
  assert.equal(month[1].open, daily[30].price);
  assert.equal(month[0].low, month[0].close - Math.abs(month[0].close) * (.00035 + .954 * .00095));
});

test('daily battle candles use prior close and unsigned FNV date wicks', () => {
  const rows = battles.rows('franc-2015');
  const day = battles.aggregate('franc-2015', 'day', 1);
  assert.equal(day.length, 2);
  assert.equal(day[0].date, '2014-12-01');
  assert.equal(day[0].open, rows[0].price);
  assert.equal(day[0].close, rows[0].price);
  assert.equal(day[0].high, rows[0].price + Math.abs(rows[0].price) * (.00035 + .850 * .00095));
  assert.equal(day[1].date, '2014-12-02');
  assert.equal(day[1].open, rows[0].price);
  assert.equal(day[1].close, rows[1].price);
  assert.equal(day[1].low, rows[1].price - Math.abs(rows[1].price) * (.00035 + .231 * .00095));
});

test('W39 replay candles contain open and close for every event and period', () => {
  for (const event of battles.list()) for (const period of ['day', 'week', 'month']) {
    for (const candle of battles.aggregate(event.id, period)) {
      assert.ok(candle.high >= Math.max(candle.open, candle.close), `${event.id} ${period} ${candle.date} high`);
      assert.ok(candle.low <= Math.min(candle.open, candle.close), `${event.id} ${period} ${candle.date} low`);
    }
  }
  const candle = battles.aggregate('franc-2015', 'day')[1];
  const wick = Math.abs(candle.close) * (.00035 + .231 * .00095);
  assert.equal(candle.open, .9417);
  assert.ok(candle.close < candle.open);
  assert.equal(candle.high, candle.open + wick);
  assert.equal(candle.low, candle.close - wick);
});

test('each battle emits unseen dated news in order and replay makes it available again', () => {
  for (const event of battles.list()) {
    let state = game.selectBattle(game.newGame({ seed: 1237, nowMs: 0 }), event.id);
    assert.equal(state.battle.index, 0);
    assert.deepEqual(state.battle.shownNews, []);
    const dates = event.news.map((item) => item.date);
    for (let i = 0; i < dates.length; i++) {
      const index = state.battle.rows.findIndex((row) => row.date === dates[i]);
      state = game.seekBattle(state, index);
      assert.deepEqual(state.battle.news.map((item) => item.date), [dates[i]]);
      assert.deepEqual(state.battle.shownNews, dates.slice(0, i + 1));
    }
    state = game.seekBattle(state, 0);
    assert.deepEqual(state.battle.news, []);
    state = game.seekBattle(state, state.battle.rows.length - 1);
    assert.deepEqual(state.battle.news, []);
    state = game.selectBattle(state, event.id, false);
    assert.equal(state.battle.index, 0);
    assert.deepEqual(state.battle.shownNews, []);
    state = game.seekBattle(state, state.battle.rows.length - 1);
    assert.deepEqual(state.battle.news.map((item) => item.date), dates);
  }
});

test('battle chart aggregation excludes rows after the playback cursor', () => {
  const daily = battles.rows('franc-2015');
  const weekly = battles.aggregate('franc-2015', 'week', 2);
  assert.equal(weekly.length, 1);
  assert.equal(weekly[0].open, daily[0].price);
  assert.equal(weekly[0].close, daily[2].price);
});

test('battle seek emits each dated news once, charges forward rows, and does not refund backward', () => {
  let state = game.selectBattle(game.newGame({ seed: 922, nowMs: 0 }), 'franc-2015');
  state = game.borrow(state, 10000);
  state = game.seekBattle(state, 17);
  assert.equal(state.battle.rows[state.battle.index].date, '2014-12-18');
  assert.deepEqual(state.battle.news.map((item) => item.date), ['2014-12-18']);
  assert.equal(state.accounts.battle.debt, 10017);
  state = game.seekBattle(state, 45);
  assert.equal(state.accounts.battle.debt, 10045);
  assert.deepEqual(state.battle.news.map((item) => item.date), ['2015-01-12', '2015-01-15']);
  state = game.seekBattle(state, 1);
  assert.equal(state.accounts.battle.debt, 10045);
  state = game.seekBattle(state, 45);
  assert.equal(state.accounts.battle.debt, 10089.39);
  assert.deepEqual(state.battle.news, []);
  state = game.selectBattle(state, 'franc-2015', false);
  assert.equal(state.battle.index, 0);
  assert.deepEqual(state.battle.shownNews, []);
});

test('battle next day charges interest, counts loss, awards event date then opens one risk and emits news', () => {
  let state = game.selectBattle(game.newGame({ seed: 985, nowMs: 0 }), 'franc-2015');
  state = game.seekBattle(state, 44);
  assert.equal(state.battle.rows[state.battle.index].date, '2015-01-14');
  state = game.borrow(state, 10000);
  state = game.open(state, { pair: 'EUR/CHF', side: 'long', margin: 500, leverage: 20 });
  const position = state.accounts.battle.positions[0];
  position.entry = state.battle.rows[45].price / .96;
  const stepped = game.stepBattle(state);
  assert.equal(stepped.accounts.battle.debt, 10001);
  assert.equal(stepped.accounts.battle.positions[0].losingDays, 1);
  assert.equal(stepped.achievements['franc-date'], true);
  assert.equal(stepped.pendingRisk.positionId, position.id);
  assert.deepEqual(stepped.battle.news.map((item) => item.date), ['2015-01-15']);
  assert.equal(game.stepBattle(stepped), stepped);
  const slider = game.seekBattle(state, 45);
  assert.equal(slider.accounts.battle.debt, 10001);
  assert.equal(slider.accounts.battle.positions[0].losingDays, 0);
  assert.equal(slider.achievements['franc-date'], undefined);
  assert.equal(slider.pendingRisk.positionId, position.id);
  assert.deepEqual(slider.battle.news.map((item) => item.date), ['2015-01-15']);
});

test('battle resume preserves current row, while replay restarts only after positions close', () => {
  let state = game.selectBattle(game.newGame({ seed: 940, nowMs: 0 }), 'brexit-2016');
  state = game.seekBattle(state, 30);
  const saved = structuredClone(state.battle);
  state = { ...state, mode: 'sim' };
  state = game.selectBattle(state, 'brexit-2016', true);
  assert.equal(state.battle.index, 30);
  assert.deepEqual(state.battle.shownNews, saved.shownNews);
  state = game.open(state, { pair: 'GBP/USD', side: 'long', margin: 10, leverage: 1 });
  assert.equal(game.selectBattle(state, 'brexit-2016', false), state);
  assert.equal(game.selectBattle(state, 'franc-2015', false), state);
  state = game.close(state, state.accounts.battle.positions[0].id);
  state = game.selectBattle(state, 'brexit-2016', false);
  assert.equal(state.battle.index, 0);
  assert.deepEqual(state.battle.shownNews, []);
});

test('achievement state persists globally across a profitable close and new challenge', () => {
  let state = game.newGame({ seed: 41, nowMs: 0 });
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  const position = state.accounts.sim.positions[0];
  state.markets.sim.pairs['EUR/USD'].quote = position.entry * 1.01;
  state = game.close(state, position.id);
  assert.equal(state.achievements['profitable-close'], true);
  const next = game.startChallenge(state, '2026-11-11', 42, 1);
  assert.equal(next.achievements['profitable-close'], true);
});

test('mode reset is isolated, preserves global achievements and challenge attempts, and blocks active challenge reset', () => {
  const base = game.newGame({ seed: 43, nowMs: 0 });
  const challenge = game.startChallenge(base, '2026-11-11', 44, 1);
  assert.equal(game.resetMode(challenge, 'challenge', 45, 2), challenge);
  const retired = game.retireChallenge(challenge, '2026-11-11');
  retired.achievements.persist = true;
  const reset = game.resetMode(retired, 'sim', 46, 3);
  assert.equal(reset.accounts.sim.cash, 10000);
  assert.deepEqual(reset.accounts.challenge, retired.accounts.challenge);
  assert.deepEqual(reset.challenge, retired.challenge);
  assert.equal(reset.achievements.persist, true);
});

test('all eleven local achievement flags survive serialized restore and each mode reset', () => {
  const keys = ['equity-100k', 'near-high-long', 'borrowed-repair-liquidated', 'long-loss-180s', 'refused-risk-liquidated', 'franc-date', 'first-liquidation', 'large-loan', 'equity-1m', 'profitable-close', 'equity-minus-100k'];
  let state = game.newGame({ seed: 956, nowMs: 0 });
  for (const key of keys) state.achievements[key] = true;
  state = game.restore(JSON.parse(JSON.stringify(state)));
  for (const mode of ['sim', 'challenge', 'battle']) {
    state = game.resetMode(state, mode, 957, 0);
    assert.deepEqual(Object.keys(state.achievements).sort(), keys.slice().sort());
    assert.ok(keys.every((key) => state.achievements[key] === true));
  }
  assert.equal(state.achievements['creator-follow'], undefined);
});

test('resetting battle returns to simulation with a valid snapshot and preserves other accounts', () => {
  const state = game.selectBattle(game.newGame({ seed: 715, nowMs: 0 }), 'brexit-2016');
  const reset = game.resetMode(state, 'battle', 716, 1);
  assert.equal(reset.mode, 'sim');
  assert.equal(game.validateSnapshot(reset), true);
  assert.deepEqual(reset.accounts.sim, state.accounts.sim);
});

test('each inactive-mode reset preserves other accounts markets attempts and achievements', () => {
  let state = game.open(game.newGame({ seed: 1240, nowMs: 0 }), 'long');
  state = game.startChallenge(state, '2026-11-13', 1241, 1);
  state = game.open(state, 'long');
  state = game.retireChallenge(state, '2026-11-13');
  state = game.selectBattle(state, 'franc-2015');
  state = game.open(state, { pair: 'EUR/CHF', side: 'long', margin: 10, leverage: 1 });
  state.achievements['large-loan'] = true;
  const before = structuredClone(state);
  for (const mode of ['sim', 'challenge', 'battle']) {
    const next = game.resetMode(state, mode, 1242, 2);
    assert.deepEqual(state, before);
    for (const account of ['sim', 'challenge', 'battle'].filter((name) => name !== mode)) assert.deepEqual(next.accounts[account], before.accounts[account]);
    assert.equal(next.accounts[mode].cash, 10000);
    assert.equal(next.accounts[mode].positions.length, 0);
    assert.deepEqual(next.challenge, before.challenge);
    assert.deepEqual(next.achievements, before.achievements);
    if (mode !== 'sim') assert.deepEqual(next.markets.sim, before.markets.sim);
    if (mode !== 'challenge') assert.deepEqual(next.markets.challengeSim, before.markets.challengeSim);
    if (mode !== 'battle') assert.deepEqual(next.battle, before.battle);
    assert.equal(game.validateSnapshot(next), true);
  }
});

test('dismissed risk followed by liquidation records the local predicate', () => {
  let state = game.newGame({ seed: 47, nowMs: 0 });
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  const p = state.accounts.sim.positions[0];
  state.markets.sim.pairs[p.pair].quote = p.entry * 0.96;
  state = game.checkRisk(state);
  state = game.resolveRisk(state, { action: 'dismiss' });
  state.markets.sim.pairs[p.pair].quote = p.entry * 0.5;
  state = game.checkRisk(state);
  assert.equal(state.accounts.sim.positions.length, 0);
  assert.equal(state.achievements['refused-risk-liquidated'], true);
});

test('loan principal threshold unlocks a global achievement', () => {
  const state = game.borrow(game.newGame({ seed: 48, nowMs: 0 }), 100000);
  assert.equal(state.achievements['large-loan'], true);
});

test('large loan taken to repair a risk position unlocks the loan achievement', () => {
  let state = game.open(game.newGame({ seed: 718, nowMs: 0 }), 'long');
  const position = state.accounts.sim.positions[0];
  state.markets.sim.pairs[position.pair].quote = position.entry * 0.969;
  state = game.checkRisk(state);
  const repaired = game.resolveRisk(state, { action: 'borrow', amount: 100000 });
  assert.equal(repaired.achievements['large-loan'], true);
  assert.equal(repaired.accounts.sim.debt, 100000);
});

test('challenge blocks borrowed risk repair but permits eligible own-cash repair', () => {
  let state = game.startChallenge(game.newGame({ seed: 49, nowMs: 0 }), '2026-11-11', 50, 1);
  const beforeLoan = structuredClone(state);
  assert.throws(() => game.borrow(state, 1));
  assert.deepEqual(state, beforeLoan);
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  const position = state.accounts.challenge.positions[0];
  state.markets.challengeSim.pairs['EUR/USD'].quote = position.entry * 0.96;
  state = game.checkRisk(state);
  const beforeRepair = structuredClone(state);
  assert.throws(() => game.resolveRisk(state, { action: 'borrow', amount: 1000 }));
  assert.deepEqual(state, beforeRepair);
  const repaired = game.resolveRisk(state, { action: 'cash', amount: 250 });
  assert.equal(repaired.accounts.challenge.positions.length, 1);
  assert.equal(repaired.accounts.challenge.positions[0].margin, 750);
  assert.equal(repaired.accounts.challenge.debt, 0);
});

test('snapshot validation rejects challenge debt or borrowed positions to prevent forbidden loan restore', () => {
  const state = game.startChallenge(game.newGame({ seed: 954, nowMs: 0 }), '2026-11-11', 955, 1);
  const debt = structuredClone(state);
  Object.assign(debt.accounts.challenge, { debt: 100, principal: 100, rate: .0001 });
  assert.equal(game.validateSnapshot(debt), false);
  const opened = game.open(state, 'long');
  opened.accounts.challenge.positions[0].borrowed = true;
  assert.equal(game.validateSnapshot(opened), false);
});

test('cash risk repair keeps original notional and produces a valid resumable snapshot', () => {
  let state = game.open(game.newGame({ seed: 702, nowMs: 0 }), { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  const position = state.accounts.sim.positions[0];
  const data = state.markets.sim.pairs[position.pair];
  const bar = data.history[data.history.length - 1];
  bar.close = position.entry * 0.96;
  bar.low = Math.min(bar.low, bar.close);
  data.quote = bar.close;
  state = game.checkRisk(state);
  const repaired = game.resolveRisk(state, { action: 'cash', amount: 500 });
  assert.equal(repaired.accounts.sim.positions[0].notional, 10000);
  assert.equal(game.validateSnapshot(repaired), true);
  assert.doesNotThrow(() => game.tick(repaired, 1500, () => 0.5));
});

test('risk scan continues after liquidating a warned position and shows the next warning', () => {
  let state = game.newGame({ seed: 703, nowMs: 0 });
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  const [first, second] = state.accounts.sim.positions;
  first.warned = true;
  state.markets.sim.pairs['EUR/USD'].quote = first.entry * 0.96;
  const next = game.checkRisk(state);
  assert.equal(next.accounts.sim.positions.length, 1);
  assert.equal(next.pendingRisk.positionId, second.id);
});

test('sequential warnings repair the first position and defer the second without duplicate modal', () => {
  let state = game.newGame({ seed: 983, nowMs: 0 });
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 1000, leverage: 1 });
  state = game.open(state, { pair: 'GBP/USD', side: 'long', margin: 1000, leverage: 1 });
  const [first, second] = state.accounts.sim.positions;
  first.entry = 1; second.entry = 1;
  achievementQuote(state, 'sim', first.pair, .4);
  achievementQuote(state, 'sim', second.pair, .4);
  const cash = state.accounts.sim.cash;
  state = game.checkRisk(state);
  assert.equal(state.pendingRisk.positionId, first.id);
  assert.equal(state.pendingRisk.suggestedAmount, 91);
  assert.equal(state.accounts.sim.positions[0].warned, true);
  assert.equal(state.accounts.sim.positions[1].warned, false);
  assert.equal(game.tick(state, 0), state);
  assert.equal(game.open(state, 'long'), state);
  state = game.resolveRisk(state, { action: 'cash', amount: 100 });
  assert.equal(state.accounts.sim.cash, cash - 100);
  assert.equal(state.accounts.sim.positions[0].margin, 1100);
  assert.equal(state.accounts.sim.positions[0].warned, false);
  assert.equal(state.pendingRisk.positionId, second.id);
  assert.equal(state.accounts.sim.records.length, 0);
  state = game.resolveRisk(state, { action: 'dismiss' });
  assert.equal(state.pendingRisk, null);
  assert.equal(state.accounts.sim.positions[1].refused, true);
  assert.equal(state.accounts.sim.positions.length, 2);
  assert.equal(state.accounts.sim.records.length, 0);
});

test('pending risk blocks ordinary account and mode transitions until resolved', () => {
  let state = game.open(game.newGame({ seed: 801, nowMs: 0 }), 'long');
  const position = state.accounts.sim.positions[0];
  state.markets.sim.pairs[position.pair].quote = position.entry * 0.969;
  state = game.checkRisk(state);
  assert.ok(state.pendingRisk);
  const before = structuredClone(state);
  for (const transition of [
    () => game.close(state, position.id),
    () => game.borrow(state, 100),
    () => game.repay(state, 1),
    () => game.startChallenge(state, '2026-11-11', 802, 1),
    () => game.selectBattle(state, 'franc-2015'),
    () => game.resetMode(state, 'sim', 803, 1),
  ]) assert.equal(transition(), state);
  assert.deepEqual(state, before);
});

test('remaining applicable achievement predicates persist on order, timed loss, and equity checks', () => {
  let state = game.newGame({ seed: 51, nowMs: 0 });
  const bars = state.markets.sim.pairs['EUR/USD'].history.slice(-40);
  const recentHigh = Math.max(...bars.map((bar) => bar.high));
  const market = state.markets.sim.pairs['EUR/USD'];
  const last = market.history[market.history.length - 1];
  last.close = recentHigh * 0.999;
  last.high = Math.max(last.open, last.close) * 1.001;
  last.low = Math.min(last.open, last.close) * 0.999;
  market.quote = last.close;
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 10, leverage: 1 });
  assert.equal(state.achievements['near-high-long'], true);
  state.accounts.sim.cash = 111000;
  state = game.tick(state, 1500, () => 0.5);
  assert.equal(state.achievements['equity-100k'], true);
  state.accounts.sim.cash = 1010000;
  state = game.tick(state, 3000, () => 0.5);
  assert.equal(state.achievements['equity-1m'], true);
  state.accounts.sim.cash = -100001;
  state = game.tick(state, 4500, () => 0.5);
  assert.equal(state.achievements['equity-minus-100k'], true);
});

test('equity achievements unlock at exact boundaries on tick but not on slider', () => {
  for (const [cash, key, awarded] of [[109999.99, 'equity-100k', false], [110000, 'equity-100k', true], [1009999.99, 'equity-1m', false], [1010000, 'equity-1m', true], [-89999.99, 'equity-minus-100k', false], [-90000, 'equity-minus-100k', true]]) {
    const state = game.newGame({ seed: 923, nowMs: 0 });
    state.accounts.sim.cash = cash;
    const next = game.tick(state, 1500, () => .5);
    assert.equal(!!next.achievements[key], awarded, `${cash}/${key}`);
  }
  let battle = game.selectBattle(game.newGame({ seed: 924, nowMs: 0 }), 'franc-2015');
  battle.accounts.battle.cash = 110000;
  battle = game.seekBattle(battle, 1);
  assert.equal(battle.achievements['equity-100k'], undefined);
  battle = game.stepBattle(battle);
  assert.equal(battle.achievements['equity-100k'], true);
});

test('achievement matrix: three equity boundaries unlock at ticks and manual-close checkpoints and remain global', () => {
  const cases = [
    ['equity-100k', 109999.99, 110000],
    ['equity-1m', 1009999.99, 1010000],
    ['equity-minus-100k', -89999.99, -90000]
  ];
  for (const [key, miss, exact] of cases) {
    for (const [cash, expected] of [[miss, false], [exact, true]]) {
      const state = game.newGame({ seed: 970, nowMs: 0 });
      state.accounts.sim.cash = cash;
      const ticked = game.tick(state, 0, () => .5);
      assert.equal(!!ticked.achievements[key], expected, `${key}/${cash}`);
      if (expected) {
        achievementSurvivesRestoreAndReset(ticked, key);
        assert.equal(game.tick(ticked, 1500, () => .5).achievements[key], true);
      }
      let closed = game.open(game.newGame({ seed: 971, nowMs: 0 }), { pair: 'EUR/USD', side: 'long', margin: 10, leverage: 1 });
      closed.accounts.sim.cash = cash - 10;
      closed = game.close(closed, closed.accounts.sim.positions[0].id);
      assert.equal(!!closed.achievements[key], expected, `close/${key}/${cash}`);
      if (expected) achievementSurvivesRestoreAndReset(closed, key);
    }
  }
});

test('achievement matrix: playback slider does not check any equity boundary but next day does', () => {
  for (const [key, cash] of [['equity-100k', 110000], ['equity-1m', 1010000], ['equity-minus-100k', -90000]]) {
    let state = game.selectBattle(game.newGame({ seed: 979, nowMs: 0 }), 'brexit-2016');
    state.accounts.battle.cash = cash;
    state = game.seekBattle(state, 1);
    assert.equal(state.achievements[key], undefined);
    state = game.stepBattle(state);
    assert.equal(state.achievements[key], true);
    achievementSurvivesRestoreAndReset(state, key);
  }
});

test('large-loan achievement respects the exact original principal threshold', () => {
  const base = game.newGame({ seed: 925, nowMs: 0 });
  assert.equal(game.borrow(base, 99999.99).achievements['large-loan'], undefined);
  assert.equal(game.borrow(base, 100000).achievements['large-loan'], true);
});

test('achievement matrix: principal threshold includes risk-loan path and survives repayment', () => {
  let state = game.open(game.newGame({ seed: 974, nowMs: 0 }), 'long');
  const position = state.accounts.sim.positions[0];
  achievementQuote(state, 'sim', position.pair, position.entry * .969);
  state = game.checkRisk(state);
  const below = game.resolveRisk(state, { action: 'borrow', amount: 99999.99 });
  assert.equal(below.achievements['large-loan'], undefined);
  let exact = game.resolveRisk(state, { action: 'borrow', amount: 100000 });
  assert.equal(exact.achievements['large-loan'], true);
  exact = game.repay(exact, 1000);
  assert.equal(exact.achievements['large-loan'], true);
  achievementSurvivesRestoreAndReset(exact, 'large-loan');
});

test('achievement matrix: a profitable open position or flat close is not a profitable manual close', () => {
  let open = game.open(game.newGame({ seed: 975, nowMs: 0 }), 'long');
  const position = open.accounts.sim.positions[0];
  achievementQuote(open, 'sim', position.pair, position.entry * 1.01);
  assert.ok(game.pnl(open, position.id) > 0);
  assert.equal(open.achievements['profitable-close'], undefined);
  const flat = structuredClone(open);
  achievementQuote(flat, 'sim', position.pair, position.entry);
  const noProfit = game.close(flat, position.id);
  assert.equal(noProfit.accounts.sim.records[0].pnl, 0);
  assert.equal(noProfit.achievements['profitable-close'], undefined);
  const closed = game.close(open, position.id);
  assert.ok(closed.accounts.sim.records[0].pnl > 0);
  assert.equal(closed.accounts.sim.records[0].liquidation, false);
  assert.equal(closed.achievements['profitable-close'], true);
  assert.equal(game.close(closed, position.id), closed);
  achievementSurvivesRestoreAndReset(closed, 'profitable-close');
});

test('achievement matrix: losing open position is not first liquidation until gap warning is dismissed', () => {
  let state = game.open(game.newGame({ seed: 976, nowMs: 0 }), 'long');
  const position = state.accounts.sim.positions[0];
  achievementQuote(state, 'sim', position.pair, position.entry * .95);
  assert.ok(game.pnl(state, position.id) < 0);
  assert.equal(state.achievements['first-liquidation'], undefined);
  state = game.checkRisk(state);
  assert.ok(state.pendingRisk);
  assert.equal(state.achievements['first-liquidation'], undefined);
  state = game.resolveRisk(state, { action: 'dismiss' });
  assert.equal(state.achievements['first-liquidation'], true);
  assert.equal(state.accounts.sim.records.filter((record) => record.liquidation).length, 1);
  assert.equal(game.resolveRisk(state, { action: 'dismiss' }), state);
  achievementSurvivesRestoreAndReset(state, 'first-liquidation');
});

test('near-high achievement checks long entry against only last 40 sim candle highs', () => {
  const base = game.newGame({ seed: 934, nowMs: 0 });
  const data = base.markets.sim.pairs['EUR/USD'];
  data.history.forEach((bar) => { bar.open = 1; bar.close = 1; bar.low = .9; bar.high = 1; });
  data.history[data.history.length - 41].high = 10;
  data.history.at(-1).high = 1.002;
  data.quote = .999;
  const open = (quote, side) => {
    const state = structuredClone(base);
    state.markets.sim.pairs['EUR/USD'].quote = quote;
    return game.open(state, { pair: 'EUR/USD', side, margin: 10, leverage: 1 });
  };
  assert.equal(open(1.002 * .998, 'long').achievements['near-high-long'], true);
  assert.equal(open(1.002 * .998 - .000001, 'long').achievements['near-high-long'], undefined);
  assert.equal(open(1.002, 'short').achievements['near-high-long'], undefined);
});

test('near-high achievement in replay uses recent rows rather than sim candle highs', () => {
  let state = game.selectBattle(game.newGame({ seed: 935, nowMs: 0 }), 'franc-2015');
  state = game.seekBattle(state, 50);
  state.markets.sim.pairs['EUR/CHF'].history.forEach((bar) => { bar.high = 100; });
  const rows = state.battle.rows;
  const high = Math.max(...rows.slice(11, 51).map((row) => row.price));
  rows[50].price = high * .998;
  const opened = game.open(state, { pair: 'EUR/CHF', side: 'long', margin: 10, leverage: 1 });
  assert.equal(opened.achievements['near-high-long'], true);
  const inverse = structuredClone(state);
  inverse.battle.rows[50].price -= .00001;
  assert.equal(game.open(inverse, { pair: 'EUR/CHF', side: 'long', margin: 10, leverage: 1 }).achievements['near-high-long'], undefined);
});

test('achievement matrix: pair-specific long high boundary awards once and persists', () => {
  const state = game.newGame({ seed: 977, nowMs: 0 });
  for (const pair of ['EUR/USD', 'GBP/USD']) {
    const data = state.markets.sim.pairs[pair];
    data.history.forEach((bar) => { bar.open = 1; bar.close = 1; bar.low = .9; bar.high = pair === 'GBP/USD' ? 3 : 1; });
    data.quote = 1;
  }
  achievementQuote(state, 'sim', 'EUR/USD', .998);
  const long = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 10, leverage: 1 });
  assert.equal(long.achievements['near-high-long'], true);
  const short = game.open(state, { pair: 'EUR/USD', side: 'short', margin: 10, leverage: 1 });
  assert.equal(short.achievements['near-high-long'], undefined);
  const otherPair = game.open(state, { pair: 'GBP/USD', side: 'long', margin: 10, leverage: 1 });
  assert.equal(otherPair.achievements['near-high-long'], undefined);
  const miss = structuredClone(state);
  achievementQuote(miss, 'sim', 'EUR/USD', .997999);
  assert.equal(game.open(miss, { pair: 'EUR/USD', side: 'long', margin: 10, leverage: 1 }).achievements['near-high-long'], undefined);
  const again = game.open(long, { pair: 'EUR/USD', side: 'long', margin: 10, leverage: 1 });
  assert.equal(Object.keys(again.achievements).filter((key) => key === 'near-high-long').length, 1);
  achievementSurvivesRestoreAndReset(again, 'near-high-long');
});

test('profitable close excludes liquidation and reset preserves earned achievements', () => {
  let positive = game.open(game.newGame({ seed: 926, nowMs: 0 }), 'long');
  const position = positive.accounts.sim.positions[0];
  positive.markets.sim.pairs[position.pair].quote = position.entry * 1.01;
  positive = game.close(positive, position.id);
  assert.equal(positive.achievements['profitable-close'], true);
  const reset = game.resetMode(positive, 'sim', 927, 0);
  assert.equal(reset.achievements['profitable-close'], true);
  let liquidated = game.open(game.newGame({ seed: 928, nowMs: 0 }), 'long');
  liquidated.accounts.sim.positions[0].warned = true;
  liquidated.markets.sim.pairs['EUR/USD'].quote = liquidated.accounts.sim.positions[0].entry * .95;
  liquidated = game.checkRisk(liquidated);
  assert.equal(liquidated.achievements['first-liquidation'], true);
  assert.equal(liquidated.achievements['profitable-close'], undefined);
});

test('borrowed and refused achievements belong only to the liquidated position', () => {
  let state = game.newGame({ seed: 936, nowMs: 0 });
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 500, leverage: 20 });
  state = game.open(state, { pair: 'GBP/USD', side: 'long', margin: 500, leverage: 20 });
  const [first, second] = state.accounts.sim.positions;
  second.borrowed = true; second.refused = true;
  first.warned = true;
  state.markets.sim.pairs[first.pair].quote = first.entry * .95;
  state = game.checkRisk(state);
  assert.equal(state.accounts.sim.positions.length, 1);
  assert.equal(state.achievements['first-liquidation'], true);
  assert.equal(state.achievements['borrowed-repair-liquidated'], undefined);
  assert.equal(state.achievements['refused-risk-liquidated'], undefined);
  const survivor = state.accounts.sim.positions[0];
  survivor.warned = true;
  state.markets.sim.pairs[survivor.pair].quote = survivor.entry * .95;
  state = game.checkRisk(state);
  assert.equal(state.achievements['borrowed-repair-liquidated'], true);
  assert.equal(state.achievements['refused-risk-liquidated'], true);
});

test('achievement matrix: borrowed repair unlocks only when that repaired position is liquidated', () => {
  let state = game.open(game.newGame({ seed: 972, nowMs: 0 }), 'long');
  const id = state.accounts.sim.positions[0].id;
  const entry = state.accounts.sim.positions[0].entry;
  achievementQuote(state, 'sim', 'EUR/USD', entry * .96);
  state = game.checkRisk(state);
  const borrowed = game.resolveRisk(state, { action: 'borrow', amount: 300 });
  assert.equal(borrowed.achievements['borrowed-repair-liquidated'], undefined);
  const cash = game.resolveRisk(state, { action: 'cash', amount: 300 });
  assert.equal(cash.accounts.sim.positions[0].borrowed, false);
  achievementQuote(cash, 'sim', 'EUR/USD', entry * .93);
  let cashRisk = game.checkRisk(cash);
  cashRisk = game.resolveRisk(cashRisk, { action: 'dismiss' });
  assert.equal(cashRisk.achievements['borrowed-repair-liquidated'], undefined);
  achievementQuote(borrowed, 'sim', 'EUR/USD', entry * .93);
  let warning = game.checkRisk(borrowed);
  assert.equal(warning.pendingRisk.positionId, id);
  warning = game.resolveRisk(warning, { action: 'dismiss' });
  assert.equal(warning.accounts.sim.positions.length, 0);
  assert.equal(warning.achievements['borrowed-repair-liquidated'], true);
  assert.equal(game.close(warning, id), warning);
  achievementSurvivesRestoreAndReset(warning, 'borrowed-repair-liquidated');
});

test('achievement matrix: dismissed warning alone is insufficient; same position must later liquidate', () => {
  let state = game.open(game.newGame({ seed: 973, nowMs: 0 }), 'long');
  const position = state.accounts.sim.positions[0];
  achievementQuote(state, 'sim', position.pair, position.entry * .969);
  state = game.checkRisk(state);
  state = game.resolveRisk(state, { action: 'dismiss' });
  assert.equal(state.achievements['refused-risk-liquidated'], undefined);
  assert.equal(state.accounts.sim.positions[0].refused, true);
  achievementQuote(state, 'sim', position.pair, position.entry * .95);
  state = game.checkRisk(state);
  assert.equal(state.accounts.sim.positions.length, 0);
  assert.equal(state.achievements['refused-risk-liquidated'], true);
  assert.equal(game.close(state, position.id), state);
  achievementSurvivesRestoreAndReset(state, 'refused-risk-liquidated');
});

test('achievement matrix: dismissal on one position cannot credit liquidation of another', () => {
  let state = game.open(game.newGame({ seed: 980, nowMs: 0 }), 'long');
  state = game.open(state, { pair: 'GBP/USD', side: 'long', margin: 500, leverage: 20 });
  const [first, second] = state.accounts.sim.positions;
  achievementQuote(state, 'sim', first.pair, first.entry * .969);
  state = game.checkRisk(state);
  state = game.resolveRisk(state, { action: 'dismiss' });
  assert.equal(state.accounts.sim.positions[0].refused, true);
  achievementQuote(state, 'sim', second.pair, second.entry * .969);
  state = game.checkRisk(state);
  assert.equal(state.pendingRisk.positionId, second.id);
  state = game.resolveRisk(state, { action: 'cash', amount: 1 });
  assert.equal(state.accounts.sim.positions[1].refused, false);
  achievementQuote(state, 'sim', second.pair, second.entry * .95);
  state = game.checkRisk(state);
  assert.equal(state.accounts.sim.positions.length, 1);
  assert.equal(state.accounts.sim.positions[0].id, first.id);
  assert.equal(state.achievements['refused-risk-liquidated'], undefined);
});

test('nonconsecutive losing simulation time accumulates toward the local predicate', () => {
  let state = game.newGame({ seed: 52, nowMs: 0 });
  state = game.open(state, { pair: 'EUR/USD', side: 'long', margin: 10, leverage: 1 });
  const position = state.accounts.sim.positions[0];
  position.losingMs = 177000;
  const setMarket = (quote) => {
    const data = state.markets.sim.pairs[position.pair];
    const last = data.history[data.history.length - 1];
    last.close = quote;
    last.high = Math.max(last.open, quote) * 1.001;
    last.low = Math.min(last.open, quote) * 0.999;
    data.quote = quote;
  };
  setMarket(position.entry * 0.98);
  state = game.tick(state, 1500, () => 0.5);
  assert.equal(state.accounts.sim.positions[0].losingMs, 178500);
  setMarket(position.entry * 1.02);
  state = game.tick(state, 3000, () => 0.5);
  assert.equal(state.accounts.sim.positions[0].losingMs, 178500);
  setMarket(position.entry * 0.98);
  state = game.tick(state, 4500, () => 0.5);
  assert.equal(state.achievements['long-loss-180s'], true);
});

test('achievement matrix: 180000ms losing time crosses only on another losing tick and persists', () => {
  let state = game.open(game.newGame({ seed: 978, nowMs: 0 }), { pair: 'EUR/USD', side: 'long', margin: 10, leverage: 1 });
  const position = state.accounts.sim.positions[0];
  position.losingMs = 177000;
  achievementQuote(state, 'sim', position.pair, position.entry * .99);
  state = game.tick(state, 0, () => .5);
  assert.equal(state.accounts.sim.positions[0].losingMs, 178500);
  assert.equal(state.achievements['long-loss-180s'], undefined);
  achievementQuote(state, 'sim', position.pair, position.entry * 1.01);
  state = game.tick(state, 0, () => .5);
  assert.equal(state.accounts.sim.positions[0].losingMs, 178500);
  achievementQuote(state, 'sim', position.pair, position.entry * .99);
  state = game.tick(state, 0, () => .5);
  assert.equal(state.accounts.sim.positions[0].losingMs, 180000);
  assert.equal(state.achievements['long-loss-180s'], true);
  const next = game.tick(state, 0, () => .5);
  assert.equal(Object.keys(next.achievements).filter((key) => key === 'long-loss-180s').length, 1);
  achievementSurvivesRestoreAndReset(next, 'long-loss-180s');
});

test('fourteen losing replay days do not unlock, and a profitable day does not reset their count', () => {
  let state = game.selectBattle(game.newGame({ seed: 937, nowMs: 0 }), 'franc-2015');
  state = game.open(state, { pair: 'EUR/CHF', side: 'long', margin: 10, leverage: 1 });
  for (let i = 0; i < 14; i++) {
    state.accounts.battle.positions[0].entry = state.battle.rows[state.battle.index + 1].price * 1.01;
    state = game.stepBattle(state);
  }
  assert.equal(state.accounts.battle.positions[0].losingDays, 14);
  assert.equal(state.achievements['long-loss-180s'], undefined);
  state.accounts.battle.positions[0].entry = state.battle.rows[state.battle.index + 1].price * .99;
  state = game.stepBattle(state);
  assert.equal(state.accounts.battle.positions[0].losingDays, 14);
  state.accounts.battle.positions[0].entry = state.battle.rows[state.battle.index + 1].price * 1.01;
  state = game.stepBattle(state);
  assert.equal(state.accounts.battle.positions[0].losingDays, 15);
  assert.equal(state.achievements['long-loss-180s'], true);
});

test('franc next-day playback unlock is based on sequence date, not slider movement', () => {
  let state = game.selectBattle(game.newGame({ seed: 53, nowMs: 0 }), 'franc-2015');
  state = game.seekBattle(state, state.battle.rows.findIndex((row) => row.date === '2015-01-14'));
  assert.equal(state.achievements['franc-date'], undefined);
  state = game.stepBattle(state);
  assert.equal(state.achievements['franc-date'], true);
});

test('event-date achievement excludes other events and does not duplicate after later steps', () => {
  let other = game.selectBattle(game.newGame({ seed: 962, nowMs: 0 }), 'brexit-2016');
  other = game.seekBattle(other, other.battle.rows.findIndex((row) => row.date === '2016-06-23'));
  other = game.stepBattle(other);
  assert.equal(other.achievements['franc-date'], undefined);
  let franc = game.selectBattle(game.newGame({ seed: 963, nowMs: 0 }), 'franc-2015');
  franc = game.seekBattle(franc, franc.battle.rows.findIndex((row) => row.date === '2015-01-13'));
  franc = game.stepBattle(franc);
  assert.equal(franc.achievements['franc-date'], undefined);
  franc = game.stepBattle(franc);
  assert.equal(franc.achievements['franc-date'], true);
  const before = structuredClone(franc.achievements);
  franc = game.stepBattle(franc);
  assert.deepEqual(franc.achievements, before);
  const reset = game.resetMode(franc, 'battle', 964, 0);
  assert.equal(game.restore(reset).achievements['franc-date'], true);
});
