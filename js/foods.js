// Your own foods: the Add food list and the manual form.
'use strict';

const OWN = 'Your entry';
const RECIPE = 'Recipe';
const isBarcode = (code) => /^\d+$/.test(code);

function addFoodView() {
  // A recipe cannot be an ingredient of itself.
  const foods = Store.products()
    .filter((f) => !picking || f.code !== draft.code)
    .sort((a, b) => (b.usedAt || 0) - (a.usedAt || 0) || a.name.localeCompare(b.name));
  const content = [];
  if (!picking) content.push(button('Paste from Claude', pasteFromClaude, 'wide solid'));
  const recent = foods.filter((f) => f.usedAt).slice(0, 6);
  if (recent.length) content.push(el('label', { textContent: 'Recent' }), ...recent.map((food) => recentRow(food)));
  content.push(
    button('Search by name', searchView, 'wide solid'),
    button('New food', () => foodForm()),
  );
  if (!picking) content.push(button('Quick add (not saved)', quickView));
  if (!picking && Store.meals().length) {
    content.push(el('label', { textContent: 'My meals' }), el('div', { className: 'foods short' },
      ...Store.meals().map((m) => rowButton(m.name, `${m.items.length} ${m.items.length === 1 ? 'food' : 'foods'}`, () => mealView(m)))));
  }

  if (foods.length) {
    const search = el('input', { type: 'text', id: 'search', autocomplete: 'off', placeholder: 'Name or brand' });
    const list = el('div', { className: 'foods' });
    const show = () => {
      const wanted = search.value.trim().toLowerCase();
      const hits = foods.filter((f) => `${f.name} ${f.brand}`.toLowerCase().includes(wanted));
      list.replaceChildren(...hits.slice(0, 30).map((food) => {
        const set = food.perServing || food.per100;
        const per = food.perServing ? food.servingLabel : '100 g/ml';
        const row = el('button', { type: 'button', className: 'food' },
          el('span', { className: 'name', textContent: food.name }),
          el('span', { className: 'detail', textContent: `${per} · ${shown({ ...set, atLeast: food.atLeast }, 'kcal')} cal` }));
        row.addEventListener('click', () => productView(food, true));
        return row;
      }));
      if (!hits.length) list.append(text('No saved food matches.'));
    };
    search.addEventListener('input', show);
    content.push(el('label', { htmlFor: 'search', textContent: 'My foods' }), search, list);
    show();
  }

  content.push(button('Scan barcode', scanView), numberEntry());
  if (picking?.swapping) content.unshift(text(`Pick a replacement for “${picking.swapping}”, using the same amount.`, 'status'));
  openSheet(picking ? (picking.swapping ? 'Swap ingredient' : 'Add ingredient') : 'Add food', ...content);
}

// A recent food: the name opens it, the button adds the same amount as last time.
function recentRow(food, note) {
  const last = food.last || (food.perServing ? { unit: 'serving', n: 1 } : null);
  const pick = last && portion(food, last.unit, last.n);
  const amount = pick ? `${pick.detail} · ${shown({ ...pick.values, atLeast: pick.atLeast }, 'kcal')} cal` : 'Choose an amount';
  const open = rowButton(food.name, note ? `${note} · ${amount}` : amount,
    () => productView(food, true));
  const row = el('div', { className: 'recent' }, open);
  if (pick) {
    const meal = picking ? null : mealChip(defaultMeal(), `Meal for ${food.name}`);
    const add = button('Add', () => {
      const item = itemFor(food, pick);
      const used = { ...food, usedAt: Date.now() };
      if (picking) {
        save(() => Store.saveProduct(used));
        return picking.add(item);
      }
      const entry = { id: newId(), date: viewing, meal: meal.value, ...item };
      if (!save(() => Store.addEntry(entry))) return;
      save(() => Store.saveProduct(used));
      finishAdding(entry);
    }, 'plus');
    add.setAttribute('aria-label', `Add ${food.name}, ${pick.detail}`);
    row.append(el('div', { className: 'recent-side' }, ...(meal ? [meal] : []), add));
  }
  return row;
}

