// Weigh-in reminder. An iPhone web app cannot schedule its own notifications without a
// paid-for or always-on server, so this makes repeating events for the Calendar app.
'use strict';

const WEEK = [
  ['MO', 'Monday', 1], ['TU', 'Tuesday', 2], ['WE', 'Wednesday', 3], ['TH', 'Thursday', 4],
  ['FR', 'Friday', 5], ['SA', 'Saturday', 6], ['SU', 'Sunday', 0],
];

// A calendar file with one weekly event for each day that has a time.
function reminderFile(times, now = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  const local = (d) => `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}T${two(d.getHours())}${two(d.getMinutes())}00`;
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, '');

  const events = WEEK.filter(([code]) => times[code]).flatMap(([code, , weekday]) => {
    const [hours, minutes] = times[code].split(':').map(Number);
    const first = new Date(now);
    first.setDate(first.getDate() + ((weekday - first.getDay() + 7) % 7));
    first.setHours(hours, minutes, 0, 0);
    if (first <= now) first.setDate(first.getDate() + 7);
    return [
      'BEGIN:VEVENT',
      `UID:tab-weigh-${code}@tab`, // the same each time, so a new file can replace the old event
      `DTSTAMP:${stamp}`,
      `SEQUENCE:${Math.floor(now.getTime() / 60000) % 100000000}`,
      `DTSTART:${local(first)}`,
      'DURATION:PT5M',
      'RRULE:FREQ=WEEKLY',
      'SUMMARY:Weigh yourself',
      'TRANSP:TRANSPARENT',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:Weigh yourself',
      'TRIGGER:PT0S',
      'END:VALARM',
      'END:VEVENT',
    ];
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Tab//Weigh-in//EN', 'CALSCALE:GREGORIAN', ...events, 'END:VCALENDAR', ''].join('\r\n');
}

async function shareReminder(status) {
  const times = Store.settings().reminder || {};
  if (!Object.values(times).some(Boolean)) { status.textContent = 'Set a time for at least one day.'; return; }
  const file = new File([reminderFile(times)], 'weigh-in-reminder.ics', { type: 'text/calendar' });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] });
    } else {
      const link = el('a', { href: URL.createObjectURL(file), download: file.name });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
    status.textContent = 'Now open that file and tap “Add All”.';
  } catch (error) {
    if (error.name !== 'AbortError') status.textContent = 'The file did not save. Try again.';
  }
}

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
  const times = Store.settings().reminder || {};
  const status = text('', 'status');
  status.setAttribute('role', 'status');
  const inputs = {};

  const summary = el('summary', {});
  const count = () => {
    const n = Object.values(Store.settings().reminder || {}).filter(Boolean).length;
    summary.textContent = `Reminder times (${n ? `${n} ${n === 1 ? 'day' : 'days'} set` : 'none set'})`;
  };
  count();

  const store = () => {
    const next = Object.fromEntries(Object.entries(inputs).map(([code, input]) => [code, input.value]));
    if (save(() => Store.setSetting('reminder', next))) {
      status.textContent = 'Times saved. Make the calendar file to apply them.';
      count();
    }
  };
  const row = (id, label, value, onChange) => {
    const input = el('input', { type: 'time', id, value });
    input.addEventListener('change', () => onChange(input));
    return { input, box: el('div', { className: 'time-row' }, el('label', { htmlFor: id, textContent: label }), input) };
  };

  const rows = WEEK.map(([code, day]) => {
    const made = row(`remind-${code}`, day, times[code] || '', store);
    inputs[code] = made.input;
    return made.box;
  });
  const all = row('remind-all', 'Set every day to', '', (input) => {
    for (const each of Object.values(inputs)) each.value = input.value;
    store();
  });

  const every = el('select', { id: 'weigh-every' },
    ...[['day', 'Daily'], ['week', 'Weekly'], ['auto', 'Only if I forget'], ['off', 'Off']].map(([value, textContent]) => el('option', { value, textContent })));
  every.value = weighEvery();
  const day = el('select', { id: 'weigh-day' },
    ...WEEK.map(([, textContent, number]) => el('option', { value: String(number), textContent })));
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
    labelled('Ask for my weight when I open the app', every), dayBox, hint,
    el('details', {}, summary,
      text('Pick a time for each day. Leave a day blank for no reminder.'),
      all.box, ...rows,
      button('Add to my calendar', () => shareReminder(status), 'wide solid'),
      status),
    el('details', {}, el('summary', { textContent: 'How this works' }),
      text('Your iPhone’s Calendar app sends the notification, so it arrives even when Tab is closed.'),
      text('Tap the button, choose “Save to Files”, then open that file in Files and tap “Add All”. Put it in its own calendar named Weigh-in.'),
      text('To change or stop it, delete the Weigh-in calendar, then add a new file if you want one.')));
}
