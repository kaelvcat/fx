const random = require('./random.js');
const battles = require('./battles.js');

const INITIAL_CASH = 10000;
const HISTORY_LIMIT = 150;
const PAIRS = [
  ['EUR/USD', 1.08742, 5], ['GBP/USD', 1.27486, 5], ['USD/JPY', 149.382, 3],
  ['USD/CHF', 0.88521, 5], ['EUR/CHF', 0.94170, 5], ['AUD/USD', 0.65432, 5], ['USD/CAD', 1.37185, 5]
];
const NEWS_BIAS = [
  [-.00045, -.00035, .00038, .00030, 0, -.00042, .00025],
  [.00035, .00030, -.00035, -.00025, 0, .00028, -.00020],
  [-.00025, -.00032, -.00022, -.00018, 0, -.00050, .00030],
  [0, 0, 0, 0, 0, 0, 0],
  [-.00028, -.00016, 0, 0, 0, .00020, -.00034],
  [0, 0, 0, 0, 0, 0, 0]
];
const NEWS_LABELS = ['Rate outlook shifts', 'Currency demand rises', 'Growth concerns deepen', 'Market briefing', 'Trade balance note', 'Quiet market update'];

function draw(state) {
  const next = random.next(state.rng);
  state.rng = next.state;
  return next.value;
}

function market(state, name, index) {
  const pairs = {};
  PAIRS.forEach(([code, quote], pairIndex) => {
    let previous = quote;
    const history = [];
    for (let i = 0; i < 76; i += 1) {
      const open = previous;
      const wave = Math.sin(i * 0.43 + pairIndex * 1.9) * 0.0008 + Math.cos(i * 0.19 + pairIndex) * 0.00055;
      const close = open * (1 + wave + (draw(state) - 0.5) * 0.0019);
      const spread = open * (0.0005 + draw(state) * 0.00065);
      history.push({ open, close, high: Math.max(open, close) + spread, low: Math.min(open, close) - spread });
      previous = close;
    }
    pairs[code] = { quote: previous, history };
  });
  return { name, index, pairs };
}
function freshAccount() { return { cash: INITIAL_CASH, positions: [], records: [], debt: 0, principal: 0, rate: 0, debtTicks: 0 }; }
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function validDateKey(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}
function settlementDate(state, nowMs) {
  if (nowMs === undefined) return null;
  const value = nowMs;
  if (!Number.isFinite(value) || Math.abs(value) > 8640000000000000) throw new TypeError('Invalid settlement time');
  const date = new Date(value);
  return String(date.getFullYear()).padStart(4, '0') + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
}
function award(state, key) { state.achievements[key] = true; }
function equity(state, account, marketName) {
  const floating = account.positions.reduce((total, position) => total + positionPnl(state, position, marketName), 0);
  const margin = account.positions.reduce((total, position) => total + position.margin, 0);
  return account.cash + margin + floating - account.debt;
}
function accountEquity(state) {
  return equity(state, currentAccount(state), state.mode === 'challenge' ? 'challengeSim' : state.mode === 'battle' ? 'battle' : 'sim');
}
function updateEquityAchievements(state, account, marketName) {
  const profit = equity(state, account, marketName) - INITIAL_CASH;
  if (profit >= 100000) award(state, 'equity-100k');
  if (profit >= 1000000) award(state, 'equity-1m');
  if (profit <= -100000) award(state, 'equity-minus-100k');
}

function newGame(options) {
  const opts = options || {};
  const nowMs = opts.nowMs;
  if (!Number.isFinite(nowMs) || Math.abs(nowMs) > 8640000000000000) throw new TypeError('Invalid time');
  const seed = opts.seed;
  const state = {
    version: 1, rng: random.create(seed), tickCount: 0, timePhase: ((nowMs % 1500) + 1500) % 1500, recordClockMs: nowMs,
    cash: INITIAL_CASH, selectedPair: 'EUR/USD', mode: 'sim', ended: false,
    accounts: { sim: freshAccount(), challenge: freshAccount(), battle: freshAccount() },
    markets: null, battle: { selectedId: '', index: 0, rows: [], shownNews: [] }, activeNews: null, newsCountdown: 8, newsFrequency: 'mid', newsEnabled: true, newsFeed: [], pendingRisk: null,
    challenge: { dateKey: '', attempts: 0, active: false, results: [] }, achievements: {}
  };
  state.newsCountdown = 8 + Math.floor(draw(state) * 8);
  state.markets = { sim: market(state, 'sim', 0), challengeSim: market(state, 'challengeSim', 1) };
  return state;
}