// Calories and whatever else is known, logged once and not kept as a food.
function quickView() {
  const box = (id, label, mode = 'decimal') => {
    const input = el('input', { type: 'text', inputMode: mode, id: `quick-${id}`, autocomplete: 'off' });
    return { input, box: labelled(label, input) };
  };
  const name = box('name', 'Name (optional)', 'text');
  name.input.autocapitalize = 'words';
  const numbers = {
    kcal: box('kcal', 'Calories'), protein: box('protein', 'Protein (g)'),
    carbs: box('carbs', 'Carbs (g)'), fat: box('fat', 'Fat (g)'),
  };
  const meal = mealSelect(defaultMeal());
  const error = text('', 'status');
  error.setAttribute('role', 'alert');
  const pair = (a, b) => el('div', { className: 'pair' }, numbers[a].box, numbers[b].box);

  const form = el('form', { noValidate: true },
    name.box, pair('kcal', 'protein'), pair('carbs', 'fat'), labelled('Meal', meal), error,
    el('button', { type: 'submit', className: 'wide solid', textContent: `Add to ${viewing === today() ? 'today' : dayName(viewing)}` }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = Object.fromEntries(NUTRIENTS.map((k) => [k, null])); // blank stays unknown
    for (const [key, field] of Object.entries(numbers)) {
      if (!field.input.value.trim()) continue;
      const n = typedNumber(field.input);
      if (!(n >= 0 && n <= 100000)) { error.textContent = 'Use plain numbers, or leave a box blank.'; return; }
      values[key] = n;
    }
    if (Object.values(values).every((v) => v === null)) { error.textContent = 'Fill in at least one number.'; return; }
    const entry = {
      id: newId(), date: viewing, meal: meal.value,
      name: name.input.value.trim() || 'Quick add', detail: '1 × quick add', ...values,
    };
    if (save(() => Store.addEntry(entry))) finishAdding(entry);
  });
  openSheet('Quick add', form);
}

// Generic foods with no barcode, from the USDA database.
function searchView() {
  const key = Store.usdaKey();
  if (!key) {
    const content = [text('Searching by name uses the free USDA database, with your own free key. Add the key in Setup.')];
    if (!picking) content.push(button('Open Setup', () => { sheet.close(); showView('setup'); }, 'wide solid'));
    return openSheet('Search by name', ...content);
  }
  const input = el('input', { type: 'text', id: 'name-search', autocomplete: 'off', placeholder: 'banana, or a brand', value: picking?.swapping?.split(',')[0] || '' });
  const results = el('div', {});
  const form = el('form', { className: 'code-form' },
    el('label', { htmlFor: 'name-search', textContent: 'Food or brand name' }),
    el('div', { className: 'pair' }, input, el('button', { type: 'submit', textContent: 'Search' })));
  let latest = 0;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const wanted = input.value.trim();
    if (!wanted) return;
    input.blur();
    latest += 1;
    const mine = latest;
    results.replaceChildren(text('Searching…', 'status'));
    let found;
    try {
      found = await Lookup.search(wanted, key);
    } catch (error) {
      if (mine === latest) results.replaceChildren(text(error.message, 'status'));
      return;
    }
    if (mine !== latest) return;
    // Keep the amount you used before, if you have logged this food already.
    const row = (food) => {
      const set = food.perServing || food.per100;
      const per = food.perServing ? food.servingLabel : '100 g/ml';
      return rowButton(food.name, [food.brand, per, `${shown(set, 'kcal')} cal`].filter(Boolean).join(' · '),
        () => productView(Store.product(food.code) || food, !!Store.product(food.code)));
    };
    const group = (title, foods) => (foods.length ? [el('h3', { textContent: title }), ...foods.map(row)] : []);
    const content = [...group('Basic foods', found.basic.slice(0, 8)), ...group('Brand names', found.brands.slice(0, 25))];
    if (!content.length) content.push(text('Nothing found. Try fewer words, such as the brand and one more.', 'status'));
    if (found.partial) content.push(text('Part of the search did not answer. Try again for the rest.', 'fine'));
    results.replaceChildren(...content);
  });
  openSheet('Search by name', form, results);
  input.focus();
}

