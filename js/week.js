// The weekly summary at the top of the Week page. Weeks run Sunday to Saturday.
'use strict';

let weeksBack = 0;

function weekDates(back) {
  const start = new Date(`${today()}T12:00`);
  start.setDate(start.getDate() - start.getDay() - back * 7);
  return Array.from({ length: 7 }, (_, i) => {
    const date = new Date(start);
    date.setDate(start.getDate() + i);
    return dayKey(date);
  });
}

const average = (list) => list.reduce((a, b) => a + b, 0) / list.length;

// The average of one nutrient over some days, or null if nothing is known.
function dayAverage(days, key) {
  if (!days.some((d) => d.entries.some((e) => e[key] !== null))) return null;
  const sums = days.map((d) => sumOf(d.entries, key));
  return { total: average(sums.map((s) => s.total)), partial: sums.some((s) => s.partial) };
}

const amountText = (value, unit = '') => (value ? `${fmt(value.total)}${value.partial ? '+' : ''}${unit}` : '—');

// One compartment of the tray, filled by average against goal.
function weekBox(className, title, value, goal, unit) {
  const calories = className === 'calories';
  const rest = value ? Math.round(goal) - Math.round(value.total) : null;
  // A partly known average can be proven over, but only "at most" under.
  const note = rest === null ? 'not known'
    : rest < 0 ? `${fmt(-rest)}${unit} over` : `${value.partial ? '≤' : ''}${fmt(rest)}${unit} under`;
  const box = el('div', { className: `box ${className}${rest < 0 ? ' over' : ''}` },
    el('div', { className: 'fill' }),
    el('div', { className: 'content' },
      el('h2', { textContent: title }),
      el('p', { className: calories ? 'hero' : 'big', textContent: amountText(value, unit) }),
      el('p', { className: 'sub', textContent: `goal ${fmt(goal)}${unit}` }),
      el('p', { className: 'rest', textContent: note })));
  box.style.setProperty('--level', `${value ? Math.min(value.total / goal, 1) * 100 : 0}%`);
  return box;
}

function weekWeight(dates) {
  const all = trendOf(Store.weights());
  const inWeek = all.filter((w) => w.date >= dates[0] && w.date <= dates[6]);
  if (!inWeek.length) return 'No weigh-ins';
  const now = inWeek.at(-1).trend;
  const before = all.filter((w) => w.date < dates[0]).at(-1);
  if (!before) return `${now.toFixed(1)} lb`;
  const change = now - before.trend;
  const way = Math.abs(change) < 0.05 ? 'no change' : `${change < 0 ? 'down' : 'up'} ${Math.abs(change).toFixed(1)}`;
  return `${now.toFixed(1)} lb, ${way}`;
}

