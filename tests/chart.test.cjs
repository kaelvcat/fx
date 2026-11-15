const test = require('node:test');
const assert = require('node:assert/strict');
const { makeChart } = require('../src/common/chart.js');

test('renders an empty history safely', () => {
  assert.equal(makeChart([]), '');
});

test('renders a single observation and flat history at a stable middle height', () => {
  assert.equal(makeChart([1.09298]), '▄');
  assert.equal(makeChart([1, 1, 1]), '▄▄▄');
});

test('maps a rising history from low to high bars', () => {
  assert.equal(makeChart([1, 2]), '▁█');
});

test('renders OHLC close values and bounds long display series', () => {
  assert.equal(makeChart([{ open: 0.5, close: 1 }, { open: 3, close: 2 }]), '▁█');
  assert.ok(makeChart(Array.from({ length: 200 }, (_, close) => ({ close }))).length <= 20);
});

test('renders synthetic battle rows from their price field', () => {
  assert.equal(makeChart([{ price: 1 }, { price: 2 }, { price: 3 }]), '▁▅█');
});

test('sparkline retains the newest 20 data points for the bounded 20-cell chart', () => {
  assert.equal(makeChart(Array.from({ length: 30 }, (_, value) => value)).length, 20);
  assert.equal(makeChart([1000, ...Array(20).fill(1)]), '▄'.repeat(20));
});
