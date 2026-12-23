// Weigh-ins, the trend line, goal suggestions and "what fits".
'use strict';

const DAY = 86400000;
const daysBetween = (a, b) => Math.round((new Date(`${b}T12:00`) - new Date(`${a}T12:00`)) / DAY);
const daysAgo = (n) => {
  const date = new Date(`${today()}T12:00`);
  date.setDate(date.getDate() - n);
  return dayKey(date);
};
const shortDate = (key) => new Date(`${key}T12:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/* ---------- runs: how much of the estimate goes into the budget ---------- */

const runShare = () => (Store.settings().runPercent ?? 50) / 100;
const runCredit = (runs) => Math.round(runs.reduce((n, r) => n + r.kcal, 0) * runShare());

/* ---------- trend ---------- */

// A smoothed weight, so one salty day does not move the line much.
function trendOf(weights) {
  let trend = null;
  let previous = null;
  return weights.map((w) => {
    trend = trend === null ? w.pounds
      : trend + (1 - 0.9 ** daysBetween(previous, w.date)) * (w.pounds - trend);
    previous = w.date;
    return { ...w, trend };
  });
}

// Pounds per day, from a straight line through the weigh-ins.
function slopeOf(weights) {
  const xs = weights.map((w) => daysBetween(weights[0].date, w.date));
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  const mx = mean(xs);
  const my = mean(weights.map((w) => w.pounds));
  const top = xs.reduce((n, x, i) => n + (x - mx) * (weights[i].pounds - my), 0);
  const bottom = xs.reduce((n, x) => n + (x - mx) ** 2, 0);
  return bottom ? top / bottom : 0;
}

/* ---------- goal check: the last 2 to 4 weeks ---------- */

const NEED = { span: 14, weighIns: 6, days: 10 };

// Days that can be used: before today, with every calorie known.
function reviewData() {
  const from = daysAgo(28);
  const weights = Store.weights().filter((w) => w.date >= from);
  const first = weights[0]?.date;
  const last = weights.at(-1)?.date;
  const span = first ? daysBetween(first, last) : 0;
  const days = [];
  if (first) {
    const goal = (Store.targets() || EXAMPLE).kcal;
    for (let n = 28; n >= 1; n -= 1) {
      const date = daysAgo(n);
      if (date < first || date > last) continue;
      const entries = Store.entriesOn(date);
      if (!entries.length) continue;
      const sum = sumOf(entries, 'kcal');
      if (sum.partial) continue;
      // A day far under the goal was probably not logged in full.
      days.push({ date, kcal: sum.total, use: sum.total >= goal * 0.5 });
    }
  }
  return { weights, first, last, span, days };
}

function stillNeeded({ weights, span, days }) {
  const needs = [];
  if (!Store.targets()) needs.push('your own daily goals (Setup)');
  if (weights.length < NEED.weighIns) needs.push(`${NEED.weighIns - weights.length} more weigh-ins`);
  if (span < NEED.span) needs.push(`weigh-ins spread over ${NEED.span} days (${span} so far)`);
  const used = days.filter((d) => d.use).length;
  if (used < NEED.days) needs.push(`${NEED.days - used} more fully logged days`);
  return needs;
}

// The arithmetic behind a suggestion. Returns { kcal, ... } or { reason }.
function suggestTarget(data, chosen, aim) {
  const profile = Store.profile() || {};
  const current = Store.targets().kcal;
  if (profile.age && profile.age < 18) return { reason: 'Goal suggestions are for adults. Ask a doctor about your numbers.' };
  if (chosen.length < NEED.days) return { reason: `Choose at least ${NEED.days} days.` };

  const intake = chosen.reduce((n, d) => n + d.kcal, 0) / chosen.length;
  const perDay = slopeOf(data.weights);
  const burn = intake - perDay * 3500; // a pound is about 3,500 calories
  if (!(burn > 1000 && burn < 6000)) {
    return { reason: 'These numbers do not add up to a believable result. Check the weigh-ins and logged days.' };
  }

  // Today is left out, as it is for food.
  const days = data.last === today() ? data.span : data.span + 1;
  let run = 0;
  for (let i = 0; i < days; i += 1) {
    const date = new Date(`${data.first}T12:00`);
    date.setDate(date.getDate() + i);
    run += Store.runsOn(dayKey(date)).reduce((n, r) => n + r.kcal, 0);
  }
  run /= days;

  let change = aim;
  const notes = [];
  const inches = (profile.feet || 0) * 12 + (profile.inches || 0);
  const weight = data.weights.at(-1).pounds;
  if (change < 0 && inches && (weight * 703) / (inches ** 2) < 18.5) {
    change = 0;
    notes.push('Your weight is already low for your height, so this does not cut calories.');
  }

  // The daily goal leaves out the part of running that gets added back.
  let kcal = burn + change - run * runShare();
  if (Math.abs(kcal - current) > 200) {
    kcal = current + Math.sign(kcal - current) * 200;
    notes.push('Limited to a 200 calorie step. Check again in two weeks.');
  }
  kcal = Math.round(kcal / 10) * 10;
  const floor = profile.sex === 'male' ? 1500 : 1200;
  if (kcal < floor) {
    kcal = floor;
    notes.push(`Held at ${fmt(floor)}, the lowest this app will suggest.`);
  }
  return { kcal, current, intake, perWeek: perDay * 7, burn, run, notes };
}

// Protein stays put; carbs and fat absorb the change.
function newTargets(old, kcal) {
  const delta = kcal - old.kcal;
  const carbShare = (old.carbs * 4) / (old.carbs * 4 + old.fat * 9);
  return {
    ...old,
    kcal,
    carbs: Math.max(1, Math.round(old.carbs + (delta * carbShare) / 4)),
    fat: Math.max(1, Math.round(old.fat + (delta * (1 - carbShare)) / 9)),
  };
}

const defaultAim = () => Number(Store.profile()?.aim ?? 0);

// Shown on Today at most every two weeks, and only when the change matters.
function hasSuggestion() {
  const { reviewedAt } = Store.settings();
  if (reviewedAt && daysBetween(reviewedAt, today()) < 14) return false;
  const data = reviewData();
  if (stillNeeded(data).length) return false;
  const result = suggestTarget(data, data.days.filter((d) => d.use), defaultAim());
  return !!result.kcal && Math.abs(result.kcal - result.current) >= 50;
}

function reviewView() {
  const data = reviewData();
  const aim = el('select', { id: 'review-aim' },
    ...Goals.AIMS.map(([v, label]) => el('option', { value: v, textContent: label })));
  aim.value = String(defaultAim());
  const result = el('div', {});

  const boxes = data.days.map((day) => {
    const box = el('input', { type: 'checkbox', checked: day.use });
    box.addEventListener('change', () => update());
    day.box = box;
    return el('label', { className: 'check' }, box, el('span', {},
      el('span', { className: 'name', textContent: `${shortDate(day.date)}: ${fmt(day.kcal)} cal` }),
      ...(day.use ? [] : [el('span', { className: 'detail', textContent: 'Looks incomplete, so left out' })])));
  });

  const done = () => {
    sheet.close();
    render();
    renderWeek();
  };

  function update() {
    const next = suggestTarget(data, data.days.filter((d) => d.box.checked), Number(aim.value));
    if (next.reason) { result.replaceChildren(text(next.reason, 'status')); return; }
    const old = Store.targets();
    const proposed = newTargets(old, next.kcal);
    const way = next.perWeek < -0.05 ? `losing ${Math.abs(next.perWeek).toFixed(1)} lb a week`
      : next.perWeek > 0.05 ? `gaining ${next.perWeek.toFixed(1)} lb a week` : 'holding steady';
    const content = [
      text(`You averaged ${fmt(next.intake)} calories and were ${way}. That suggests you burn about ${fmt(next.burn)} a day, runs included.`),
      el('dl', { className: 'facts' }, ...[['Calories', 'kcal', ''], ['Protein', 'protein', 'g'], ['Carbs', 'carbs', 'g'], ['Fat', 'fat', 'g']]
        .map(([label, key, unit]) => el('div', {}, el('dt', { textContent: label }),
          el('dd', { textContent: `${fmt(old[key])}${unit} → ${fmt(proposed[key])}${unit}` })))),
      ...next.notes.map((n) => text(n, 'fine')),
    ];
    if (Math.abs(next.kcal - old.kcal) < 50) {
      content.push(text('Your goal is already about right. No change needed.', 'status'),
        button('OK', () => { if (save(() => Store.setSetting('reviewedAt', today()))) done(); }, 'wide solid'));
    } else {
      content.push(
        button('Approve new goal', () => {
          const profile = { ...(Store.profile() || {}), aim: aim.value };
          if (!save(() => Store.saveGoals(proposed, profile))) return;
          save(() => Store.setSetting('reviewedAt', today()));
          TARGET = proposed;
          done();
        }, 'wide solid'),
        button('Keep my current goal', () => { if (save(() => Store.setSetting('reviewedAt', today()))) done(); }));
    }
    result.replaceChildren(...content);
  }

  aim.addEventListener('change', update);
  openSheet('Goal check',
    text('Nothing changes unless you approve it. It is an estimate, only as good as the logging.', 'fine'),
    labelled('Goal', aim),
    el('details', {}, el('summary', { textContent: `Days used (${data.days.filter((d) => d.use).length})` }), ...boxes),
    result);
  update();
}

/* ---------- goal weight ---------- */

// What to say about reaching the goal weight. A date needs a real trend behind it.
function goalOutlook(goal) {
  const all = trendOf(Store.weights());
  if (!all.length) return 'Log a weigh-in to see how far you have to go.';
  const togo = goal - all.at(-1).trend;
  if (Math.abs(togo) < 0.5) return 'You are at your goal weight.';
  const left = `${Math.abs(togo).toFixed(1)} lb to ${togo < 0 ? 'lose' : 'gain'}.`;
  const recent = all.filter((w) => w.date >= daysAgo(28));
  if (recent.length < NEED.weighIns || daysBetween(recent[0].date, recent.at(-1).date) < NEED.span) {
    return `${left} A date appears after ${NEED.weighIns} weigh-ins spread over ${NEED.span} days in the last 4 weeks.`;
  }
  const perDay = slopeOf(recent);
  if (perDay * togo <= 0 || Math.abs(perDay * 7) < 0.1) return `${left} Your weight is not moving toward it at the moment.`;
  const days = Math.ceil(togo / perDay);
  if (days > 730) return `${left} At this pace it is more than two years away.`;
  const date = new Date(`${today()}T12:00`);
  date.setDate(date.getDate() + days);
  const when = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return `${left} At your pace over the last 4 weeks, around ${when}.`;
}

function goalWeight() {
  const goal = Store.settings().goalPounds;
  const input = el('input', { type: 'text', inputMode: 'decimal', id: 'goal-weight', autocomplete: 'off', value: goal ?? '' });
  const error = el('p', { className: 'status' });
  const form = el('form', { className: 'code-form', noValidate: true },
    el('label', { htmlFor: 'goal-weight', textContent: 'Goal weight (lb), optional' }),
    el('div', { className: 'pair' }, input, el('button', { type: 'submit', textContent: 'Set' })), error);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const pounds = input.value.trim() === '' ? null : typedNumber(input); // blank removes it
    if (pounds !== null && !(pounds >= 60 && pounds <= 800)) { error.textContent = 'Enter a weight in pounds.'; return; }
    if (save(() => Store.setSetting('goalPounds', pounds))) renderWeek();
  });
  return goal ? [form, text(goalOutlook(goal))] : [form];
}

/* ---------- the Progress page: weight and goal check ---------- */

function chart(points) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 340 190');
  svg.setAttribute('class', 'chart');
  svg.setAttribute('role', 'img');
  const node = (tag, attrs, content) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (content) n.textContent = content;
    svg.append(n);
    return n;
  };

  const values = points.flatMap((p) => [p.pounds, p.trend]);
  const low = Math.floor(Math.min(...values) - 1);
  let high = Math.ceil(Math.max(...values) + 1);
  if ((high - low) % 2) high += 1; // so the middle line is a whole number
  const span = Math.max(1, daysBetween(points[0].date, points.at(-1).date));
  const x = (p) => (points.length === 1 ? 185 : 40 + (daysBetween(points[0].date, p.date) / span) * 290);
  const y = (v) => 160 - ((v - low) / (high - low)) * 140;

  for (const v of [low, (low + high) / 2, high]) {
    node('line', { x1: 40, x2: 330, y1: y(v), y2: y(v), class: 'grid' });
    node('text', { x: 34, y: y(v) + 4, 'text-anchor': 'end' }, String(Math.round(v)));
  }
  node('text', { x: 40, y: 182 }, shortDate(points[0].date));
  node('text', { x: 330, y: 182, 'text-anchor': 'end' }, shortDate(points.at(-1).date));

  for (const p of points) {
    node('circle', { cx: x(p), cy: y(p.pounds), r: 4, class: 'dot' });
  }
  node('polyline', { points: points.map((p) => `${x(p)},${y(p.trend)}`).join(' '), class: 'trend' });
  svg.setAttribute('aria-label', `Weight from ${shortDate(points[0].date)} to ${shortDate(points.at(-1).date)}. Trend now ${points.at(-1).trend.toFixed(1)} pounds.`);

  // Tap anywhere to read the nearest weigh-in.
  const readout = text('Tap the chart to read a day.', 'fine');
  svg.addEventListener('pointerdown', (event) => {
    const box = svg.getBoundingClientRect();
    const at = ((event.clientX - box.left) / box.width) * 340;
    const p = points.reduce((best, q) => (Math.abs(x(q) - at) < Math.abs(x(best) - at) ? q : best));
    readout.textContent = `${shortDate(p.date)}: ${p.pounds} lb, trend ${p.trend.toFixed(1)}`;
  });
  return [svg, readout];
}

function renderWeek() {
  const all = trendOf(Store.weights());
  const recent = all.filter((w) => w.date >= daysAgo(90));

  const input = el('input', { type: 'text', inputMode: 'decimal', id: 'weigh', autocomplete: 'off' });
  const error = el('p', { className: 'status' });
  const form = el('form', { className: 'code-form', noValidate: true },
    el('label', { htmlFor: 'weigh', textContent: 'Today’s weight (lb)' }),
    el('div', { className: 'pair' }, input, el('button', { type: 'submit', textContent: 'Save' })), error);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const pounds = typedNumber(input);
    if (!(pounds >= 60 && pounds <= 800)) { error.textContent = 'Enter your weight in pounds.'; return; }
    if (save(() => Store.saveWeight({ date: today(), pounds }))) { renderWeek(); render(); }
  });

  const content = [...weekSummary(), el('h2', { textContent: 'Weight' }), form];
  if (recent.length) {
    content.push(text(`Trend: ${all.at(-1).trend.toFixed(1)} lb`, 'status'), ...chart(recent),
      text('Dots are weigh-ins. The line is the trend.', 'fine'));
  } else {
    content.push(text('No weigh-ins yet. Weigh at the same time of day, a few times a week.'));
  }

  content.push(...goalWeight());

  const data = reviewData();
  const needs = stillNeeded(data);
  content.push(el('h2', { textContent: 'Goal check' }));
  if (needs.length) content.push(text(`To suggest a change to your goal, I need ${needs.join(', ')}.`));
  else content.push(text('There is enough data to check your goal.'), button('Check my goal', reviewView, 'wide solid'));

  if (all.length) {
    content.push(el('details', {}, el('summary', { textContent: 'All weigh-ins' }),
      ...[...all].reverse().map((w) => {
        const remove = el('button', { type: 'button', className: 'remove', textContent: '×' });
        remove.setAttribute('aria-label', `Remove weigh-in from ${shortDate(w.date)}`);
        remove.addEventListener('click', () => {
          if (confirm(`Remove the ${shortDate(w.date)} weigh-in?`) && save(() => Store.removeWeight(w.date))) { renderWeek(); render(); }
        });
        return lineFor(shortDate(w.date), `trend ${w.trend.toFixed(1)}`, `${w.pounds} lb`, remove);
      })));
  }
  $('#view-week').replaceChildren(...content);
}

/* ---------- what fits what is left ---------- */

function whatFits() {
  const entries = Store.entriesOn(viewing);
  const goal = TARGET;
  const budget = goal.kcal + runCredit(Store.runsOn(viewing));
  const left = { kcal: budget - sumOf(entries, 'kcal').total };
  for (const key of ['protein', 'carbs', 'fat']) left[key] = goal[key] - sumOf(entries, key).total;

  // Higher is better: fills protein and calories, without overshooting carbs or fat.
  const score = (v) => {
    const protein = v.protein && left.protein > 0 ? Math.min(v.protein, left.protein) / goal.protein : 0;
    const over = ['carbs', 'fat'].reduce((n, k) => n + Math.max(0, (v[k] ?? 0) - Math.max(0, left[k])) / goal[k], 0);
    return protein * 3 + v.kcal / goal.kcal - over * 2;
  };

  const options = [];
  for (const food of Store.products()) {
    const set = food.perServing;
    if (!set || set.kcal === null) continue;
    const times = [1, 0.5].find((n) => set.kcal * n <= left.kcal);
    if (!times) continue;
    const values = Lookup.scale(set, times);
    options.push({
      name: food.name, values, atLeast: food.atLeast,
      amount: `${times === 1 ? '1 serving' : 'half a serving'} (${food.servingLabel})`,
      open: () => productView(food, true, times),
    });
  }
  for (const meal of Store.meals()) {
    const total = combine(meal.items);
    if (total.values.kcal === null || total.atLeast.includes('kcal') || total.values.kcal > left.kcal) continue;
    options.push({ name: meal.name, values: total.values, atLeast: total.atLeast, amount: 'saved meal', open: () => mealView(meal) });
  }
  options.sort((a, b) => score(b.values) - score(a.values));

  const status = `Left today: ${fmt(Math.max(0, left.kcal))} cal · protein ${fmt(Math.max(0, left.protein))}g · carbs ${fmt(Math.max(0, left.carbs))}g · fat ${fmt(Math.max(0, left.fat))}g`;
  const content = [text(status, 'status')];
  if (left.kcal <= 0) content.push(text('Today’s calories are used up.'));
  else if (!options.length) content.push(text('Nothing you have saved fits. Foods need calories and a serving size to be suggested.'));
  else {
    content.push(...options.slice(0, 6).map((o) => {
      const over = ['carbs', 'fat'].filter((k) => (o.values[k] ?? 0) > Math.max(0, left[k]));
      const v = { ...o.values, atLeast: o.atLeast };
      return rowButton(o.name,
        `${o.amount} · ${shown(v, 'kcal')} cal · P ${shown(v, 'protein')}  C ${shown(v, 'carbs')}  F ${shown(v, 'fat')}${over.length ? ` · goes over ${over.join(' and ')}` : ''}`,
        o.open);
    }));
  }
  openSheet('What fits', ...content);
}
