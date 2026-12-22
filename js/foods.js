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
  const content = [button('New food', () => foodForm(), 'wide solid')];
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
  openSheet(picking ? 'Add ingredient' : 'Add food', ...content);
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

  const name = field('name', 'Name', from.name, { maxLength: 80 });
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
