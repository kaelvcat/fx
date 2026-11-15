const events = [
  { id: 'franc-2015', name: 'Franc policy shock', pair: 'EUR/CHF', eventDate: '2015-01-15', start: '2014-12-01', end: '2015-02-20', startPrice: 0.94170, endFactor: -0.18, news: [['2014-12-18','Policy outlook shifts'],['2015-01-12','Currency pressure builds'],['2015-01-15','Unexpected policy change']] },
  { id: 'brexit-2016', name: 'UK referendum volatility', pair: 'GBP/USD', eventDate: '2016-06-24', start: '2016-05-16', end: '2016-07-22', startPrice: 1.27486, endFactor: -0.08, news: [['2016-06-14','Campaign risk rises'],['2016-06-23','Vote uncertainty peaks'],['2016-06-24','Result drives volatility']] },
  { id: 'euro-2022', name: 'Euro-dollar parity pressure', pair: 'EUR/USD', eventDate: '2022-07-12', start: '2022-06-01', end: '2022-08-12', startPrice: 1.08742, endFactor: -0.06, news: [['2022-06-09','Policy outlook changes'],['2022-07-12','Exchange rate nears parity'],['2022-07-21','Rate expectations shift']] },
  { id: 'yen-2022', name: 'Yen intervention volatility', pair: 'USD/JPY', eventDate: '2022-09-22', start: '2022-08-15', end: '2022-10-28', startPrice: 149.382, endFactor: 0.07, news: [['2022-09-07','Currency warnings increase'],['2022-09-22','Officials enter the market'],['2022-10-21','Price swings intensify']] }
];

function rows(id) {
  const event = events.find((item) => item.id === id);
  if (!event) return [];
  const start = Date.parse(event.start + 'T00:00:00Z');
  const end = Date.parse(event.end + 'T00:00:00Z');
  const count = Math.round((end - start) / 86400000);
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count;
    const shaped = t + 0.18 * Math.sin(t * Math.PI * 2);
    return { date: new Date(start + i * 86400000).toISOString().slice(0, 10), price: event.startPrice * Math.max(0.1, 1 + event.endFactor * shaped) };
  });
}

function list() {
  return events.map(({ id, name, pair, eventDate, start, end, news }) => ({
    id, name, pair, eventDate, start, end, news: news.map(([date, label]) => ({ date, label })), provenance: 'Simulated sequence — not historical prices'
  }));
}

function hash(value) {
  let result = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) result = Math.imul(result ^ value.charCodeAt(index), 0x01000193) >>> 0;
  return result >>> 0;
}

function periodKey(date, period) {
  if (period === 'day') return date;
  if (period === 'month') return date.slice(0, 7);
  if (period !== 'week') throw new TypeError('Unsupported aggregation period');
  const time = Date.parse(date + 'T00:00:00Z');
  const day = new Date(time).getUTCDay();
  return new Date(time - ((day + 6) % 7) * 86400000).toISOString().slice(0, 10);
}

function aggregate(id, period, throughIndex) {
  const all = rows(id);
  const daily = throughIndex === undefined ? all : all.slice(0, Math.max(0, throughIndex + 1));
  if (!daily.length) return [];
  const groups = [];
  daily.forEach((row, index) => {
    const key = periodKey(row.date, period);
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      const open = index === 0 ? row.price : daily[index - 1].price;
      group = { key, date: key, open, close: row.price };
      groups.push(group);
    } else group.close = row.price;
  });
  return groups.map((group) => {
    const wick = Math.abs(group.close) * (0.00035 + (hash(group.key) % 1000) / 1000 * 0.00095);
    const upper = group.open > group.close ? group.open : group.close;
    const lower = group.open < group.close ? group.open : group.close;
    return { date: group.date, open: group.open, close: group.close, high: upper + wick, low: lower - wick };
  });
}

module.exports = { list, rows, aggregate };
