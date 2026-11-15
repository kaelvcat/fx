function normalizeSeed(seed) {
  if (!Number.isSafeInteger(seed)) throw new TypeError('Seed must be a safe integer');
  return (seed >>> 0) || 0x6d2b79f5;
}

function create(seed) {
  return normalizeSeed(seed);
}

function next(state) {
  if (!Number.isInteger(state) || state <= 0 || state > 0xffffffff) throw new TypeError('Invalid random state');
  let value = state >>> 0;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  value >>>= 0;
  return { state: value || 0x6d2b79f5, value: (value >>> 0) / 0x100000000 };
}

let freshCounter = 0;
function freshSeed(nowMs) {
  if (!Number.isFinite(nowMs)) throw new TypeError('Invalid seed time');
  freshCounter = (freshCounter + 1) >>> 0;
  return normalizeSeed((Math.floor(nowMs) ^ (freshCounter * 0x9e3779b9)) >>> 0);
}

module.exports = { create, next, freshSeed };
