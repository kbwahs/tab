// Foods pasted from a reply by Claude (or any AI): one line per food.
'use strict';

const INSTRUCTIONS = `You estimate nutrition for my food tracking app. I will send a photo of food, a description, or a recipe (a screenshot, text or a link). My app reads your reply automatically, so the format matters.

REPLY FORMAT
Reply with ONLY one code block, no text before or after it. One food per line, exactly like this:

Food name | 000 cal | 00 protein | 00 carbs | 00 fat | 0 fiber | 0 sugar | 000 sodium

- Protein, carbs, fat, fiber and sugar are in grams. Sodium is in milligrams.
- Whole numbers only. No ranges, no "~", no commas, no words like "about".
- Keep names short, include the portion, and never use the | character in a name. Example: Grilled Chicken, 6 oz

MEALS: ONE LINE OR SEVERAL
- A single dish eaten as one thing (a taco with pork, salsa, cheese and sauce) is ONE line with all its parts added together.
- Separate foods on a plate (beef, mashed potatoes, asparagus) each get their own line.
- If I say "as one" or "separately", do what I say.

RECIPES
When I send a recipe, the first line of the code block is:
RECIPE: Recipe name | makes 6
Then one line per ingredient in the same format, with its amount in the name. The numbers are for the WHOLE amount used in the recipe, not per serving.
- "makes" is the number of servings. If the recipe doesn't say, leave "| makes" off.
- If you cannot open a link or read the screenshot, say so. Never make up a recipe from a link's address or a title.

HOW TO ESTIMATE
- What I tell you about weight, portion, brand or ingredients overrides what you see.
- Judge portion size from the plate, utensils or hands in the photo.
- For meals, include cooking oil, butter, dressings and sauces the food was likely made with. Don't lowball.
- If a nutrition label is visible, use its numbers. For a chain restaurant item, use its published numbers if you know them.
- Check that calories roughly match protein x 4 + carbs x 4 + fat x 9.
- Don't ask me questions. Make your best estimate. If you truly can't estimate a number, leave that part out rather than writing 0.

CORRECTIONS
If I correct you, reply with the whole updated code block, same format.`;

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
  let recipe = null;
  for (const raw of pasted.split(/\r?\n/)) {
    if (/^\s*```/.test(raw)) continue;
    const line = raw.replace(/\*\*|`/g, '').replace(/^\s*(?:[-*•]|\d+[.)]|#+)\s+/, '')
      .trim().replace(/^\||\|$/g, '').trim();
    if (!line || /^[-:| ]+$/.test(line)) continue;
    const header = line.match(/^recipe\s*:\s*(.*)$/i);
    if (header) {
      if (recipe) break; // one recipe at a time
      const [name, ...rest] = header[1].split('|').map((p) => p.trim());
      // A range or a missing count stays blank, to be filled in.
      const makes = rest.join(' ').match(/^(?:(?:makes|serves)\s*:?\s*(\d+(?:\.\d+)?)(?:\s*servings?)?|(\d+(?:\.\d+)?)\s*servings?)$/i);
      recipe = { name: name.slice(0, 80), servings: makes ? makes[1] || makes[2] : '' };
      continue;
    }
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
  return { foods: foods.slice(0, 60), skipped, recipe };
}

// A pasted recipe opens in the recipe form, where ingredients can be swapped.
const showPasted = (found) => (found.recipe ? pastedRecipe(found) : pasteReviewView(found));

function pastedRecipe({ foods, skipped, recipe }) {
  const notes = [];
  for (const food of foods) {
    if (food.unread.length) notes.push(`Couldn’t read “${food.unread.join('”, “')}” for ${food.name}. Swap that ingredient to fill it in.`);
  }
  if (skipped.length) notes.push(`Left out: “${skipped.join('”, “').slice(0, 200)}”`);
  if (!recipe.servings) notes.push('The number of servings was not given. Fill it in.');
  draft = {
    code: `recipe-${Date.now()}`, name: recipe.name, servings: recipe.servings, changed: true, notes,
    items: foods.map((f) => ({ name: f.name, detail: 'estimate', ...f.values })),
  };
  recipeForm();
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
  if (found.foods.length) return showPasted(found);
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
    if (found.foods.length) showPasted(found);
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