function tick(state, nowMs, injectedDraw, recordTimeMs) {
  if (!validateSnapshot(state) || !Number.isFinite(nowMs)) throw new TypeError('Invalid tick');
  if (recordTimeMs !== undefined) settlementDate(state, recordTimeMs);
  if (state.pendingRisk) return state;
  const next = clone(state);
  next.tickCount += 1;
  const rand = () => {
    const value = injectedDraw ? injectedDraw() : draw(next);
    if (!Number.isFinite(value) || value < 0 || value >= 1) throw new TypeError('Random draw must be in [0, 1)');
    return value;
  };
  ['sim', 'challengeSim'].forEach((marketName, marketIndex) => {
    const m = next.markets[marketName];
    PAIRS.forEach(([code], p) => {
      const candles = m.pairs[code].history;
      const open = candles[candles.length - 1].close;
      const drift = Math.sin(nowMs / 13000 + p * 2 + marketIndex * 0.7) * 0.00036;
      let jump = 0;
      if (rand() < 0.018) jump = (rand() - 0.5) * 0.019;
      const bias = next.activeNews ? NEWS_BIAS[next.activeNews.index][p] || 0 : 0;
      let effect = bias * (0.25 + rand() * 1.1);
      if (rand() < 0.24) effect *= -0.6;
      const close = Math.max(open * 0.5, open * (1 + drift + jump + effect + (rand() - 0.5) * 0.0042));
      const wick = open * (rand() * 0.0007 + 0.00015);
      candles.push({ open, close, high: Math.max(open, close) + wick, low: Math.min(open, close) - wick });
      if (candles.length > HISTORY_LIMIT) candles.shift();
      m.pairs[code].quote = close;
    });
  });
  if (next.mode === 'sim' || next.mode === 'challenge') {
    if (next.mode === 'sim' || next.challenge.active) next.newsCountdown -= 1;
    if (next.activeNews) {
      next.activeNews.lifetime -= 1;
      if (next.activeNews.lifetime <= 0) next.activeNews = null;
    }
    if ((next.mode === 'sim' || next.challenge.active) && next.newsCountdown <= 0) {
      const eventIndex = Math.floor(rand() * NEWS_BIAS.length);
      const lifetime = 5 + Math.floor(rand() * 4);
      next.newsCountdown = next.newsFrequency === 'low' ? 80 + Math.floor(rand() * 81) : next.newsFrequency === 'high' ? 10 + Math.floor(rand() * 11) : 24 + Math.floor(rand() * 21);
      next.activeNews = { index: eventIndex, lifetime, text: NEWS_LABELS[eventIndex] };
      if (next.newsEnabled !== false) next.newsFeed = [{ index: eventIndex, text: NEWS_LABELS[eventIndex], tick: next.tickCount }, ...next.newsFeed].slice(0, 40);
      next.activeNews.lifetime -= 1;
      if (next.activeNews.lifetime <= 0) next.activeNews = null;
    }
  }
  const account = currentAccount(next);
  if (next.mode === 'sim' && account.debt > 0) {
    account.debtTicks += 1;
    if (account.debtTicks >= 20) {
      account.debtTicks = 0;
      account.debt = Math.round((account.debt + Math.round(account.debt * account.rate * 100) / 100) * 100) / 100;
    }
  }
  const accountMarket = next.mode === 'challenge' ? 'challengeSim' : next.mode === 'battle' ? 'battle' : 'sim';
  if (next.mode !== 'battle') account.positions.forEach((position) => {
    if (positionPnl(next, position, accountMarket) < 0) position.losingMs += 1500;
    if (position.losingMs >= 180000) award(next, 'long-loss-180s');
  });
  updateEquityAchievements(next, account, accountMarket);
  return checkRisk(next, recordTimeMs);
}

