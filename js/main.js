'use strict';

// Example goals, used until you set your own.
const EXAMPLE = { kcal: 2200, protein: 150, carbs: 240, fat: 70, fiber: 30, sugar: 50, sodium: 2300 };
let TARGET = Store.targets() || EXAMPLE;

const $ = (selector) => document.querySelector(selector);
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const known = (v) => (v === null ? '—' : fmt(v));

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

/* ---------- dates ---------- */

const dayKey = (date) => [
  date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0'),
].join('-');
const today = () => dayKey(new Date());

let viewing = today();
let followingToday = true;

const dayName = (key) => (key === today() ? 'Today' : new Date(`${key}T12:00`)
  .toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }));

function moveDay(step) {
  const date = new Date(`${viewing}T12:00`);
  date.setDate(date.getDate() + step);
  viewing = dayKey(date) > today() ? today() : dayKey(date);
  followingToday = viewing === today();
  render();
}

/* ---------- the day ---------- */

const sumOf = (items, key) => ({
  total: items.reduce((n, f) => n + (f[key] ?? 0), 0),
  partial: items.some((f) => isPartial(f, key)),
});

// Unknown, or only partly known (a recipe with a gap in one ingredient).
const isPartial = (f, key) => f[key] === null || !!f.atLeast?.includes(key);
const shown = (f, key) => (f[key] === null ? '—' : fmt(f[key]) + (f.atLeast?.includes(key) ? '+' : ''));

const heading = (title, value = '') => el('h2', {}, el('span', { textContent: title }), el('span', { textContent: value }));

function lineFor(name, detail, amount, extra) {
  const line = el('div', { className: 'line' },
    el('div', { className: 'what' },
      el('div', { className: 'name', textContent: name }),
      el('div', { className: 'detail', textContent: detail })),
    el('span', { className: 'num', textContent: amount }));
  if (extra) line.append(extra);
  return line;
}

function entryLine(entry, added) {
  const remove = el('button', { type: 'button', className: 'remove', textContent: '×' });
  remove.setAttribute('aria-label', `Remove ${entry.name}`);
  remove.addEventListener('click', () => removeEntry(entry));
  const line = lineFor(entry.name,
    `${entry.detail} · P ${shown(entry, 'protein')}  C ${shown(entry, 'carbs')}  F ${shown(entry, 'fat')}`,
    shown(entry, 'kcal'), remove);
  if (entry.id === added) line.classList.add('added');
  // Changing this moves the food to another meal.
  const meal = mealChip(entry.meal, `Meal for ${entry.name}`);
  meal.addEventListener('change', () => moveEntry(entry, meal.value));
  line.append(meal);
  // Tap the food to change its amount or meal.
  const what = line.querySelector('.what');
  what.setAttribute('role', 'button');
  what.tabIndex = 0;
  what.addEventListener('click', () => entryView(entry));
  what.addEventListener('keydown', (event) => { if (event.key === 'Enter') entryView(entry); });
  return line;
}

function setBox(key, level, over) {
  const box = $(`[data-box="${key}"]`);
  box.style.setProperty('--level', `${Math.max(0, Math.min(level, 1)) * 100}%`);
  box.classList.toggle('over', over);
  return box;
}