function weekSummary() {
  const dates = weekDates(weeksBack);
  const now = today();
  const days = dates.filter((d) => d <= now).map((date) => {
    const entries = Store.entriesOn(date);
    const runs = Store.runsOn(date);
    return { date, entries, runs, kcal: sumOf(entries, 'kcal'), budget: TARGET.kcal + runCredit(runs) };
  });
  const logged = days.filter((d) => d.entries.length);
  // Today is still being eaten, so it stays out of the averages unless it is all there is.
  const finished = logged.filter((d) => d.date < now);
  const counted = finished.length ? finished : logged;
  const todayOnly = !finished.length && logged.length > 0;

  const move = (step) => { weeksBack += step; renderWeek(); };
  const arrow = (symbol, label, step, disabled) => {
    const node = button(symbol, () => move(step), 'arrow');
    node.setAttribute('aria-label', label);
    node.disabled = disabled;
    return node;
  };
  const older = hasRecordsBefore(dates[0]);
  const title = weeksBack === 0 ? 'This week' : weeksBack === 1 ? 'Last week' : `Week of ${shortDate(dates[0])}`;
  const content = [
    el('div', { className: 'daynav' },
      arrow('‹', 'Earlier week', 1, !older),
      el('h1', { textContent: title }),
      arrow('›', 'Later week', -1, weeksBack === 0)),
    el('p', { className: 'fine center', textContent: `${shortDate(dates[0])} to ${shortDate(dates[6])}` }),
  ];

  if (!counted.length) {
    content.push(text('No food logged this week.', 'empty'));
  } else {
    const calories = dayAverage(counted, 'kcal');
    content.push(
      el('div', { className: 'tray' },
        weekBox('calories', todayOnly ? 'Calories so far today' : 'Average calories a day',
          calories, average(counted.map((d) => d.budget)), ''),
        ...[['protein', 'Protein'], ['carbs', 'Carbs'], ['fat', 'Fat']].map(([key, label]) =>
          weekBox(key, label, dayAverage(counted, key), TARGET[key], 'g'))),
      text(todayOnly ? 'Averages start once a day is finished.'
        : `Averages cover ${counted.length} logged ${counted.length === 1 ? 'day' : 'days'}. Days with nothing logged${weeksBack === 0 ? ', and today,' : ''} are left out.`, 'note'));

    const sure = counted.filter((d) => !d.kcal.partial || d.kcal.total > d.budget);
    const within = sure.filter((d) => d.kcal.total <= d.budget).length;
    const protein = counted.map((d) => ({ sum: sumOf(d.entries, 'protein') }));
    const sureProtein = protein.filter((d) => !d.sum.partial || d.sum.total >= TARGET.protein);
    const hit = sureProtein.filter((d) => d.sum.total >= TARGET.protein).length;
    const extra = (key, unit) => amountText(dayAverage(counted, key), unit);
    const runs = days.flatMap((d) => d.runs);
    const facts = [
      ['At or under calorie budget', sure.length ? `${within} of ${sure.length} days` : '—'],
      ['Protein goal reached', sureProtein.length ? `${hit} of ${sureProtein.length} days` : '—'],
      ['Fiber a day', extra('fiber', 'g')],
      ['Sugar a day', extra('sugar', 'g')],
      ['Sodium a day', extra('sodium', 'mg')],
      ['Runs', runs.length ? `${runs.length} ${runs.length === 1 ? 'run' : 'runs'}, ${Number(runs.reduce((n, r) => n + r.miles, 0).toFixed(2))} mi` : 'None'],
      ...(runs.length ? [['Run calories added to budget', fmt(days.reduce((n, d) => n + runCredit(d.runs), 0))]] : []),
      ['Weight trend', weekWeight(dates)],
    ];
    content.push(el('dl', { className: 'facts' }, ...facts.map(([label, value]) =>
      el('div', {}, el('dt', { textContent: label }), el('dd', { textContent: value })))));

    const short = counted.filter((d) => d.kcal.total < d.budget * 0.5).length;
    if (short && !todayOnly) {
      content.push(text(`${short} ${short === 1 ? 'day is' : 'days are'} under half the budget. If you did not log everything, the averages read low.`, 'fine'));
    }
    if (weeksBack > 0) content.push(text('Earlier weeks are compared with your current goal.', 'fine'));
  }

  if (logged.length) {
    content.push(el('h2', { textContent: 'Day by day' }), ...logged.map((day) => {
      const name = new Date(`${day.date}T12:00`).toLocaleDateString('en-US', { weekday: 'long' });
      const detail = day.date === now ? 'Today, still going' : ['protein', 'carbs', 'fat']
        .map((key) => `${key[0].toUpperCase()} ${amountText(sumOf(day.entries, key))}`).join('  ');
      return rowButton(`${name}: ${amountText(day.kcal)} cal`, detail, () => {
        viewing = day.date;
        followingToday = viewing === today();
        showView('today');
        render();
        window.scrollTo(0, 0);
      });
    }));
  }
  return content;
}

// Whether there is food, a run or a weigh-in from before this date.
function hasRecordsBefore(date) {
  return Store.weights().some((w) => w.date < date)
    || Store.allRuns().some((r) => r.date < date)
    || Store.hasEntriesBefore(date);
}
