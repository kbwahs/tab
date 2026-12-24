// Editing the log, copying a day, saved meals and recipes.
'use strict';

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const typedNumber = (input) => Number(input.value.trim().replace(',', '.'));
const mealSelect = (value) => {
  const select = el('select', { id: 'meal' }, ...MEAL_NAMES.map((m) => el('option', { value: m, textContent: m })));
  select.value = value;
  return select;
};
const labelled = (label, control) => el('div', {}, el('label', { htmlFor: control.id, textContent: label }), control);

// The small meal picker that sits on a food.
function mealChip(value, label) {
  const select = el('select', { className: 'meal-chip' },
    ...MEAL_NAMES.map((m) => el('option', { value: m, textContent: m })));
  select.value = value;
  select.setAttribute('aria-label', label);
  return select;
}

// A logged food without its day, for keeping in a meal or recipe.
function itemFrom(entry) {
  const { id, date, meal, ...item } = entry;
  return item;
}

// Adds foods up. A number nobody has stays unknown; a partly known one is "at least".
function combine(items) {
  const values = {};
  const atLeast = [];
  for (const key of NUTRIENTS) {
    const have = items.filter((i) => i[key] !== null);
    values[key] = have.length ? Math.round(have.reduce((n, i) => n + i[key], 0) * 10) / 10 : null;
    if (have.length && items.some((i) => isPartial(i, key))) atLeast.push(key);
  }
  return { values, atLeast };
}

const summary = (item) => `${shown(item, 'kcal')} cal · P ${shown(item, 'protein')}  C ${shown(item, 'carbs')}  F ${shown(item, 'fat')}`;

function rowButton(name, detail, onClick) {
  const row = el('button', { type: 'button', className: 'food' },
    el('span', { className: 'name', textContent: name }),
    el('span', { className: 'detail', textContent: detail }));
  row.addEventListener('click', onClick);
  return row;
}

function finishAdding(entry) {
  sheet.close();
  showView('today');
  render(entry.id);
  bump(entry);
  scrollTo({ top: 0 });
}

/* ---------- one logged food ---------- */

function entryView(entry) {
  const servings = entry.detail.match(/^([\d.]+) × (.*)$/);
  const weight = entry.detail.match(/^([\d.]+) (g\/ml|oz)$/);
  const before = Number((weight || servings)?.[1] ?? 1);
  const detailFor = (n) => (weight ? `${n} ${weight[2]}` : `${n} × ${servings ? servings[2] : entry.detail}`);

  const amount = el('input', { type: 'text', inputMode: 'decimal', id: 'amount', autocomplete: 'off', value: String(before) });
  const meal = mealSelect(entry.meal);
  const preview = text('', 'status');
  const submit = el('button', { type: 'submit', className: 'wide solid', textContent: 'Save changes' });

  const changed = () => {
    const n = typedNumber(amount);
    if (!(n > 0 && n <= 10000)) return null;
    const values = n === before ? {} : Lookup.scale(entry, n / before);
    return { ...entry, ...values, meal: meal.value, detail: n === before ? entry.detail : detailFor(n) };
  };
  const update = () => {
    const next = changed();
    submit.disabled = !next;
    preview.textContent = next ? summary(next) : '';
  };
  amount.addEventListener('input', update);

  const form = el('form', {},
    labelled(weight ? `Amount (${weight[2] === 'oz' ? 'oz' : 'g / ml'})` : 'Amount (servings)', amount),
    labelled('Meal', meal), preview, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const next = changed();
    if (next && save(() => Store.updateEntry(next))) finishAdding(next);
  });

  openSheet(entry.name, text(entry.detail, 'fine'), form, button('Remove from this day', () => {
    sheet.close();
    removeEntry(entry);
  }));
  update();
}

/* ---------- copy the day before ---------- */

const dayBefore = (key) => {
  const date = new Date(`${key}T12:00`);
  date.setDate(date.getDate() - 1);
  return dayKey(date);
};