function render(added) {
  const entries = Store.entriesOn(viewing);
  $('#day-title').textContent = dayName(viewing);
  $('#next-day').disabled = viewing === today();
  $('#set-goals').hidden = !!Store.targets();
  remindBackup();

  const food = sumOf(entries, 'kcal');
  const runs = Store.runsOn(viewing);
  const burned = runCredit(runs);
  const budget = TARGET.kcal + burned; // the goal leaves running out, so this counts it once
  const left = budget - food.total;
  const calories = setBox('kcal', food.total / budget, left < 0);
  calories.querySelector('[data-run]').textContent = `+${fmt(burned)}`;
  calories.querySelector('[data-word]').textContent = left < 0 ? 'over' : 'left';
  calories.querySelector('[data-rest]').textContent = (food.partial && left >= 0 ? '≤' : '') + fmt(Math.abs(left));
  calories.querySelector('[data-food]').textContent = fmt(food.total) + (food.partial ? '+' : '');
  calories.querySelector('[data-goal]').textContent = fmt(TARGET.kcal);

  let anyPartial = food.partial;
  for (const key of ['protein', 'carbs', 'fat']) {
    const { total, partial } = sumOf(entries, key);
    anyPartial ||= partial;
    const rest = TARGET[key] - total;
    const box = setBox(key, total / TARGET[key], rest < 0);
    // What's left sits in the empty part of the box, what's eaten in the filled part.
    box.querySelector('[data-rest]').replaceChildren(
      (partial && rest >= 0 ? '≤' : '') + fmt(Math.abs(rest)), el('small', { textContent: 'g' }));
    box.querySelector('[data-word]').textContent = rest < 0 ? 'over' : 'left';
    box.querySelector('[data-eaten]').textContent = `${fmt(total)}${partial ? '+' : ''}g eaten`;
  }

  renderDayStatus(entries);

  const meals = $('#meals');
  meals.replaceChildren();
  for (const meal of MEAL_NAMES) {
    const items = entries.filter((e) => e.meal === meal);
    if (!items.length) continue;
    const sum = sumOf(items, 'kcal');
    meals.append(el('section', { className: 'meal' },
      heading(meal, fmt(sum.total) + (sum.partial ? '+' : '')),
      ...items.map((e) => entryLine(e, added)),
      button('Save as meal', () => saveMealView(meal, items), 'quiet')));
  }
  if (runs.length) {
    meals.append(el('section', { className: 'meal' }, heading('Exercise'), ...runs.map(runLine)));
  }
  $('#day-actions').replaceChildren(button('Log a run', runView));
  if (viewing === today()) $('#day-actions').prepend(button('What fits?', whatFits));
  if (hasSuggestion()) $('#day-actions').append(button('New calorie goal suggestion', reviewView, 'wide solid'));
  if (!entries.length) {
    meals.append(el('p', { className: 'empty', textContent: 'Nothing logged yet. Tap Scan barcode to start.' }));
  }

  const extras = $('#extras');
  extras.replaceChildren(heading('Also this day'));
  for (const [name, key, unit] of [['Fiber', 'fiber', 'g'], ['Sugar', 'sugar', 'g'], ['Sodium', 'sodium', 'mg']]) {
    const { total, partial } = sumOf(entries, key);
    anyPartial ||= partial;
    const rest = TARGET[key] - total;
    extras.append(lineFor(name,
      `${fmt(total)}${partial ? '+' : ''}${unit} eaten of ${fmt(TARGET[key])}${unit}`,
      rest < 0 ? `${fmt(-rest)}${unit} over` : `${partial ? '≤' : ''}${fmt(rest)}${unit} left`));
  }
  $('#partial-note').hidden = !anyPartial;
  // The dock can add food while the Week page is open.
  if (!$('#view-week').hidden) renderWeek();
}

// A finished day can be left out of the stats, or counted despite looking partial.
function renderDayStatus(entries) {
  const box = $('#day-status');
  box.replaceChildren();
  if (viewing >= today() || !entries.length) return;
  const date = viewing;
  const mark = (counts) => { if (save(() => Store.setDayMark(date, counts))) render(); };
  if (dayCounts(date)) {
    box.append(button('Didn’t log it all? Leave this day out', () => mark(false), 'quiet'));
  } else {
    box.append(
      text(Store.dayMark(date) === false ? 'Not counted in your stats: you marked it as not fully logged.'
        : 'Not counted in your stats: it is under half your calorie goal.', 'note'),
      button('Count it anyway', () => mark(true)));
  }
}

// Nothing else keeps a copy of the log, so ask after two weeks without a backup.
function remindBackup() {
  const last = Store.lastBackup();
  const since = last ? dayKey(new Date(last)) : Store.firstEntryDate();
  const days = since ? daysBetween(since, today()) : 0;
  const due = $('#backup-due');
  due.hidden = days < 14 || viewing !== today();
  due.textContent = last ? `Last backup ${days} days ago. Back up now` : 'Never backed up. Back up now';
}

