// Foods pasted from a reply by Claude (or any AI): one line per food.
'use strict';

const INSTRUCTIONS = `When I send you a photo or a description of food, estimate its nutrition and reply with ONLY a code block, one food per line, in exactly this format:
Food name | 000 cal | 00 protein | 00 carbs | 00 fat | 0 fiber | 0 sugar | 000 sodium
Protein, carbs, fat, fiber and sugar are grams. Sodium is milligrams.
One dish eaten as one thing (a taco with pork, salsa, cheese and sauce) is ONE line with everything added together.
Separate foods on a plate (beef, mashed potatoes, asparagus) each get their own line.
Use single numbers, never ranges. If you can't estimate a number, leave that part out. Use any portion details I give you.`;

const LABELS = {
  kcal: 'calories|calorie|kcal|cals|cal',
  protein: 'protein',
  carbs: 'carbohydrates|carbs|carb',
  fat: 'fat',
  fiber: 'fiber|fibre',
  sugar: 'sugars|sugar',
  sodium: 'sodium',
};

// One part of a line, such as "42 protein", "42g protein" or "Protein: 42g".
function readPart(part) {
  for (const [key, words] of Object.entries(LABELS)) {
    const match = part.match(new RegExp(`^~?\\s*([\\d.,]+)\\s*(?:g|mg)?\\s*(?:${words})$`, 'i'))
      || part.match(new RegExp(`^(?:${words})\\s*:?\\s*~?\\s*([\\d.,]+)\\s*(?:g|mg)?$`, 'i'));
    if (!match) continue;
    const typed = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(match[1]) ? match[1].replace(/,/g, '') : match[1].replace(',', '.');
    const n = Number(typed);
    return Number.isFinite(n) && n <= 100000 ? { key, n } : null;
  }
  return null;
}

// Returns the foods, and the lines that were not understood, so nothing vanishes silently.
function readPasted(pasted) {
  const foods = [];
  const skipped = [];
  for (const raw of pasted.split(/\r?\n/)) {
    if (/^\s*```/.test(raw)) continue;
    const line = raw.replace(/\*\*|`/g, '').replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '')
      .trim().replace(/^\||\|$/g, '').trim();
    if (!line || /^[-:| ]+$/.test(line)) continue;
    const parts = line.split('|').map((p) => p.trim()).filter(Boolean);
    const values = Object.fromEntries(NUTRIENTS.map((k) => [k, null])); // missing stays unknown
    const unread = [];
    let name = '';
    parts.forEach((part, i) => {
      const found = readPart(part);
      if (found) values[found.key] = found.n;
      else if (i === 0) name = part.slice(0, 80);
      else unread.push(part);
    });
    if (parts.length < 2 || NUTRIENTS.every((k) => values[k] === null)) skipped.push(line);
    else foods.push({ name: name || 'Pasted food', values, unread });
  }
  return { foods: foods.slice(0, 30), skipped };
}

// iPhone shows a small "Paste" bubble here; tapping it hands over the text.
async function pasteFromClaude() {
  let pasted;
  try {
    pasted = await navigator.clipboard.readText();
  } catch {
    return pasteBoxView('', 'Nothing was pasted. Press and hold the box below, then tap Paste.');
  }
  const found = readPasted(pasted);
  if (found.foods.length) return pasteReviewView(found);
  return pasteBoxView(pasted, pasted.trim() ? 'No foods found in that. Check the text below.' : 'The clipboard is empty.');
}

function pasteBoxView(start = '', message = '') {
  const box = el('textarea', { id: 'pasted', rows: 6, value: start, placeholder: 'Taco | 320 cal | 18 protein | 22 carbs | 17 fat' });
  const status = text(message, 'status');
  status.setAttribute('role', 'alert');
  const form = el('form', {}, el('label', { htmlFor: 'pasted', textContent: 'Claude’s reply' }), box, status,
    el('button', { type: 'submit', className: 'wide solid', textContent: 'Read it' }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const found = readPasted(box.value);
    if (found.foods.length) pasteReviewView(found);
    else status.textContent = 'No foods found. Each food needs a line like the example, with | between the parts.';
  });
  openSheet('Paste from Claude', form, instructionsBlock());
}

