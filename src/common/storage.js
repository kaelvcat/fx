const KEY = 'fx-offline-save-v1';
const VERSION = 1;

function create(backend, validate) {
  if (!backend || typeof backend.get !== 'function' || typeof backend.set !== 'function') throw new TypeError('Storage backend must provide get and set');
  const valid = validate || (() => true);
  let pending = Promise.resolve();
  return {
    async load() {
      try {
        await pending;
        const value = await backend.get(KEY);
        if (value == null) return { ok: true, value: null };
        if (!value || value.version !== VERSION || !valid(value.snapshot)) return { ok: false, error: 'Invalid or unsupported save' };
        return { ok: true, value: value.snapshot };
      } catch (error) { return { ok: false, error: String(error && error.message || error) }; }
    },
    async save(snapshot) {
      try {
        if (!valid(snapshot)) return { ok: false, error: 'Invalid snapshot' };
        const value = JSON.parse(JSON.stringify({ version: VERSION, snapshot }));
        const write = pending.then(() => backend.set(KEY, value));
        pending = write.catch(() => {});
        await write;
        return { ok: true };
      } catch (error) { return { ok: false, error: String(error && error.message || error) }; }
    }
  };
}

// Vela's documented callback API accepts and returns strings, not objects.
function velaBackend(platform) {
  if (!platform || typeof platform.get !== 'function' || typeof platform.set !== 'function') throw new TypeError('Invalid Vela storage');
  function call(method, options) {
    return new Promise((resolve, reject) => {
      platform[method]({ ...options, success: resolve, fail: (message, code) => reject(new Error(String(message) + ' (' + code + ')')) });
    });
  }
  return {
    async get(key) {
      const value = await call('get', { key });
      return value === '' ? null : JSON.parse(value);
    },
    set(key, value) { return call('set', { key, value: JSON.stringify(value) }); }
  };
}

module.exports = { create, velaBackend, KEY, VERSION };
