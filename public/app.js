const $ = (s) => document.querySelector(s);
const SLOTS = ['breakfast', 'lunch', 'dinner'];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = (d) => plus(d, -((d.getDay() + 6) % 7));
const fmt = (d, o) => d.toLocaleDateString('en-GB', o);

let week = monday(new Date());
let items = [];
let changes = 0;             // counts local changes, so an old answer does not replace newer data
const pending = new Map();   // "date slot" -> text that is not saved yet
const timers = new Map();
const saving = new Map();    // "date slot" -> the save that runs now; saves of one meal go in order

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, { method, keepalive: method !== 'GET', headers: body && { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  } catch { throw new Error('No connection to the Pi. The change is not saved.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'The change is not saved.');
  return data;
}

// ---------- Message ----------
let toastTimer;
function toast(text, undo) {
  const box = $('#toast'), button = box.querySelector('button');
  box.querySelector('span').textContent = text;
  button.hidden = !undo;
  button.onclick = () => { box.hidden = true; undo(); };
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 7000);
}

// ---------- Meals ----------
function drawWeek() {
  const today = iso(new Date()), end = plus(week, 6);
  $('#week').textContent = `${fmt(week, { day: 'numeric', month: 'short' })} to ${fmt(end, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  $('#now').hidden = iso(week) === iso(monday(new Date()));
  $('#days').replaceChildren(...Array.from({ length: 7 }, (_, i) => {
    const d = plus(week, i), date = iso(d), row = document.createElement('div');
    row.className = 'day' + (date === today ? ' today' : '');
    const head = document.createElement('h3'), small = document.createElement('small');
    small.textContent = fmt(d, { day: 'numeric', month: 'short' });
    head.append(fmt(d, { weekday: 'long' }).slice(0, 3), small);
    row.append(head, ...SLOTS.map((slot) => {
      const label = document.createElement('label'), name = document.createElement('span'), field = document.createElement('textarea');
      label.className = 'meal';
      name.textContent = slot[0].toUpperCase() + slot.slice(1);
      field.rows = 1; field.maxLength = 500;
      field.dataset.key = `${date} ${slot}`;
      field.setAttribute('aria-label', `${name.textContent}, ${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}`);
      field.value = pending.get(field.dataset.key) ?? '';
      label.append(name, field);
      return label;
    }));
    return row;
  }));
}

const fieldOf = (key) => document.querySelector(`textarea[data-key="${key}"]`);

function saveMeal(key) {
  clearTimeout(timers.get(key)); timers.delete(key);
  const run = async () => {
    if (!pending.has(key)) return;
    const text = pending.get(key), [date, slot] = key.split(' ');
    try {
      await api('PUT', '/api/meal', { date, slot, text });
      if (pending.get(key) === text) pending.delete(key);
      fieldOf(key)?.classList.remove('failed');
    } catch (e) {
      fieldOf(key)?.classList.add('failed');
      toast(e.message);
    }
    changes++;
  };
  const job = (saving.get(key) || Promise.resolve()).then(run);
  saving.set(key, job);
  return job;
}
const saveAll = () => Promise.all([...pending.keys()].map(saveMeal));

$('#days').addEventListener('input', (e) => {
  const { key } = e.target.dataset;
  pending.set(key, e.target.value);
  changes++;
  clearTimeout(timers.get(key));
  timers.set(key, setTimeout(saveMeal, 700, key));
});
$('#days').addEventListener('focusout', (e) => { if (pending.has(e.target.dataset.key)) saveMeal(e.target.dataset.key); });

// On a phone, start at today. In another week, start at Monday.
function showDay() {
  if (!matchMedia('(max-width: 640px)').matches) return;
  if ($('.today')) $('.today').scrollIntoView(); else scrollTo(0, 0);
}

function go(start) {
  saveAll();
  week = start;
  drawWeek();
  showDay();
  load();
}
$('#prev').onclick = () => go(plus(week, -7));
$('#next').onclick = () => go(plus(week, 7));
$('#now').onclick = () => go(monday(new Date()));

// ---------- Ingredients ----------
function drawItems() {
  const ordered = items.filter((i) => i.ordered), open = items.filter((i) => !i.ordered);
  const active = document.activeElement?.closest?.('#items li')?.dataset.id, tag = document.activeElement?.tagName;
  $('#items').replaceChildren(...[...open, ...ordered].map((item) => {
    const li = document.createElement('li'), label = document.createElement('label'), box = document.createElement('input');
    const what = document.createElement('span'), much = document.createElement('span'), del = document.createElement('button');
    li.dataset.id = item.id;
    box.type = 'checkbox'; box.checked = item.ordered;
    box.onchange = () => change(() => api('PATCH', '/api/items', { id: item.id, ordered: box.checked }));
    what.className = 'what'; what.textContent = item.name;
    much.className = 'much'; much.textContent = item.qty;
    label.classList.toggle('ordered', item.ordered);
    label.append(box, what, much);
    del.type = 'button'; del.textContent = '×'; del.setAttribute('aria-label', `Remove ${item.name}`);
    del.onclick = () => remove([item], `${item.name} removed.`);
    li.append(label, del);
    return li;
  }));
  if (active) document.querySelector(`#items li[data-id="${active}"] ${tag === 'BUTTON' ? 'button' : 'input'}`)?.focus();
  $('#count').textContent = open.length || '';
  $('#empty').hidden = items.length > 0;
  $('#clear').hidden = !ordered.length;
  $('#clear').textContent = `Remove ordered (${ordered.length})`;
}

async function change(work) {
  changes++;
  let ok = true;
  try { await work(); } catch (e) { ok = false; toast(e.message); }
  changes++;
  if (!(await load())) drawItems(); // put the list back as it was
  return ok;
}

async function remove(list, text) {
  if (!(await change(() => api('DELETE', '/api/items', { ids: list.map((i) => i.id) })))) return;
  toast(text, () => change(async () => { for (const i of list) await api('POST', '/api/items', i); }));
}
$('#clear').onclick = () => {
  const list = items.filter((i) => i.ordered);
  remove(list, `${list.length} ordered ${list.length === 1 ? 'item' : 'items'} removed.`);
};

$('#add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target, button = form.querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  const item = { name: form.elements.name.value, qty: form.elements.qty.value };
  if (await change(() => api('POST', '/api/items', item))) { form.reset(); form.elements.name.focus(); }
  button.disabled = false;
});