function instructionsBlock() {
  const shownText = el('textarea', { rows: 8, readOnly: true, value: INSTRUCTIONS });
  shownText.setAttribute('aria-label', 'Instructions for Claude');
  const copy = button('Copy instructions for Claude', async () => {
    try {
      await navigator.clipboard.writeText(INSTRUCTIONS);
      copy.textContent = 'Copied. Paste into a Claude Project';
    } catch {
      details.open = true;
      shownText.select();
    }
  });
  const details = el('details', {}, el('summary', { textContent: 'See the instructions' }), shownText);
  return el('div', {},
    text('First time? In the Claude app, make a Project and paste these into its instructions. Then just send it photos.', 'fine'),
    copy, details);
}

function pasteReviewView({ foods, skipped }) {
  const meal = mealSelect(defaultMeal());
  const list = el('div', {});
  const error = text('', 'status');
  error.setAttribute('role', 'alert');
  const where = viewing === today() ? 'today' : dayName(viewing);
  const submit = el('button', { type: 'submit', className: 'wide solid' });
  let cards = [];

  const update = () => {
    submit.disabled = !cards.length;
    submit.textContent = `Add ${cards.length} ${cards.length === 1 ? 'food' : 'foods'} to ${where}`;
  };

  cards = foods.map((food, i) => {
    const input = (key, label, value, mode = 'decimal') => {
      const node = el('input', { type: 'text', inputMode: mode, id: `paste-${i}-${key}`, autocomplete: 'off', value: value ?? '' });
      return { node, box: labelled(label, node) };
    };
    const name = input('name', 'Name', food.name, 'text');
    name.node.autocapitalize = 'words';
    const numbers = {
      kcal: input('kcal', 'Calories', food.values.kcal), protein: input('protein', 'Protein (g)', food.values.protein),
      carbs: input('carbs', 'Carbs (g)', food.values.carbs), fat: input('fat', 'Fat (g)', food.values.fat),
    };
    const extras = [['fiber', 'Fiber', 'g'], ['sugar', 'Sugar', 'g'], ['sodium', 'Sodium', 'mg']]
      .filter(([key]) => food.values[key] !== null)
      .map(([key, label, unit]) => `${label} ${food.values[key]}${unit}`);
    const card = { name: name.node, numbers, values: food.values };
    const pair = (a, b) => el('div', { className: 'pair' }, numbers[a].box, numbers[b].box);
    card.node = el('div', { className: 'pasted-food' },
      name.box, pair('kcal', 'protein'), pair('carbs', 'fat'),
      ...(extras.length ? [text(extras.join(' · '), 'fine')] : []),
      ...(food.unread.length ? [text(`Couldn’t read “${food.unread.join('”, “')}”. Check the boxes.`, 'warning')] : []),
      button('Remove', () => {
        cards = cards.filter((c) => c !== card);
        card.node.remove();
        update();
      }, 'quiet'));
    list.append(card.node);
    return card;
  });

  const form = el('form', { noValidate: true },
    ...(skipped.length ? [text(`Left out ${skipped.length === 1 ? 'a line' : `${skipped.length} lines`} that did not look like food: “${skipped.join('”, “').slice(0, 200)}”`, 'fine')] : []),
    list, labelled('Meal', meal), error, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const entries = [];
    for (const card of cards) {
      const values = { ...card.values };
      for (const [key, field] of Object.entries(card.numbers)) {
        const typed = field.node.value.trim();
        const n = typed === '' ? null : typedNumber(field.node);
        if (n !== null && !(n >= 0 && n <= 100000)) {
          error.textContent = 'Use plain numbers, or leave a box blank.';
          return field.node.focus();
        }
        values[key] = n;
      }
      const name = card.name.value.trim() || 'Pasted food';
      if (NUTRIENTS.every((k) => values[k] === null)) {
        error.textContent = `${name} has no numbers. Fill one in, or remove it.`;
        return undefined;
      }
      entries.push({ id: `${newId()}-${entries.length}`, date: viewing, meal: meal.value, name, detail: '1 × estimate', ...values });
    }
    if (entries.length && save(() => Store.addEntries(entries))) finishAdding(combined(entries));
    return undefined;
  });

  openSheet('Check before adding', form, button('Paste something else', () => pasteBoxView()));
  update();
}