let undoTimer = null;
function offerUndo(message, restore) {
  const toast = $('#toast');
  clearTimeout(undoTimer);
  toast.replaceChildren(el('span', { textContent: message }), button('Undo', () => {
    toast.hidden = true;
    if (save(restore)) render();
  }, 'undo'));
  toast.hidden = false;
  undoTimer = setTimeout(() => { toast.hidden = true; }, 8000);
}

function moveEntry(entry, meal) {
  if (!save(() => Store.updateEntry({ ...entry, meal }))) return;
  render(entry.id);
  offerUndo(`Moved ${entry.name} to ${meal}`, () => Store.updateEntry(entry));
}

function removeEntry(entry) {
  if (!save(() => Store.removeEntry(entry.id))) return;
  render();
  offerUndo(`Removed ${entry.name}`, () => Store.addEntry(entry));
}

function save(action) {
  try { action(); return true; } catch {
    alert('Could not save. Your phone may be out of storage space.');
    return false;
  }
}

/* ---------- the sheet: scan, then confirm ---------- */

const sheet = $('#sheet');
let request = 0; // ignore answers that arrive after the sheet moved on
let picking = null; // set while choosing a recipe ingredient
let resumeCamera = null;

function openSheet(title, ...content) {
  request += 1;
  resumeCamera = null;
  Scanner.stop();
  $('#sheet-title').textContent = title;
  $('#sheet-body').replaceChildren(...content);
  if (!sheet.open) sheet.showModal();
}

const button = (label, onClick, className = 'wide') => {
  const node = el('button', { type: 'button', className, textContent: label });
  node.addEventListener('click', onClick);
  return node;
};
const text = (content, className = '') => el('p', { textContent: content, className });

function numberEntry() {
  const input = el('input', { type: 'text', inputMode: 'numeric', id: 'code', autocomplete: 'off', placeholder: 'Digits under the barcode' });
  const form = el('form', { className: 'code-form' },
    el('label', { htmlFor: 'code', textContent: 'Or type the barcode number' }),
    el('div', { className: 'pair' }, input, el('button', { type: 'submit', textContent: 'Look up' })));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const code = input.value.replace(/\D/g, '');
    if (code.length < 6 || code.length > 14) { input.setCustomValidity('A barcode has 6 to 14 digits.'); input.reportValidity(); return; }
    lookUp(code);
  });
  input.addEventListener('input', () => input.setCustomValidity(''));
  return form;
}

function scanView() {
  const video = el('video', { muted: true, playsInline: true });
  video.setAttribute('playsinline', '');
  const finder = el('div', { className: 'finder' }, video);
  const status = text('Hold the barcode inside the frame.', 'status');

  const file = el('input', { type: 'file', accept: 'image/*', hidden: true });
  file.setAttribute('capture', 'environment');
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    Scanner.stop();
    const mine = request;
    status.textContent = 'Reading the photo…';
    let code = null;
    try { code = await Scanner.decode(file.files[0]); } catch { /* reported below */ }
    if (mine !== request) return;
    file.value = '';
    if (code) lookUp(code);
    else {
      status.textContent = 'No barcode found in that photo. Try closer, flat and well lit, or type the number.';
      resumeCamera?.();
    }
  });

  const tools = el('div', {});
  openSheet('Scan barcode', finder, status, tools, button('Take a photo instead', () => file.click()), file, numberEntry());
  const camera = () => Scanner.start(video, lookUp, () => {
    finder.hidden = true;
    tools.replaceChildren();
    resumeCamera = null;
    status.textContent = 'The live camera is not available. Take a photo of the barcode, or type the number.';
  }, tools);
  resumeCamera = camera;
  camera();
}

// A 12-digit US code is often read as 13 digits with a leading zero.
const normalizeCode = (digits) => (digits.length === 13 && digits.startsWith('0') ? digits.slice(1) : digits);