// ---------- Load and sync ----------
async function load() {
  const start = iso(week), before = changes;
  let state;
  try { state = await api('GET', `/api/state?week=${start}`); } catch { return false; }
  if (start !== iso(week) || before !== changes) return false;
  for (const field of document.querySelectorAll('#days textarea')) {
    const [date, slot] = field.dataset.key.split(' ');
    if (field === document.activeElement || pending.has(field.dataset.key)) continue;
    const text = state.meals[date]?.[slot] || '';
    if (field.value !== text) field.value = text;
  }
  if (JSON.stringify(items) !== JSON.stringify(state.items)) { items = state.items; drawItems(); }
  return true;
}

for (const tab of document.querySelectorAll('[data-tab]')) tab.onclick = () => {
  document.body.dataset.view = tab.dataset.tab;
  for (const t of document.querySelectorAll('[data-tab]')) t.setAttribute('aria-pressed', t === tab);
  scrollTo(0, 0);
};

// Another person can change the plan, so the open page reads it again every 10 seconds. It also tries failed saves again.
let shownDay = iso(new Date());
function sync() {
  if (document.hidden) return;
  if (shownDay !== iso(new Date()) && !document.activeElement?.matches('textarea')) {
    const wasNow = iso(week) === iso(monday(new Date(shownDay + 'T00:00')));
    shownDay = iso(new Date());
    if (wasNow) week = monday(new Date());
    drawWeek();
  }
  for (const key of pending.keys()) if (!timers.has(key)) saveMeal(key);
  load();
}
setInterval(sync, 10_000);
document.addEventListener('visibilitychange', () => (document.hidden ? saveAll() : sync()));
addEventListener('pagehide', saveAll);

drawWeek();
drawItems();
load().then((ok) => { if (!ok) toast('No connection to the Pi. The plan did not load.'); });
history.scrollRestoration = 'manual';
showDay();
