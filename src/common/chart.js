function makeChart(history) {
  if (!Array.isArray(history) || history.length === 0) return '';
  // Keep the text sparkline within the Band 10 content width.
  if (history.length > 20) history = history.slice(-20);
  const values = history.map((item) => typeof item === 'number' ? item : item && Number.isFinite(item.close) ? item.close : item && item.price).filter(Number.isFinite);
  if (values.length === 0) return '';
  const bars = '▁▂▃▄▅▆▇█';
  const low = Math.min.apply(null, values);
  const high = Math.max.apply(null, values);
  const range = high - low;
  return values.map((value) => {
    const index = range === 0 ? 3 : Math.round((value - low) / range * 7);
    return bars.charAt(index);
  }).join('');
}

module.exports = { makeChart };