function copyView() {
  const source = Store.entriesOn(dayBefore(viewing));
  const groups = MEAL_NAMES.map((name) => ({ name, items: source.filter((e) => e.meal === name) }))
    .filter((g) => g.items.length);
  const submit = el('button', { type: 'submit', className: 'wide solid' });
  const chosen = () => groups.filter((g) => g.box.checked).flatMap((g) => g.items);
  const update = () => {
    const n = chosen().length;
    submit.disabled = !n;
    submit.textContent = `Copy ${n} ${n === 1 ? 'food' : 'foods'}`;
  };

  const rows = groups.map((group) => {
    group.box = el('input', { type: 'checkbox', checked: true });
    group.box.addEventListener('change', update);
    return el('label', { className: 'check' }, group.box, el('span', {},
      el('span', { className: 'name', textContent: group.name }),
      el('span', { className: 'detail', textContent: group.items.map((i) => i.name).join(', ') })));
  });

  const form = el('form', {}, ...rows, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const copies = chosen().map((e) => ({ ...e, id: newId(), date: viewing }));
    if (copies.length && save(() => Store.addEntries(copies))) finishAdding(combined(copies));
  });

  const content = [form];
  if (Store.entriesOn(viewing).length) content.unshift(text('These are added to what is already logged.', 'fine'));
  openSheet(viewing === today() ? 'Copy yesterday' : 'Copy the day before', ...content);
  update();
}

// What the tray should bump after several foods arrive at once.
const combined = (entries) => ({ id: entries[0].id, ...combine(entries).values });

/* ---------- saved meals ---------- */

function saveMealView(mealName, entries) {
  const name = el('input', { type: 'text', id: 'meal-name', autocomplete: 'off', maxLength: 60, placeholder: `Usual ${mealName.toLowerCase()}` });
  const form = el('form', {}, labelled('Name', name),
    el('button', { type: 'submit', className: 'wide solid', textContent: 'Save meal' }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const title = name.value.trim() || name.placeholder;
    const clash = Store.meals().find((m) => m.name.toLowerCase() === title.toLowerCase());
    if (clash && !confirm(`Replace your saved meal “${clash.name}”?`)) return;
    const meal = { id: clash?.id || newId(), name: title, items: entries.map(itemFrom) };
    if (save(() => Store.saveMeal(meal))) { sheet.close(); renderSaved(); }
  });
  openSheet('Save as meal', text(entries.map((e) => e.name).join(', '), 'fine'), form);
}

function mealView(saved) {
  const meal = mealSelect(defaultMeal());
  const list = el('div', {}, ...saved.items.map((i) => lineFor(i.name, i.detail, shown(i, 'kcal'))));
  const total = combine(saved.items);
  const form = el('form', {}, labelled('Meal', meal),
    el('button', { type: 'submit', className: 'wide solid', textContent: `Add to ${viewing === today() ? 'today' : dayName(viewing)}` }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const entries = saved.items.map((item) => ({ ...item, id: newId(), date: viewing, meal: meal.value }));
    if (save(() => Store.addEntries(entries))) finishAdding(combined(entries));
  });
  openSheet(saved.name, list, text(summary({ ...total.values, atLeast: total.atLeast }), 'status'), form,
    button('Delete saved meal', () => {
      if (!confirm(`Delete “${saved.name}”? Days you already logged keep it.`)) return;
      if (save(() => Store.removeMeal(saved.id))) { sheet.close(); renderSaved(); }
    }));
}

/* ---------- recipes ---------- */

// The recipe being edited. It survives trips to pick an ingredient.
let draft = null;

function newRecipe() {
  draft = { code: `recipe-${Date.now()}`, name: '', servings: '1', items: [], changed: false };
  recipeForm();
}

function editRecipe(product) {
  draft = {
    code: product.code, name: product.name, servings: String(product.servings),
    items: [...product.ingredients], changed: false,
  };
  recipeForm();
}