async function lookUp(scanned, fresh = false) {
  const code = normalizeCode(scanned);
  const saved = !fresh && Store.product(code);
  if (saved) return productView(saved, true);

  openSheet('Looking it up…', text(`Barcode ${code}`));
  const mine = request;
  let product;
  try {
    product = await Lookup.find(code);
  } catch (error) {
    if (mine !== request) return;
    return openSheet('Could not look it up', text(error.message),
      button('Try again', () => lookUp(code, fresh), 'wide solid'),
      button('Type it in', () => foodForm({ code })), button('Scan another', scanView));
  }
  if (mine !== request) return;
  if (!Lookup.complete(product)) {
    return openSheet('No data for this barcode', text(`Barcode ${code}`),
      text('Type it in once from the label and this barcode is remembered.'),
      button('Type it in', () => foodForm({ code, name: product?.name, brand: product?.brand }), 'wide solid'),
      button('Scan another', scanView));
  }
  save(() => Store.saveProduct(product));
  productView(product, false);
}

const defaultMeal = () => {
  const hour = new Date().getHours();
  if (hour < 11) return 'Breakfast';
  if (hour < 15) return 'Lunch';
  if (hour >= 17 && hour < 21) return 'Dinner';
  return 'Snacks';
};

// Numbers no real food would have. They are flagged, never "corrected".
function suspects(product) {
  const per100 = product.per100
    || (product.perServing && product.servingGrams
      ? Lookup.scale(product.perServing, 100 / product.servingGrams) : null);
  if (!per100) return [];
  const bad = [];
  if (per100.kcal > 920) bad.push('kcal'); // pure fat is about 900
  for (const key of ['protein', 'carbs', 'fat', 'fiber', 'sugar']) if (per100[key] > 101) bad.push(key);
  // Above this, only salt itself and a few seasonings.
  if (per100.sodium > 8000) bad.push('sodium');
  return bad;
}

function bump(food) {
  for (const key of ['kcal', 'protein', 'carbs', 'fat']) {
    if (!food[key]) continue;
    const box = $(`[data-box="${key}"]`);
    box.classList.remove('bump');
    void box.offsetWidth; // restart the animation
    box.classList.add('bump');
  }
}

const GRAMS_PER_OUNCE = 28.3495;

// The numbers for an amount of a food, or null if the amount is not usable.
function portion(product, unit, n, leaveOut = true) {
  const set = unit === 'serving' ? product.perServing : product.per100;
  if (!set || !Number.isFinite(n) || n <= 0 || n > 10000) return null;
  const factor = unit === 'serving' ? n : (unit === 'oz' ? n * GRAMS_PER_OUNCE : n) / 100;
  const values = Lookup.scale(set, factor);
  if (leaveOut) for (const key of suspects(product)) values[key] = null;
  const detail = unit === 'serving' ? `${n} × ${product.servingLabel}` : `${n} ${unit === 'oz' ? 'oz' : 'g/ml'}`;
  return { values, detail, atLeast: (product.atLeast || []).filter((key) => values[key] !== null) };
}

const itemFor = (product, pick) => ({
  name: product.name,
  detail: pick.detail,
  code: product.code,
  ...pick.values,
  ...(pick.atLeast.length ? { atLeast: pick.atLeast } : {}),
});

