// Daily goals: calculated from your stats, or typed in. An estimate, not medical advice.
'use strict';

const Goals = (() => {
  // Everyday movement only. Logged activity is added back separately, so they count once.
  const ACTIVITY = [
    ['1.2', 'Mostly sitting'],
    ['1.375', 'Some walking or standing'],
    ['1.55', 'On my feet most of the day'],
    ['1.725', 'Physical job'],
  ];
  // Calories per day: a pound a week is about 500.
  const AIMS = [
    ['-500', 'Lose about 1 lb a week'],
    ['-250', 'Lose about ½ lb a week'],
    ['0', 'Stay the same'],
    ['250', 'Gain about ½ lb a week'],
    ['500', 'Gain about 1 lb a week'],
  ];

  // Grams of protein per pound, and the most of the calories it may take.
  const PROTEIN = [
    ['standard', 'Standard (0.8 g per lb)'],
    ['high', 'High (1 g per lb)'],
  ];
  const PROTEIN_RULES = { standard: [0.8, 0.3], high: [1, 0.35] };

  // Returns { targets, note } or { error }.
  function calculate({ sex, age, feet, inches, pounds, activity, aim, protein: level }) {
    if (sex !== 'female' && sex !== 'male') return { error: 'Choose female or male. The formula needs it.' };
    if (!(age >= 1 && age <= 110)) return { error: 'Enter your age in years.' };
    if (age < 18) return { error: 'This formula is for adults. Ask a doctor for your numbers, then type them below.' };
    const totalInches = feet * 12 + inches;
    if (!(feet >= 3 && feet <= 8 && inches >= 0 && inches < 12)) return { error: 'Enter your height in feet and inches.' };
    if (!(pounds >= 60 && pounds <= 800)) return { error: 'Enter your weight in pounds.' };

    const rest = 10 * (pounds * 0.45359237) + 6.25 * (totalInches * 2.54) - 5 * age + (sex === 'male' ? 5 : -161);
    const burn = rest * Number(activity);
    const bmi = (pounds * 703) / (totalInches ** 2);
    let change = Number(aim);
    const notes = [`You use about ${fmt(burn)} calories on a day without logged activity.`];
    if (change < 0 && bmi < 18.5) {
      change = 0;
      notes.push('Your weight is already low for your height, so this does not cut calories. Talk to a doctor first.');
    }
    const floor = sex === 'male' ? 1500 : 1200;
    let kcal = Math.round((burn + change) / 10) * 10;
    if (kcal < floor) {
      kcal = floor;
      notes.push(`Raised to ${fmt(floor)}, the lowest this app will suggest.`);
    }

    const [perPound, share] = PROTEIN_RULES[level] || PROTEIN_RULES.standard;
    const protein = Math.round(Math.min(perPound * pounds, (kcal * share) / 4));
    if (protein < Math.round(perPound * pounds)) notes.push(`Protein is capped at ${share * 100}% of your calories.`);
    const fat = Math.round((kcal * 0.3) / 9);
    const carbs = Math.round((kcal - protein * 4 - fat * 9) / 4);
    return {
      targets: { kcal, protein, carbs, fat, fiber: Math.round((kcal / 1000) * 14), sugar: 50, sodium: 2300 },
      note: notes.join(' '),
    };
  }

  return { ACTIVITY, AIMS, PROTEIN, calculate };
})();

const GOAL_FIELDS = [
  ['kcal', 'Calories'], ['protein', 'Protein (g)'], ['carbs', 'Carbs (g)'], ['fat', 'Fat (g)'],
  ['fiber', 'Fiber (g)'], ['sugar', 'Sugar limit (g)'], ['sodium', 'Sodium limit (mg)'],
];