function validateSnapshot(value) {
  if (!value || value.version !== 1 || !Number.isInteger(value.rng) || value.rng <= 0 || value.rng > 0xffffffff ||
      !Number.isInteger(value.tickCount) || value.tickCount < 0 || !Number.isFinite(value.timePhase) || value.timePhase < 0 || value.timePhase >= 1500 ||
      !['sim', 'challenge', 'battle'].includes(value.mode) || typeof value.selectedPair !== 'string' || !PAIRS.some((p) => p[0] === value.selectedPair)) return false;
  if (value.recordClockMs !== undefined && (!Number.isFinite(value.recordClockMs) || Math.abs(value.recordClockMs) > 8640000000000000)) return false;
  if (!value.markets || !value.accounts || !value.challenge || !value.achievements || typeof value.achievements !== 'object' || Array.isArray(value.achievements) ||
      !Number.isFinite(value.newsCountdown) || value.newsCountdown < 0 || !['low', 'mid', 'high'].includes(value.newsFrequency) ||
      !Array.isArray(value.newsFeed) || value.newsFeed.length > 40 || !value.battle || !Array.isArray(value.battle.rows) ||
      !Number.isInteger(value.battle.index) || value.battle.index < 0 || value.battle.index >= Math.max(1, value.battle.rows.length) ||
      !Array.isArray(value.battle.shownNews)) return false;
  if (value.activeNews && (!Number.isInteger(value.activeNews.index) || value.activeNews.index < 0 || value.activeNews.index >= NEWS_BIAS.length ||
      !Number.isInteger(value.activeNews.lifetime) || value.activeNews.lifetime < 1 || typeof value.activeNews.text !== 'string')) return false;
  if (value.newsEnabled !== undefined && typeof value.newsEnabled !== 'boolean') return false;
  if (value.pendingRisk && (!Number.isFinite(value.pendingRisk.positionId) || !Number.isFinite(value.pendingRisk.ratio) || !Number.isFinite(value.pendingRisk.suggestedAmount))) return false;
  if (value.battle.rows.length > 400 || value.battle.rows.some((row, index, rows) => !row || typeof row.date !== 'string' || !Number.isFinite(row.price) || row.price <= 0 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || (index > 0 && row.date <= rows[index - 1].date))) return false;
  const battleEvent = value.battle.selectedId ? battles.list().find((item) => item.id === value.battle.selectedId) : null;
  if (value.battle.selectedId && (!battleEvent || !value.battle.rows.length || value.battle.rows[0].date !== battleEvent.start || value.battle.rows[value.battle.rows.length - 1].date !== battleEvent.end)) return false;
  if (!value.battle.selectedId && (value.battle.rows.length || value.battle.index !== 0 || value.battle.shownNews.length)) return false;
  if (value.mode === 'battle' && (!battleEvent || value.selectedPair !== battleEvent.pair)) return false;
  if (value.newsFeed.some((item) => !item || !Number.isInteger(item.index) || item.index < 0 || item.index >= NEWS_LABELS.length || item.text !== NEWS_LABELS[item.index] || !Number.isInteger(item.tick) || item.tick < 0 || item.tick > value.tickCount)) return false;
  if (value.battle.shownNews.some((date, index, dates) => typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || dates.indexOf(date) !== index || !battleEvent || !battleEvent.news.some((entry) => entry.date === date))) return false;
  if (value.battle.news && (!Array.isArray(value.battle.news) || value.battle.news.some((entry) => !entry || !battleEvent || !battleEvent.news.some((known) => known.date === entry.date && known.label === entry.label)))) return false;
  if (value.battle.playing !== undefined && typeof value.battle.playing !== 'boolean') return false;
  if (value.battle.period !== undefined && !['day', 'week', 'month'].includes(value.battle.period)) return false;
  for (const marketName of ['sim', 'challengeSim']) {
    const marketValue = value.markets[marketName];
    if (!marketValue || !marketValue.pairs) return false;
    for (const [pair] of PAIRS) {
      const data = marketValue.pairs[pair];
      if (!data || !Number.isFinite(data.quote) || data.quote <= 0 || !Array.isArray(data.history) || data.history.length < 1 || data.history.length > HISTORY_LIMIT) return false;
      if (!data.history.every((bar) => bar && ['open', 'close', 'high', 'low'].every((key) => Number.isFinite(bar[key]) && bar[key] > 0) && bar.high >= Math.max(bar.open, bar.close) && bar.low <= Math.min(bar.open, bar.close))) return false;
      if (data.quote !== data.history[data.history.length - 1].close) return false;
    }
  }
  for (const name of ['sim', 'challenge', 'battle']) {
    const account = value.accounts[name];
    if (!account || !Number.isFinite(account.cash) || !Array.isArray(account.positions) || !Array.isArray(account.records) || account.records.length > 25 ||
        !Number.isFinite(account.debt) || account.debt < 0 || !Number.isFinite(account.principal) || account.principal < 0 || !Number.isFinite(account.rate) || account.rate < 0 ||
        !Number.isInteger(account.debtTicks) || account.debtTicks < 0 || account.debtTicks >= 20) return false;
    if (name === 'challenge' && (account.positions.length > 5 || account.debt !== 0 || account.positions.some((position) => position && position.borrowed))) return false;
    if (account.debt === 0 ? account.principal !== 0 || account.rate !== 0 || account.debtTicks !== 0 : account.principal <= 0 || account.rate !== (account.principal <= 10000 ? .0001 : account.principal <= 50000 ? .0002 : account.principal <= 100000 ? .0003 : .0004)) return false;
    const positionIds = new Set();
    if (!account.positions.every((position) => {
      if (!position || !PAIRS.some((p) => p[0] === position.pair) || !['long', 'short'].includes(position.side) ||
          !['entry', 'margin', 'leverage', 'id', 'notional', 'losingMs', 'losingDays'].every((key) => Number.isFinite(position[key])) ||
          position.entry <= 0 || position.margin < 10 || !Number.isInteger(position.leverage) || position.leverage < 1 || position.leverage > 100 ||
          position.notional < 10 * position.leverage || position.notional > position.margin * position.leverage + 1e-8 || position.losingMs < 0 || !Number.isInteger(position.losingDays) || position.losingDays < 0 ||
          typeof position.warned !== 'boolean' || typeof position.borrowed !== 'boolean' || typeof position.refused !== 'boolean' || typeof position.nearHigh !== 'boolean' ||
          positionIds.has(position.id)) return false;
      positionIds.add(position.id);
      return true;
    })) return false;
    if (account.records.some((record) => !record || !PAIRS.some((p) => p[0] === record.pair) || !['long', 'short'].includes(record.side) || !Number.isFinite(record.pnl) || typeof record.liquidation !== 'boolean' || (record.date != null && typeof record.date !== 'string'))) return false;
  }
  const challenge = value.challenge;
  if ((challenge.dateKey !== '' && !validDateKey(challenge.dateKey)) || (challenge.active && (!validDateKey(challenge.dateKey) || challenge.attempts < 1))) return false;
  if (!Array.isArray(challenge.results) || challenge.results.some((entry, index, results) => !entry || !validDateKey(entry.date) || !Number.isFinite(entry.profit) ||
      !Number.isInteger(entry.score) || entry.score < -16777216 || entry.score > 16777215 || (index > 0 && entry.date < results[index - 1].date))) return false;
  if (value.pendingRisk) {
    const active = value.accounts[value.mode];
    if (!active.positions.some((position) => position.id === value.pendingRisk.positionId) || value.pendingRisk.ratio < 0 || value.pendingRisk.suggestedAmount < 1 || typeof value.pendingRisk.dismissed !== 'boolean') return false;
  }
  return typeof challenge.dateKey === 'string' && Number.isInteger(challenge.attempts) && challenge.attempts >= 0 && challenge.attempts <= 3 &&
    typeof challenge.active === 'boolean' && Array.isArray(challenge.results) &&
    Object.keys(value.achievements).every((key) => typeof value.achievements[key] === 'boolean');
}

