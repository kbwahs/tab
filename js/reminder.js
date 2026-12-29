// The weigh-in popup: how often it asks, and on which day.
'use strict';

const WEEK = [
  ['Monday', 1], ['Tuesday', 2], ['Wednesday', 3], ['Thursday', 4],
  ['Friday', 5], ['Saturday', 6], ['Sunday', 0],
];

// How often to ask: 'day', 'week', 'auto' (only after missed days) or 'off'. An older on/off choice still counts.
const weighEvery = () => Store.settings().weighEvery || (Store.settings().weighPrompt === false ? 'off' : 'day');
const weighDay = () => Store.settings().weighDay ?? 1; // Monday

// The most recent day a weigh-in came due.
function weighDue() {
  const date = new Date();
  if (weighEvery() === 'week') date.setDate(date.getDate() - ((date.getDay() - weighDay() + 7) % 7));
  return dayKey(date);
}

// Asks for a weight the first time the app is opened on or after the day it is due.
function askWeight() {
  if (weighEvery() === 'off' || sheet.open) return;
  const due = weighDue();
  if ((Store.settings().askedOn || '') >= due) return;
  if (Store.weights().some((w) => w.date >= due)) return;
  // "Only if I forget": quiet until two whole days have gone by without a weigh-in.
  const last = Store.weights().at(-1);
  if (weighEvery() === 'auto' && last && daysBetween(last.date, today()) < 3) return;
  if (!save(() => Store.setSetting('askedOn', today()))) return;

  const input = el('input', { type: 'text', inputMode: 'decimal', id: 'morning-weight', autocomplete: 'off' });
  const error = text('', 'status');
  error.setAttribute('role', 'alert');
  const form = el('form', { noValidate: true },
    labelled('Weight (lb)', input), error,
    el('button', { type: 'submit', className: 'wide solid', textContent: 'Save weight' }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const pounds = typedNumber(input);
    if (!(pounds >= 60 && pounds <= 800)) { error.textContent = 'Enter your weight in pounds.'; return; }
    if (!save(() => Store.saveWeight({ date: today(), pounds }))) return;
    sheet.close();
    render();
  });
  openSheet('Time to weigh in', form, button(weighEvery() === 'week' ? 'Skip this week' : 'Skip today', () => sheet.close()));
}

function renderReminder() {
  const every = el('select', { id: 'weigh-every' },
    ...[['day', 'Daily'], ['week', 'Weekly'], ['auto', 'Only if I forget'], ['off', 'Off']].map(([value, textContent]) => el('option', { value, textContent })));
  every.value = weighEvery();
  const day = el('select', { id: 'weigh-day' },
    ...WEEK.map(([textContent, number]) => el('option', { value: String(number), textContent })));
  day.value = String(weighDay());
  const dayBox = labelled('On', day);
  dayBox.hidden = every.value !== 'week';
  const hint = text('Stays quiet unless two full days go by with no weigh-in.', 'fine');
  hint.hidden = every.value !== 'auto';
  every.addEventListener('change', () => {
    dayBox.hidden = every.value !== 'week';
    hint.hidden = every.value !== 'auto';
    save(() => Store.setSetting('weighEvery', every.value));
  });
  day.addEventListener('change', () => save(() => Store.setSetting('weighDay', Number(day.value))));

  $('#reminder').replaceChildren(
    labelled('Ask for my weight when I open the app', every), dayBox, hint);
}