// `times` asks for a number of servings; otherwise the last amount comes back.
function productView(product, remembered, times) {
  const byServing = product.perServing && Lookup.complete({ perServing: product.perServing });
  const byWeight = product.per100 && Lookup.complete({ per100: product.per100 });

  const unit = el('select', { id: 'unit' });
  if (byServing) unit.append(el('option', { value: 'serving', textContent: product.servingLabel === 'serving' ? 'servings' : `servings of ${product.servingLabel}` }));
  if (byWeight && product.solid) unit.append(el('option', { value: 'oz', textContent: 'ounces (by weight)' }));
  if (byWeight) unit.append(el('option', { value: 'weight', textContent: 'grams or ml' }));
  const last = times === undefined ? product.last : undefined;
  if (last && [...unit.options].some((o) => o.value === last.unit)) unit.value = last.unit;
  const amount = el('input', { type: 'text', inputMode: 'decimal', id: 'amount', autocomplete: 'off' });
  const meal = el('select', { id: 'meal' }, ...MEAL_NAMES.map((m) => el('option', { value: m, textContent: m })));
  meal.value = defaultMeal();

  const doubtful = suspects(product);
  const leaveOut = el('input', { type: 'checkbox', checked: true });
  const names = doubtful.map((k) => (k === 'kcal' ? 'calories' : k)).join(', ');
  const warning = el('div', { className: 'warning', hidden: !doubtful.length },
    text(`The database’s ${names} looks wrong for any food. Check the label.`),
    el('label', {}, leaveOut, ' Leave it out (count as unknown)'));
  const facts = el('dl', { className: 'facts' });
  const missing = text('', 'status');
  const add = el('button', { type: 'submit', className: 'wide solid', textContent: picking ? 'Add to recipe' : `Add to ${viewing === today() ? 'today' : dayName(viewing)}` });

  const chosen = () => portion(product, unit.value, typedNumber(amount), leaveOut.checked);

  const update = () => {
    const pick = chosen();
    add.disabled = !pick;
    const rows = [['Calories', 'kcal', ''], ['Protein', 'protein', 'g'], ['Carbs', 'carbs', 'g'], ['Fat', 'fat', 'g'],
      ['Fiber', 'fiber', 'g'], ['Sugar', 'sugar', 'g'], ['Sodium', 'sodium', 'mg']];
    facts.replaceChildren(...rows.map(([label, key, suffix]) => el('div', {},
      el('dt', { textContent: label }),
      el('dd', { textContent: !pick || pick.values[key] === null ? '—' : shown({ ...pick.values, atLeast: pick.atLeast }, key) + suffix }))));
    const gaps = pick ? rows.filter(([, key]) => pick.values[key] === null).map(([label]) => label.toLowerCase()) : [];
    missing.textContent = gaps.length ? `Not listed: ${gaps.join(', ')}. These count as unknown.` : '';
  };

  const resetAmount = () => {
    const before = last?.unit === unit.value ? last.n : unit.value === 'serving' ? times ?? 1 : '';
    amount.value = String(before);
    amount.placeholder = unit.value === 'serving' ? '' : unit.value === 'oz' ? 'oz' : 'g / ml';
    update();
  };
  unit.addEventListener('change', resetAmount);
  amount.addEventListener('input', update);
  leaveOut.addEventListener('change', update);

  const form = el('form', {},
    el('div', { className: 'pair' },
      el('div', { className: 'narrow' }, el('label', { htmlFor: 'amount', textContent: 'Amount' }), amount),
      el('div', {}, el('label', { htmlFor: 'unit', textContent: 'Unit' }), unit)),
    ...(picking ? [] : [el('label', { htmlFor: 'meal', textContent: 'Meal' }), meal]),
    warning, facts, missing, add);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const pick = chosen();
    if (!pick) return;
    const item = itemFor(product, pick);
    // Remember the food, and next time start from this amount.
    const used = { ...product, usedAt: Date.now() };
    if (!picking) used.last = { unit: unit.value, n: typedNumber(amount) };
    if (picking) {
      save(() => Store.saveProduct(used));
      return picking.add(item);
    }
    const entry = { id: newId(), date: viewing, meal: meal.value, ...item };
    if (!save(() => Store.addEntry(entry))) return;
    save(() => Store.saveProduct(used));
    finishAdding(entry);
  });

  const origin = text(`${[product.brand, product.source].filter(Boolean).join(' · ')}${remembered ? ' · saved on this phone' : ''}${product.source === OWN || product.source === RECIPE ? '' : '. Check it against the label.'}`, 'fine');
  const extra = [button('Scan another', scanView)];
  extra.unshift(product.source === RECIPE
    ? button('Edit recipe', () => editRecipe(product))
    : button('Edit numbers', () => foodForm(product)));
  if (remembered && product.source !== OWN && product.source !== RECIPE && isBarcode(product.code)) {
    extra.push(button('Look it up again', () => lookUp(product.code, true)));
  }
  openSheet(product.name, origin, form, ...extra);
  resetAmount();
}

