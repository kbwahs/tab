// Everything is stored on this device. A null nutrient means "unknown".
'use strict';

const NUTRIENTS = ['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium'];
const MEAL_NAMES = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];

const Store = (() => {
  const DATA = 'tab.v1';
  const USDA = 'tab.usdaKey';
  const BACKED_UP = 'tab.lastBackup';

  const empty = () => ({ version: 1, entries: [], products: {} });
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const amount = (v) => v === null || (Number.isFinite(v) && v >= 0);
  const nutrientsOk = (o) => isObject(o) && NUTRIENTS.every((k) => amount(o[k]));

  const entryOk = (e) => isObject(e)
    && typeof e.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date)
    && MEAL_NAMES.includes(e.meal) && typeof e.name === 'string' && typeof e.detail === 'string'
    && nutrientsOk(e);

  const productOk = (p) => isObject(p)
    && typeof p.code === 'string' && typeof p.name === 'string'
    && (p.per100 === null || nutrientsOk(p.per100))
    && (p.perServing === null || nutrientsOk(p.perServing));

  const valid = (d) => isObject(d) && d.version === 1
    && Array.isArray(d.entries) && d.entries.every(entryOk)
    && isObject(d.products) && Object.values(d.products).every(productOk);

  function load() {
    const raw = localStorage.getItem(DATA);
    if (!raw) return empty();
    try {
      const parsed = JSON.parse(raw);
      if (valid(parsed)) return parsed;
    } catch { /* handled below */ }
    // Keep the unreadable copy rather than overwriting it.
    localStorage.setItem(`${DATA}.unreadable.${Date.now()}`, raw);
    return empty();
  }

  let data = load();

  function commit(next) {
    localStorage.setItem(DATA, JSON.stringify(next)); // throws if the phone is full
    data = next;
  }

  return {
    entriesOn: (date) => data.entries.filter((e) => e.date === date),
    addEntry: (entry) => commit({ ...data, entries: [...data.entries, entry] }),
    removeEntry: (id) => commit({ ...data, entries: data.entries.filter((e) => e.id !== id) }),
    product: (code) => data.products[code],
    products: () => Object.values(data.products),
    saveProduct(p, replaces) {
      const products = { ...data.products };
      if (replaces) delete products[replaces];
      products[p.code] = p;
      commit({ ...data, products });
    },
    removeProduct(code) {
      const products = { ...data.products };
      delete products[code];
      commit({ ...data, products });
    },

    usdaKey: () => localStorage.getItem(USDA) || '',
    setUsdaKey: (key) => (key ? localStorage.setItem(USDA, key) : localStorage.removeItem(USDA)),

    exportText: () => JSON.stringify({ app: 'tab', exportedAt: new Date().toISOString(), data }, null, 2),
    markBackedUp: () => localStorage.setItem(BACKED_UP, new Date().toISOString()),
    lastBackup: () => localStorage.getItem(BACKED_UP),

    // Returns the backup's data, or throws with a message fit to show.
    readBackup(text) {
      let file;
      try { file = JSON.parse(text); } catch { throw new Error('That file is not a Tab backup.'); }
      if (!isObject(file) || file.app !== 'tab' || !valid(file.data)) {
        throw new Error('That file is not a Tab backup, or it is damaged.');
      }
      return file.data;
    },
    replaceAll: (next) => commit(next),
  };
})();