// `from` pre-fills the form: a saved food to edit, or what little a database knew.
function foodForm(from = {}) {
  const editing = from.code ? Store.product(from.code) : undefined;
  const set = from.perServing || from.per100 || {};
  const doubtful = from.source && from.source !== OWN ? suspects(from) : [];

  const field = (id, label, value, props = {}) => {
    const input = el('input', { type: 'text', id: `food-${id}`, autocomplete: 'off', value: value ?? '', ...props });
    return { input, box: el('div', {}, el('label', { htmlFor: `food-${id}`, textContent: label }), input) };
  };
  const number = (key, label) => field(key, label, doubtful.includes(key) ? '' : set[key], { inputMode: 'decimal' });

  const name = field('name', 'Name', from.name, { maxLength: 80, autocapitalize: 'words' });
  const serving = field('serving', 'Serving', from.perServing ? from.servingLabel : from.per100 ? '100 g' : '', { maxLength: 40, placeholder: '1 cup, 2 slices, 40 g' });
  const numbers = {
    kcal: number('kcal', 'Calories'),
    protein: number('protein', 'Protein (g)'),
    carbs: number('carbs', 'Carbs (g)'),
    fat: number('fat', 'Fat (g)'),
    fiber: number('fiber', 'Fiber (g)'),
    sugar: number('sugar', 'Sugar (g)'),
    sodium: number('sodium', 'Sodium (mg)'),
  };
  const barcode = field('barcode', 'Barcode (optional)', isBarcode(from.code || '') ? from.code : '', { inputMode: 'numeric' });
  const error = text('', 'status');
  error.setAttribute('role', 'alert');

  const pair = (a, b) => el('div', { className: 'pair' }, numbers[a].box, numbers[b].box);
  const more = el('details', { open: ['fiber', 'sugar', 'sodium'].some((k) => numbers[k].input.value !== '') },
    el('summary', { textContent: 'Fiber, sugar, sodium (optional)' }),
    pair('fiber', 'sugar'), numbers.sodium.box);

  const form = el('form', { noValidate: true },
    name.box, serving.box, pair('kcal', 'protein'), pair('carbs', 'fat'), more, barcode.box,
    error,
    el('button', { type: 'submit', className: 'wide solid', textContent: 'Save food' }));

  const fail = (message, input) => { error.textContent = message; input.focus(); };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const title = name.input.value.trim();
    if (!title) return fail('Give the food a name.', name.input);

    const values = {};
    for (const key of NUTRIENTS) {
      const typed = numbers[key].input.value.trim().replace(',', '.');
      const n = typed === '' ? null : Number(typed); // blank stays unknown
      if (n !== null && !(Number.isFinite(n) && n >= 0 && n <= 100000)) {
        return fail('Use plain numbers, or leave a box blank.', numbers[key].input);
      }
      values[key] = n;
    }
    if (['kcal', 'protein', 'carbs', 'fat'].every((k) => values[k] === null)) {
      return fail('Fill in at least one of calories, protein, carbs or fat.', numbers.kcal.input);
    }

    const digits = barcode.input.value.replace(/\D/g, '');
    if (digits && (digits.length < 6 || digits.length > 14)) return fail('A barcode has 6 to 14 digits.', barcode.input);
    const code = digits ? normalizeCode(digits)
      : editing && !isBarcode(editing.code) ? editing.code : `my-${Date.now()}`;

    const clash = Store.product(code);
    if (clash && code !== editing?.code && !confirm(`That barcode is saved as “${clash.name}”. Replace it?`)) return;

    const food = {
      code,
      name: title,
      brand: from.brand || '',
      source: OWN,
      servingLabel: serving.input.value.trim() || '1 serving',
      servingGrams: null,
      per100: null,
      perServing: values,
      usedAt: Date.now(),
    };
    if (!save(() => Store.saveProduct(food, editing?.code))) return;
    productView(food, true);
  });

  const content = [];
  if (doubtful.length) content.push(text('Numbers that looked wrong were left blank. Fill them in from the label.', 'fine'));
  content.push(text('Copy from the label, for one serving. Leave anything it doesn’t say blank.', 'fine'), form);
  if (editing) {
    content.push(button('Delete this food', () => {
      if (!confirm(`Delete “${editing.name}” from your foods? Days you already logged keep it.`)) return;
      if (save(() => Store.removeProduct(editing.code))) addFoodView();
    }));
  }
  openSheet(editing ? 'Edit food' : 'New food', ...content);
}