function recipeForm() {
  const name = el('input', { type: 'text', id: 'recipe-name', autocomplete: 'off', maxLength: 80, value: draft.name });
  const servings = el('input', { type: 'text', inputMode: 'decimal', id: 'recipe-servings', autocomplete: 'off', value: draft.servings });
  const each = text('', 'status');
  const error = text('', 'status');
  error.setAttribute('role', 'alert');

  const perServing = () => {
    const n = typedNumber(servings);
    if (!(n > 0 && n <= 1000) || !draft.items.length) return null;
    const total = combine(draft.items);
    return { values: Lookup.scale(total.values, 1 / n), atLeast: total.atLeast, servings: n };
  };
  const update = () => {
    const one = perServing();
    each.textContent = one ? `One serving: ${summary({ ...one.values, atLeast: one.atLeast })}` : '';
  };
  name.addEventListener('input', () => { draft.name = name.value; draft.changed = true; });
  servings.addEventListener('input', () => { draft.servings = servings.value; draft.changed = true; update(); });

  const list = el('div', {}, ...draft.items.map((item, index) => {
    const remove = el('button', { type: 'button', className: 'remove', textContent: '×' });
    remove.setAttribute('aria-label', `Remove ${item.name}`);
    remove.addEventListener('click', () => { draft.items.splice(index, 1); draft.changed = true; recipeForm(); });
    return lineFor(item.name, item.detail, shown(item, 'kcal'), remove);
  }));

  const addIngredient = button('Add ingredient', () => {
    picking = {
      add(item) {
        draft.items.push(item);
        draft.changed = true;
        picking = null;
        recipeForm();
      },
      back() { picking = null; recipeForm(); },
    };
    addFoodView();
  });

  const form = el('form', { noValidate: true },
    labelled('Recipe name', name), labelled('Servings it makes', servings),
    list, addIngredient, each, error,
    el('button', { type: 'submit', className: 'wide solid', textContent: 'Save recipe' }));

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const title = name.value.trim();
    const one = perServing();
    if (!title) { error.textContent = 'Give the recipe a name.'; return; }
    if (!draft.items.length) { error.textContent = 'Add at least one ingredient.'; return; }
    if (!one) { error.textContent = 'Say how many servings it makes.'; return; }
    const recipe = {
      code: draft.code, name: title, brand: '', source: RECIPE,
      servingLabel: 'serving', servingGrams: null, per100: null,
      perServing: one.values, atLeast: one.atLeast,
      ingredients: draft.items, servings: one.servings, usedAt: Date.now(),
    };
    if (!save(() => Store.saveProduct(recipe))) return;
    draft = null;
    renderSaved();
    productView(recipe, true);
  });

  const content = [form];
  if (Store.product(draft.code)) {
    content.push(button('Delete recipe', () => {
      if (!confirm(`Delete “${draft.name}”? Days you already logged keep it.`)) return;
      if (save(() => Store.removeProduct(draft.code))) { sheet.close(); renderSaved(); }
    }));
  }
  openSheet(Store.product(draft.code) ? 'Edit recipe' : 'New recipe', ...content);
  update();
}

/* ---------- the Saved page ---------- */

function renderSaved() {
  const meals = [...Store.meals()].sort((a, b) => a.name.localeCompare(b.name));
  const recipes = Store.products().filter((p) => p.source === RECIPE).sort((a, b) => a.name.localeCompare(b.name));

  $('#view-saved').replaceChildren(
    el('h1', { textContent: 'Saved' }),
    el('h2', { textContent: 'Saved meals' }),
    ...(meals.length
      ? meals.map((m) => rowButton(m.name, m.items.map((i) => i.name).join(', '), () => mealView(m)))
      : [text('None yet. On Today, tap “Save as meal” under a meal.')]),
    el('h2', { textContent: 'Recipes' }),
    ...(recipes.length
      ? recipes.map((r) => rowButton(r.name, `1 serving · ${shown({ ...r.perServing, atLeast: r.atLeast }, 'kcal')} cal`, () => productView(r, true)))
      : [text('None yet. A recipe adds up its ingredients and divides by servings.')]),
    button('New recipe', newRecipe, 'wide solid'),
    el('h2', { textContent: 'Favorites' }),
    ...favorites(),
  );
}

const FAVORITES = { days: 30, times: 2, most: 10 };

// The foods logged most often lately.
function favorites() {
  const used = new Map();
  for (let ago = FAVORITES.days - 1; ago >= 0; ago -= 1) {
    for (const entry of Store.entriesOn(daysAgo(ago))) {
      if (!entry.code || !Store.product(entry.code)) continue; // quick adds and deleted foods
      used.set(entry.code, { count: (used.get(entry.code)?.count || 0) + 1, last: entry.date });
    }
  }
  const top = [...used]
    .filter(([, u]) => u.count >= FAVORITES.times)
    .sort(([, a], [, b]) => b.count - a.count || b.last.localeCompare(a.last))
    .slice(0, FAVORITES.most);
  if (!top.length) return [text(`Foods you log at least twice in ${FAVORITES.days} days show up here.`)];
  return [
    text(`Your most logged foods in the last ${FAVORITES.days} days.`, 'fine'),
    ...top.map(([code, u]) => recentRow(Store.product(code), `${u.count} times`)),
  ];
}