// Everything is stored on this device. A null nutrient means "unknown".
'use strict';

const NUTRIENTS = ['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium'];
const MEAL_NAMES = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];

const Store = (() => {
  const DATA = 'tab.v1';
  const USDA = 'tab.usdaKey';
  const BACKED_UP = 'tab.lastBackup';

  const empty = () => ({ version: 1, entries: [], products: {}, meals: [] });
  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const amount = (v) => v === null || (Number.isFinite(v) && v >= 0);
  const nutrientsOk = (o) => isObject(o) && NUTRIENTS.every((k) => amount(o[k]));

  // atLeast marks numbers that are only partly known.
  const marksOk = (a) => a === undefined || (Array.isArray(a) && a.every((k) => NUTRIENTS.includes(k)));
  const itemOk = (i) => isObject(i) && typeof i.name === 'string' && typeof i.detail === 'string'
    && nutrientsOk(i) && marksOk(i.atLeast);
  const entryOk = (e) => itemOk(e)
    && typeof e.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && MEAL_NAMES.includes(e.meal);
  const mealOk = (m) => isObject(m) && typeof m.id === 'string' && typeof m.name === 'string'
    && Array.isArray(m.items) && m.items.length > 0 && m.items.every(itemOk);

  const productOk = (p) => isObject(p)
    && typeof p.code === 'string' && typeof p.name === 'string'
    && (p.per100 === null || nutrientsOk(p.per100))
    && (p.perServing === null || nutrientsOk(p.perServing))
    && marksOk(p.atLeast)
    && (p.ingredients === undefined || (Array.isArray(p.ingredients) && p.ingredients.every(itemOk) && p.servings > 0));

  const targetsOk = (t) => nutrientsOk(t) && NUTRIENTS.every((k) => t[k] > 0);

  const runOk = (r) => isObject(r) && typeof r.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date)
    && [r.miles, r.flights, r.minutes].every((v) => v === undefined || v === null || v > 0)
    && (r.type === undefined || ['', 'run', 'walk', 'stairs', 'bike', 'lifting', 'other'].includes(r.type))
    && (r.kcal === null || (Number.isFinite(r.kcal) && r.kcal >= 0));

  const weightOk = (w) => isObject(w) && /^\d{4}-\d{2}-\d{2}$/.test(w.date) && w.pounds > 0 && w.pounds < 2000;
  const settingsOk = (s) => isObject(s)
    && (s.runPercent === undefined || (s.runPercent >= 0 && s.runPercent <= 100))
    && (s.goalPounds === undefined || s.goalPounds === null || (s.goalPounds >= 60 && s.goalPounds <= 800));

  // Days the person has said to count (true) or leave out (false).
  const marksByDayOk = (m) => isObject(m)
    && Object.entries(m).every(([date, v]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && typeof v === 'boolean');

  const valid = (d) => isObject(d) && d.version === 1
    && Array.isArray(d.entries) && d.entries.every(entryOk)
    && isObject(d.products) && Object.values(d.products).every(productOk)
    && (d.meals === undefined || (Array.isArray(d.meals) && d.meals.every(mealOk)))
    && (d.targets === undefined || targetsOk(d.targets))
    && (d.profile === undefined || isObject(d.profile))
    && (d.runs === undefined || (Array.isArray(d.runs) && d.runs.every(runOk)))
    && (d.weights === undefined || (Array.isArray(d.weights) && d.weights.every(weightOk)))
    && (d.settings === undefined || settingsOk(d.settings))
    && (d.dayMarks === undefined || marksByDayOk(d.dayMarks));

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
    hasEntriesBefore: (date) => data.entries.some((e) => e.date < date),
    firstEntryDate: () => data.entries.map((e) => e.date).sort()[0],
    addEntry: (entry) => commit({ ...data, entries: [...data.entries, entry] }),
    removeEntry: (id) => commit({ ...data, entries: data.entries.filter((e) => e.id !== id) }),
    addEntries: (list) => commit({ ...data, entries: [...data.entries, ...list] }),
    updateEntry: (entry) => commit({ ...data, entries: data.entries.map((e) => (e.id === entry.id ? entry : e)) }),
    allRuns: () => data.runs || [],
    runsOn: (date) => (data.runs || []).filter((r) => r.date === date),
    addRun: (run) => commit({ ...data, runs: [...(data.runs || []), run] }),
    removeRun: (id) => commit({ ...data, runs: (data.runs || []).filter((r) => r.id !== id) }),
    weights: () => [...(data.weights || [])].sort((a, b) => a.date.localeCompare(b.date)),
    saveWeight: (w) => commit({ ...data, weights: [...(data.weights || []).filter((x) => x.date !== w.date), w] }),
    removeWeight: (date) => commit({ ...data, weights: (data.weights || []).filter((w) => w.date !== date) }),
    dayMark: (date) => data.dayMarks?.[date],
    setDayMark: (date, counts) => commit({ ...data, dayMarks: { ...(data.dayMarks || {}), [date]: counts } }),
    settings: () => data.settings || {},
    setSetting: (key, value) => commit({ ...data, settings: { ...(data.settings || {}), [key]: value } }),
    targets: () => data.targets,
    profile: () => data.profile,
    saveGoals: (targets, profile) => commit({ ...data, targets, profile }),
    meals: () => data.meals || [],
    saveMeal: (meal) => commit({ ...data, meals: [...(data.meals || []).filter((m) => m.id !== meal.id), meal] }),
    removeMeal: (id) => commit({ ...data, meals: (data.meals || []).filter((m) => m.id !== id) }),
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