function restore(value) {
  if (!validateSnapshot(value)) throw new TypeError('Invalid snapshot');
  const next = clone(value);
  const accounts = ['sim', 'challenge', 'battle'].map((name) => next.accounts[name]);
  accounts.forEach((account) => account.records.forEach((record) => {
    if (typeof record.date !== 'string' || !(validDateKey(record.date) || (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(record.date) && Number.isFinite(Date.parse(record.date)) && new Date(record.date).toISOString() === record.date))) record.date = null;
  }));
  if (accounts.some((account) => account.records.some((record) => !record.liquidation && record.pnl > 0))) award(next, 'profitable-close');
  return next;
}

function loadChallengeProgress(state, dateKey) {
  if (!validateSnapshot(state) || !validDateKey(dateKey)) throw new TypeError('Invalid challenge progress load');
  if (state.challenge.dateKey === dateKey) return state;
  const next = clone(state);
  next.accounts.challenge = freshAccount();
  next.challenge = { ...next.challenge, dateKey, attempts: 0, active: false };
  if (next.mode === 'challenge') next.pendingRisk = null;
  return next;
}

function currentAccount(state) { return state.accounts[state.mode] || state.accounts.sim; }
function setNewsSettings(state, input) {
  if (state.pendingRisk) return state;
  if (!input || (input.enabled !== undefined && typeof input.enabled !== 'boolean') || (input.frequency !== undefined && !['low', 'mid', 'high'].includes(input.frequency))) throw new TypeError('Invalid news settings');
  const next = clone(state);
  if (input.frequency !== undefined) next.newsFrequency = input.frequency;
  if (input.enabled !== undefined) {
    next.newsEnabled = input.enabled;
    if (input.enabled) next.newsCountdown = Math.min(next.newsCountdown, { low: 160, mid: 44, high: 20 }[next.newsFrequency]);
  }
  return next;
}
function currentPrice(state, pair) {
  if (state.mode === 'battle' && state.battle && state.battle.rows.length) {
    const selected = battles.list().find((item) => item.id === state.battle.selectedId);
    if (selected && selected.pair === (pair || state.selectedPair)) return state.battle.rows[state.battle.index].price;
  }
  const marketName = state.mode === 'challenge' ? 'challengeSim' : 'sim';
  return state.markets[marketName].pairs[pair || state.selectedPair].quote;
}
function positionPnl(state, position, marketName) {
  const name = marketName || (state.mode === 'challenge' ? 'challengeSim' : state.mode === 'battle' ? 'battle' : 'sim');
  const notional = Number.isFinite(position.notional) ? position.notional : position.margin * position.leverage;
  const quote = name === 'battle' ? currentPrice(state, position.pair) : state.markets[name].pairs[position.pair].quote;
  return notional * (position.side === 'long' ? 1 : -1) * (quote / position.entry - 1);
}
function pnl(state, position) {
  const account = currentAccount(state);
  const target = typeof position === 'number' ? account.positions.find((item) => item.id === position) : position;
  const selected = target ? [target] : position === undefined ? account.positions : [];
  return selected.reduce((sum, item) => sum + positionPnl(state, item), 0);
}
function liquidate(state, account, index, marketName, date) {
  const [position] = account.positions.splice(index, 1);
  const value = positionPnl(state, position, marketName);
  account.cash += position.margin + value;
  account.records.unshift({ pair: position.pair, side: position.side, pnl: value, liquidation: true, date });
  account.records = account.records.slice(0, 25);
  award(state, 'first-liquidation');
  if (position.borrowed) award(state, 'borrowed-repair-liquidated');
  if (position.refused) award(state, 'refused-risk-liquidated');
  return position;
}
function checkRisk(state, nowMs) {
  const date = settlementDate(state, nowMs);
  if (state.pendingRisk) return state;
  const next = clone(state);
  const account = currentAccount(next);
  const marketName = next.mode === 'challenge' ? 'challengeSim' : next.mode === 'battle' ? 'battle' : 'sim';
  for (let index = 0; index < account.positions.length; index += 1) {
    const position = account.positions[index];
    const lossRatio = Math.max(0, -positionPnl(next, position, marketName) / position.margin);
    if (lossRatio < 0.55) { position.warned = false; continue; }
    if (lossRatio >= 0.8 && position.warned) {
      liquidate(next, account, index, marketName, date);
      index -= 1;
      continue;
    }
    if (lossRatio >= 0.6 && !position.warned) {
      position.warned = true;
      next.pendingRisk = { positionId: position.id, ratio: lossRatio, suggestedAmount: Math.max(1, Math.ceil(-positionPnl(next, position, marketName) / 0.55 - position.margin)), dismissed: false };
      break;
    }
  }
  return next;
}
function resolveRisk(state, input, nowMs) {
  if (nowMs !== undefined) settlementDate(state, nowMs);
  if (!state.pendingRisk) return state;
  const next = clone(state);
  const account = currentAccount(next);
  const positionIndex = account.positions.findIndex((item) => item.id === next.pendingRisk.positionId);
  if (positionIndex < 0) { next.pendingRisk = null; return next; }
  const position = account.positions[positionIndex];
  if (input.action === 'cash' || input.action === 'borrow') {
    const amount = input.amount;
    if (!Number.isFinite(amount) || amount < 1) throw new RangeError('Repair amount must be at least $1');
    if (input.action === 'cash') {
      if (amount > account.cash + 0.001) throw new RangeError('Insufficient cash');
      account.cash = Math.max(0, account.cash - amount);
    } else {
      if (next.mode === 'challenge' || account.debt > 0 || amount > 200000) throw new RangeError('Borrowed repair unavailable');
      account.debt = amount; account.principal = amount;
      account.rate = amount <= 10000 ? .0001 : amount <= 50000 ? .0002 : amount <= 100000 ? .0003 : .0004;
      position.borrowed = true;
      if (amount >= 100000) award(next, 'large-loan');
    }
    position.margin += amount;
  } else if (input.action === 'dismiss') { next.pendingRisk.dismissed = true; position.refused = true; }
  else throw new TypeError('Unknown risk action');
  next.pendingRisk = null;
  return checkRisk(next, nowMs);
}
function open(state, order) {
  const input = typeof order === 'string' ? { pair: state.selectedPair, side: order, margin: 500, leverage: 20 } : order;
  if (!input) throw new TypeError('Invalid order');
  if (!PAIRS.some((p) => p[0] === input.pair)) throw new TypeError('Invalid order');
  const side = input.side;
  if (side !== 'long' && side !== 'short') throw new TypeError('Invalid order');
  if (!Number.isFinite(input.margin) || input.margin < 10) throw new TypeError('Invalid order');
  if (!Number.isInteger(input.leverage) || input.leverage < 1 || input.leverage > 100) throw new TypeError('Invalid order');
  const next = clone(state);
  const account = currentAccount(next);
  if (next.pendingRisk || (next.mode === 'challenge' && (!next.challenge.active || account.positions.length >= 5))) return state;
  const fee = input.margin * input.leverage * (0.00005 + input.leverage * 0.000005);
  if (input.margin + fee > account.cash + 0.001) return state;
  account.cash -= input.margin + fee;
  const entry = currentPrice(next, input.pair);
    const history = next.mode === 'battle' ? next.battle.rows.slice(Math.max(0, next.battle.index - 39), next.battle.index + 1).map((row) => row.price) : (next.mode === 'challenge' ? next.markets.challengeSim : next.markets.sim).pairs[input.pair].history.slice(-40).map((bar) => bar.high);
    const recentHigh = history.reduce((high, item) => Math.max(high, item), 0);
    const nearHigh = input.side === 'long' && entry >= recentHigh * 0.998;
    if (next.mode === 'battle' && input.pair !== next.selectedPair) return state;
  account.positions.push({ id: draw(next), pair: input.pair, side: input.side, entry, margin: input.margin, leverage: input.leverage, notional: input.margin * input.leverage, warned: false, borrowed: false, refused: false, nearHigh, losingMs: 0, losingDays: 0 });
  if (nearHigh) award(next, 'near-high-long');
  return next;
}
function close(state, positionId, nowMs) {
  const date = settlementDate(state, nowMs);
  if (state.pendingRisk) return state;
  const next = clone(state);
  const account = currentAccount(next);
  const index = account.positions.findIndex((item) => item.id === positionId || (positionId === undefined && account.positions.length === 1));
  if (index < 0) return state;
  const [position] = account.positions.splice(index, 1);
  const value = positionPnl(next, position);
  account.cash += position.margin + value;
  account.records.unshift({ pair: position.pair, side: position.side, pnl: value, liquidation: false, date });
  account.records = account.records.slice(0, 25);
  if (value > 0) award(next, 'profitable-close');
  if (position.nearHigh) award(next, 'near-high-long');
  updateEquityAchievements(next, account, next.mode === 'challenge' ? 'challengeSim' : next.mode === 'battle' ? 'battle' : 'sim');
  return next;
}
function addMargin(state, positionId, amount, nowMs) {
  if (nowMs !== undefined) settlementDate(state, nowMs);
  if (state.pendingRisk) return state;
  const account = currentAccount(state);
  if (!Number.isFinite(amount) || amount < 1 || amount > account.cash + 0.001) throw new RangeError('Invalid margin top-up');
  const index = account.positions.findIndex((position) => position.id === positionId);
  if (index < 0) return state;
  const next = clone(state);
  const target = currentAccount(next);
  target.cash = Math.max(0, target.cash - amount);
  target.positions[index].margin += amount;
  return checkRisk(next, nowMs);
}
function borrow(state, amount) {
  if (state.pendingRisk) return state;
  if (state.mode === 'challenge' || !Number.isFinite(amount) || amount < 1 || amount > 200000) throw new RangeError('Borrowing unavailable');
  const account = currentAccount(state);
  if (account.debt > 0) throw new RangeError('Existing debt');
  const next = JSON.parse(JSON.stringify(state));
  const loan = currentAccount(next);
  loan.debt = amount; loan.principal = amount; loan.cash += amount;
  loan.rate = amount <= 10000 ? 0.0001 : amount <= 50000 ? 0.0002 : amount <= 100000 ? 0.0003 : 0.0004;
  if (loan.principal >= 100000) award(next, 'large-loan');
  return next;
}
function repay(state, amount) {
  if (state.pendingRisk) return state;
  const account = currentAccount(state);
  if (!Number.isFinite(amount) || amount < 0.01 || amount > Math.min(account.cash, account.debt) + 0.001) throw new RangeError('Invalid repayment');
  const next = clone(state);
  const loan = currentAccount(next);
  loan.cash = Math.max(0, loan.cash - amount);
  loan.debt = Math.max(0, loan.debt - amount);
  if (loan.debt < 0.005) { loan.debt = 0; loan.principal = 0; loan.rate = 0; loan.debtTicks = 0; }
  return next;
}
function startChallenge(state, dateKey, seed, nowMs) {
  if (state.pendingRisk) return state;
  if (!Number.isFinite(nowMs) || !validDateKey(dateKey)) throw new TypeError('Invalid challenge start');
  if (state.challenge.active) {
    if (state.mode === 'challenge') return state;
    const resumed = clone(state);
    resumed.mode = 'challenge';
    return resumed;
  }
  const attempts = state.challenge.dateKey === dateKey ? state.challenge.attempts : 0;
  if (attempts >= 3) throw new RangeError('Daily challenge attempts exhausted');
  const next = clone(state);
  const challengeSeed = random.create(seed);
  const challengeMarketState = { rng: challengeSeed };
  next.markets.challengeSim = market(challengeMarketState, 'challengeSim', 1);
  next.accounts.challenge = freshAccount();
  next.mode = 'challenge';
  next.challenge = { ...state.challenge, dateKey, attempts: attempts + 1, active: true };
  return next;
}
function accrueDebtDay(account) {
  if (!account || account.debt <= 0) return;
  account.debt = Math.round((account.debt + Math.round(account.debt * account.rate * 100) / 100) * 100) / 100;
}
function emitBattleNews(state, rowIndex) {
  const event = battles.list().find((item) => item.id === state.battle.selectedId);
  if (!event) return state;
  const latestDate = state.battle.rows[rowIndex].date;
  const shown = state.battle.shownNews.slice();
  const fresh = event.news.filter((entry) => entry.date <= latestDate && !shown.includes(entry.date));
  fresh.forEach((entry) => shown.push(entry.date));
  state.battle.shownNews = shown;
  state.battle.news = fresh;
  return state;
}
function selectBattle(state, id, resume) {
  if (state.pendingRisk) return state;
  const event = battles.list().find((item) => item.id === id);
  if (!event) throw new TypeError('Unknown battle');
  const battleAccount = state.accounts.battle;
  if (battleAccount.positions.length && (!state.battle || state.battle.selectedId !== id || !resume)) return state;
  const next = clone(state);
  if (resume && next.battle.selectedId === id && next.battle.rows.length) {
    next.battle.index = Math.min(next.battle.index, next.battle.rows.length - 1);
  } else {
    next.battle = { selectedId: id, index: 0, rows: battles.rows(id), shownNews: [], news: [] };
  }
  next.selectedPair = event.pair;
  next.mode = 'battle';
  return emitBattleNews(next, next.battle.index);
}
function stepBattle(state, nowMs) {
  if (nowMs !== undefined) settlementDate(state, nowMs);
  if (state.pendingRisk || state.mode !== 'battle' || !state.battle.rows.length || state.battle.index >= state.battle.rows.length - 1) return state;
  const next = clone(state);
  next.battle.index += 1;
  const account = next.accounts.battle;
  accrueDebtDay(account);
  account.positions.forEach((position) => {
    if (positionPnl(next, position, 'battle') < 0) position.losingDays += 1;
    if (position.losingDays >= 15) award(next, 'long-loss-180s');
  });
  if (next.battle.selectedId === 'franc-2015' && next.battle.rows[next.battle.index].date >= '2015-01-15') award(next, 'franc-date');
  updateEquityAchievements(next, account, 'battle');
  return emitBattleNews(checkRisk(next, nowMs), next.battle.index);
}
function seekBattle(state, rowIndex, nowMs) {
  if (nowMs !== undefined) settlementDate(state, nowMs);
  if (state.pendingRisk) return state;
  if (state.mode !== 'battle' || !state.battle.rows.length || !Number.isInteger(rowIndex)) throw new TypeError('Invalid battle seek');
  const next = clone(state);
  const target = Math.max(0, Math.min(next.battle.rows.length - 1, rowIndex));
  for (let index = next.battle.index; index < target; index += 1) accrueDebtDay(next.accounts.battle);
  next.battle.index = target;
  return emitBattleNews(checkRisk(next, nowMs), target);
}
function retireChallenge(state, dateKey, nowMs) {
  const date = settlementDate(state, nowMs);
  if (state.pendingRisk) return state;
  if (!state.challenge.active || state.challenge.dateKey !== dateKey) return state;
  const next = clone(state);
  const challenge = next.accounts.challenge;
  while (challenge.positions.length) {
    const position = challenge.positions.shift();
    const value = positionPnl(next, position, 'challengeSim');
    challenge.cash += position.margin + value;
    challenge.records.unshift({ pair: position.pair, side: position.side, pnl: value, liquidation: false, date });
    challenge.records = challenge.records.slice(0, 25);
  }
  const profit = challenge.cash - INITIAL_CASH;
  const score = Math.max(-16777216, Math.min(16777215, Math.trunc(profit / 100)));
  next.challenge = { ...next.challenge, active: false, results: [...next.challenge.results, { date: dateKey, profit, score }].sort((a, b) => a.date.localeCompare(b.date)) };
  return next;
}
function reset(options) { return newGame(options); }
function resetMode(state, mode, seed, nowMs) {
  if (state.pendingRisk) return state;
  if (!['sim', 'challenge', 'battle'].includes(mode) || !Number.isFinite(nowMs)) throw new TypeError('Invalid reset request');
  if (mode === 'challenge' && state.challenge.active) return state;
  const next = clone(state);
  next.accounts[mode] = freshAccount();
  if (mode === 'sim') {
    const local = { rng: random.create(seed) };
    next.markets.sim = market(local, 'sim', 0);
  } else if (mode === 'challenge') {
    const local = { rng: random.create(seed) };
    next.markets.challengeSim = market(local, 'challengeSim', 1);
  } else next.battle = { selectedId: '', index: 0, rows: [], shownNews: [], news: [] };
  next.pendingRisk = null;
  next.mode = mode === 'battle' ? 'sim' : mode;
  return next;
}

module.exports = { INITIAL_CASH, HISTORY_LIMIT, PAIRS, newGame, tick, validateSnapshot, restore, loadChallengeProgress, reset, resetMode, open, close, addMargin, setNewsSettings, pnl, accountEquity, currentPrice, borrow, repay, checkRisk, resolveRisk, startChallenge, retireChallenge, selectBattle, stepBattle, seekBattle };