function goalsView() {
  const profile = Store.profile() || {};
  const current = Store.targets();

  const input = (id, value, mode = 'numeric') => el('input', {
    type: 'text', id: `goal-${id}`, inputMode: mode, autocomplete: 'off', value: value ?? '',
  });
  const select = (id, options, value) => {
    const node = el('select', { id: `goal-${id}` },
      ...options.map(([v, label]) => el('option', { value: v, textContent: label })));
    node.value = value ?? options[0][0];
    return node;
  };

  const stats = {
    sex: select('sex', [['', 'Choose'], ['female', 'Female'], ['male', 'Male']], profile.sex),
    age: input('age', profile.age),
    feet: input('feet', profile.feet),
    inches: input('inches', profile.inches),
    pounds: input('pounds', Store.weights().at(-1)?.pounds ?? profile.pounds, 'decimal'),
    activity: select('activity', Goals.ACTIVITY, profile.activity),
    aim: select('aim', Goals.AIMS, profile.aim ?? '0'),
    protein: select('level', Goals.PROTEIN, profile.protein),
  };
  const goals = Object.fromEntries(GOAL_FIELDS.map(([key]) => [key, input(key, current?.[key])]));

  const readProfile = () => ({
    sex: stats.sex.value,
    age: stats.age.value.trim() === '' ? null : typedNumber(stats.age),
    feet: stats.feet.value.trim() === '' ? null : typedNumber(stats.feet),
    inches: typedNumber(stats.inches), // blank means 0
    pounds: stats.pounds.value.trim() === '' ? null : typedNumber(stats.pounds),
    activity: stats.activity.value,
    aim: stats.aim.value,
    protein: stats.protein.value,
  });

  const note = text('', 'status');
  note.setAttribute('role', 'status');
  const error = text('', 'status');
  error.setAttribute('role', 'alert');

  // Keeps the goals along with the stats that were typed.
  const keep = (targets) => {
    const clean = Object.fromEntries(Object.entries(readProfile()).filter(([, v]) => v !== null && !Number.isNaN(v)));
    if (!save(() => Store.saveGoals(targets, clean))) return false;
    TARGET = targets;
    render();
    return true;
  };

  const finish = () => {
    sheet.close();
    showView('today');
    render();
    scrollTo({ top: 0 });
  };
  const done = button('Done', finish, 'wide solid');
  done.hidden = true;

  // Calculating saves straight away; the boxes below are for changing a number.
  const calculate = button('Calculate and use these goals', () => {
    const result = Goals.calculate(readProfile());
    error.textContent = '';
    done.hidden = true;
    if (result.error) { note.textContent = result.error; return; }
    const t = result.targets;
    for (const [key] of GOAL_FIELDS) goals[key].value = t[key];
    if (!keep(t)) return;
    note.textContent = `Saved. Your goals are now ${fmt(t.kcal)} calories, protein ${t.protein}g, carbs ${t.carbs}g, fat ${t.fat}g. ${result.note}`;
    done.hidden = false;
  });

  const pair = (a, b) => el('div', { className: 'pair' }, a, b);
  const form = el('form', { noValidate: true },
    el('h3', { textContent: 'Work them out' }),
    pair(labelled('Sex', stats.sex), labelled('Age', stats.age)),
    pair(labelled('Height (ft)', stats.feet), labelled('(in)', stats.inches)),
    labelled('Weight (lb)', stats.pounds),
    labelled('Daily activity, not counting logged activity', stats.activity),
    labelled('Goal', stats.aim),
    labelled('Protein', stats.protein),
    calculate, note, done,
    el('h3', { textContent: 'Your daily goals' }),
    text('Edit any number, or skip the calculator and type your own.', 'fine'),
    labelled('Calories', goals.kcal),
    pair(labelled('Protein (g)', goals.protein), labelled('Carbs (g)', goals.carbs)),
    pair(labelled('Fat (g)', goals.fat), labelled('Fiber (g)', goals.fiber)),
    pair(labelled('Sugar limit (g)', goals.sugar), labelled('Sodium limit (mg)', goals.sodium)),
    error,
    el('button', { type: 'submit', className: 'wide solid', textContent: 'Save my changes' }));

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const targets = {};
    for (const [key, label] of GOAL_FIELDS) {
      const n = typedNumber(goals[key]);
      if (!(n > 0 && n <= 100000)) {
        error.textContent = `Enter a number above zero for ${label.toLowerCase()}.`;
        goals[key].focus();
        return;
      }
      targets[key] = Math.round(n);
    }
    if (keep(targets)) finish();
  });

  openSheet('Daily goals', text('An estimate to start from, not medical advice. Stays on this phone.', 'fine'), form);
}