/* ---------- views and setup ---------- */

function showView(name) {
  for (const view of ['today', 'saved', 'week', 'setup']) $(`#view-${view}`).hidden = view !== name;
  document.querySelectorAll('[data-view]').forEach((tab) => {
    if (tab.dataset.view === name) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });
  if (name === 'setup') refreshSetup();
  if (name === 'saved') renderSaved();
  if (name === 'week') renderWeek();
}

function refreshSetup(message = '') {
  const last = Store.lastBackup();
  $('#last-backup').textContent = last
    ? `Last backup: ${new Date(last).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`
    : 'Last backup: never';
  const goals = Store.targets();
  $('#goal-summary').textContent = goals
    ? `${fmt(goals.kcal)} calories · protein ${fmt(goals.protein)}g · carbs ${fmt(goals.carbs)}g · fat ${fmt(goals.fat)}g`
    : 'Not set yet. Example numbers are showing.';
  $('#run-percent').value = String(Math.round(runShare() * 100));
  $('#usda-key').value = Store.usdaKey();
  renderReminder();
  $('#setup-status').textContent = message;
}

async function backUp() {
  const file = new File([Store.exportText()], `tab-backup-${today()}.json`, { type: 'application/json' });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] }); // iPhone: choose "Save to Files"
    } else {
      const link = el('a', { href: URL.createObjectURL(file), download: file.name });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
  } catch (error) {
    if (error.name !== 'AbortError') refreshSetup('The backup did not save. Try again.');
    return;
  }
  Store.markBackedUp();
  refreshSetup('Backup made.');
}

async function restore(file) {
  try {
    const data = Store.readBackup(await file.text());
    if (!confirm(`Replace everything on this phone with this backup (${data.entries.length} logged foods)?`)) return;
    Store.replaceAll(data);
    TARGET = Store.targets() || EXAMPLE;
    render();
    renderSaved();
    renderWeek();
    refreshSetup('Backup restored.');
  } catch (error) {
    refreshSetup(error.message);
  }
}

/* ---------- start ---------- */

$('#backup-due').addEventListener('click', async () => { await backUp(); render(); });
$('#set-goals').addEventListener('click', goalsView);
$('#run-percent').addEventListener('change', (event) => {
  if (!save(() => Store.setSetting('runPercent', Number(event.target.value)))) return;
  render();
  refreshSetup('Saved.');
});
$('#edit-goals').addEventListener('click', goalsView);
$('#prev-day').addEventListener('click', () => moveDay(-1));
$('#next-day').addEventListener('click', () => moveDay(1));
$('#open-scan').addEventListener('click', scanView);
$('#open-add').addEventListener('click', () => addFoodView());
document.querySelectorAll('[data-view]').forEach((tab) => tab.addEventListener('click', () => showView(tab.dataset.view)));

$('#sheet-close').addEventListener('click', () => {
  if (picking) return picking.back(); // back to the recipe, not all the way out
  if (draft?.changed && !confirm('Close without saving this recipe?')) return;
  sheet.close();
});
sheet.addEventListener('close', () => {
  if (sheet.open) return; // this signal arrives late; a new sheet is already showing
  request += 1;
  resumeCamera = null;
  picking = null;
  draft = null;
  Scanner.stop();
  $('#sheet-body').replaceChildren();
  // A food may have been scanned, edited or deleted while the sheet was open.
  if (!$('#view-saved').hidden) renderSaved();
});

$('#backup').addEventListener('click', backUp);
$('#restore').addEventListener('click', () => $('#restore-file').click());
$('#restore-file').addEventListener('change', (event) => {
  const [file] = event.target.files;
  if (file) restore(file);
  event.target.value = '';
});
$('#save-key').addEventListener('click', () => {
  Store.setUsdaKey($('#usda-key').value.trim());
  refreshSetup('Key saved.');
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    Scanner.stop(); // release the camera; the sheet stays for a photo being taken
  } else {
    resumeCamera?.();
    if (followingToday) viewing = today();
    render();
    askWeight(); // the app may have been left open overnight
  }
});

render();
askWeight();
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