/* ---------- activity ---------- */

// Stored under "runs", the name from when runs were the only kind.
// "needs" is what an estimate takes; without it, only your own number counts.
const ACTIVITIES = {
  '': { label: 'Not specified', title: 'Activity', fields: ['miles'] },
  run: { label: 'Run', fields: ['miles'], needs: ['miles'] },
  walk: { label: 'Walk', fields: ['miles'], needs: ['miles'] },
  stairs: { label: 'Stairmaster', fields: ['flights'], needs: ['flights'] },
  bike: { label: 'Bike', fields: ['miles'], needs: ['miles', 'minutes'] },
  lifting: { label: 'Lifting', fields: [] },
  other: { label: 'Other', title: 'Activity', fields: ['miles'] },
};

// Entries from before there was a choice were all runs.
const activityOf = (a) => a.type ?? 'run';

// Effort on a bike by average speed, in multiples of resting.
const bikeEffort = (mph) => [[10, 4], [12, 6.8], [14, 8], [16, 10], [20, 12]].find(([under]) => mph < under)?.[1] ?? 15.8;

// Extra calories over what you would have burned resting anyway.
// The daily goal already covers resting, so counting the total would count it twice.
function estimateCalories(type, { miles, flights, minutes }, pounds) {
  if (type === 'run') return Math.round(0.63 * pounds * miles);
  if (type === 'walk') return Math.round(0.3 * pounds * miles);
  if (type === 'stairs') return Math.round(0.02 * pounds * flights); // a flight of about 16 steps
  const hours = minutes / 60;
  return Math.round((bikeEffort(miles / hours) - 1) * pounds * 0.45359237 * hours);
}

const WANTED = {
  run: 'the distance', walk: 'the distance', stairs: 'the flights', bike: 'the distance and time',
};
const LIMITS = {
  minutes: [3000, 'Enter minutes as a number, or leave it blank.'],
  miles: [500, 'Enter miles as a number, or leave it blank.'],
  flights: [2000, 'Enter flights as a number, or leave it blank.'],
  burned: [20000, 'Enter calories as a number, or leave it blank.'],
};

function runView() {
  const earlier = Store.allRuns().at(-1);
  const input = (id, value, mode, placeholder = 'Optional') => el('input', {
    type: 'text', id: `run-${id}`, inputMode: mode, autocomplete: 'off', value: value ?? '', placeholder,
  });
  const kind = el('select', { id: 'run-type' },
    ...Object.entries(ACTIVITIES).map(([value, a]) => el('option', { value, textContent: a.label })));
  kind.value = earlier ? activityOf(earlier) : '';

  const fields = {
    minutes: input('minutes', '', 'decimal'),
    miles: input('miles', '', 'decimal'),
    flights: input('flights', '', 'numeric'),
    burned: input('watch', '', 'numeric'),
  };
  const lastPounds = Store.weights().at(-1)?.pounds ?? Store.profile()?.pounds
    ?? Store.allRuns().filter((r) => r.pounds).at(-1)?.pounds;
  const pounds = input('pounds', lastPounds, 'decimal', '');

  const boxes = {
    minutes: labelled('Time (minutes)', fields.minutes),
    miles: labelled('Distance (miles)', fields.miles),
    flights: labelled('Flights (floors)', fields.flights),
    burned: labelled('Calories burned', fields.burned),
  };
  const weightBox = labelled('Your weight (lb), for the estimate', pounds);
  const preview = text('', 'status');
  const error = text('', 'status');
  error.setAttribute('role', 'alert');

  const read = () => {
    const type = kind.value;
    const spec = ACTIVITIES[type];
    const run = { type };
    for (const [key, field] of Object.entries(fields)) {
      const used = key === 'minutes' || key === 'burned' || spec.fields.includes(key);
      if (!used || !field.value.trim()) continue;
      const n = typedNumber(field);
      if (!(n > 0 && n <= LIMITS[key][0])) return { problem: LIMITS[key][1] };
      run[key] = n;
    }
    if (!type && Object.keys(run).length === 1) return { problem: 'Choose an activity or enter a number.' };

    const { burned, ...rest } = run;
    if (burned !== undefined) return { run: { ...rest, kcal: Math.round(burned), estimated: false } };
    if (spec.needs?.every((key) => run[key] !== undefined)) {
      const weight = pounds.value.trim() ? typedNumber(pounds) : null;
      if (weight === null) return { run: { ...rest, kcal: null, estimated: false }, missing: 'your weight' };
      if (!(weight >= 60 && weight <= 800)) return { problem: 'Enter your weight in pounds, or leave it blank.' };
      return { run: { ...rest, pounds: weight, kcal: estimateCalories(type, run, weight), estimated: true } };
    }
    return { run: { ...rest, kcal: null, estimated: false }, missing: WANTED[type] };
  };

  const update = () => {
    const spec = ACTIVITIES[kind.value];
    boxes.miles.hidden = !spec.fields.includes('miles');
    boxes.flights.hidden = !spec.fields.includes('flights');
    weightBox.hidden = !spec.needs;
    error.textContent = '';
    const { run, missing } = read();
    if (!run) preview.textContent = '';
    else if (run.kcal === null) {
      preview.textContent = `Saves with no calories, so your budget won’t change.${missing ? ` For an estimate, add ${missing}.` : ''}`;
    } else {
      preview.textContent = `${run.estimated ? 'About ' : ''}${fmt(run.kcal)} burned; ${fmt(runCredit([run]))} added to your budget (${Math.round(runShare() * 100)}%).`;
    }
  };
  kind.addEventListener('change', update);
  for (const node of [...Object.values(fields), pounds]) node.addEventListener('input', update);

  const form = el('form', { noValidate: true },
    labelled('Activity', kind), boxes.minutes, boxes.miles, boxes.flights, boxes.burned,
    text('From a watch or machine? Use active calories, not total.', 'fine'),
    weightBox, preview, error,
    el('button', { type: 'submit', className: 'wide solid', textContent: 'Log activity' }));

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const { run, problem } = read();
    if (problem) { error.textContent = problem; return; }
    const same = Store.runsOn(viewing).some((r) => activityOf(r) === run.type
      && ['minutes', 'miles', 'flights', 'kcal'].every((key) => (r[key] ?? null) === (run[key] ?? null)));
    if (same && !confirm('The same activity is already logged for this day. Add another?')) return;
    if (!save(() => Store.addRun({ id: newId(), date: viewing, ...run }))) return;
    sheet.close();
    render();
    bump({ kcal: runCredit([run]) });
    scrollTo({ top: 0 });
  });

  openSheet('Log activity', form);
  update();
}

function runLine(run) {
  const spec = ACTIVITIES[activityOf(run)];
  const amount = run.miles ? `${run.miles} mi` : run.flights ? `${run.flights} flights` : '';
  const title = [spec.title || spec.label, amount].filter(Boolean).join(', ');
  const remove = el('button', { type: 'button', className: 'remove', textContent: '×' });
  remove.setAttribute('aria-label', `Remove ${title}`);
  remove.addEventListener('click', () => {
    if (!save(() => Store.removeRun(run.id))) return;
    render();
    offerUndo(`Removed ${title}`, () => Store.addRun(run));
  });
  const detail = [
    run.minutes ? `${fmt(run.minutes)} min` : '',
    run.kcal === null ? 'no calories' : run.estimated ? 'estimate' : 'your number',
    run.kcal === null ? '' : `+${fmt(runCredit([run]))} to budget`,
  ].filter(Boolean).join(' · ');
  const line = lineFor(title, detail, run.kcal === null ? '—' : fmt(run.kcal), remove);
  line.classList.add('run');
  return line;
}
