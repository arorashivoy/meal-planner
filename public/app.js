const $ = (s) => document.querySelector(s);
const SLOTS = ['breakfast', 'lunch', 'dinner'];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = (d) => plus(d, -((d.getDay() + 6) % 7));
const title = (slot) => slot[0].toUpperCase() + slot.slice(1);
const fmt = (d, o) => d.toLocaleDateString('en-GB', o);


let week = monday(new Date());
let meals = {};    // date -> { breakfast: [{ id, name }], ... }, for the week on the screen
let items = [];
let rev = '';      // the number of the data on the screen, from the server
let changes = 0;   // counts local changes, so an old answer does not replace newer data

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, { method, keepalive: method !== 'GET', headers: body && { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  } catch { throw new Error(location.protocol === 'https:' ? 'The change is not saved. Reload the page, because your sign-in can be too old.' : 'No connection to the Pi. The change is not saved.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'The change is not saved.');
  return data;
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// ---------- Message ----------
let toastTimer;
const sheet = $('#sheet');
function toast(text, undo) {
  const box = $('#toast'), button = box.querySelector('button');
  (sheet.open ? sheet : document.body).append(box); // the page behind an open sheet does not accept taps
  box.querySelector('span').textContent = text;
  button.hidden = !undo;
  button.onclick = () => { box.hidden = true; undo(); };
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 7000);
}

// ---------- Timetable ----------
const dishesOf = (date, slot) => meals[date]?.[slot] || [];

function drawWeek() {
  const today = iso(new Date()), days = Array.from({ length: 7 }, (_, i) => plus(week, i));
  const focus = document.activeElement?.closest?.('#chart') && document.activeElement.dataset;
  $('#week').textContent = `${fmt(week, { day: 'numeric', month: 'short' })} to ${fmt(days[6], { day: 'numeric', month: 'short' })}`;
  $('#now').hidden = iso(week) === iso(monday(new Date()));
  $('#chart thead').replaceChildren(el('tr', {}, el('td'), ...SLOTS.map((slot) => el('th', { scope: 'col', className: slot, textContent: title(slot) }))));
  $('#chart tbody').replaceChildren(...days.map((d) => {
    const date = iso(d), head = el('th', { scope: 'row' }, fmt(d, { weekday: 'short' }), el('b', { textContent: d.getDate() }));
    if (date === today) head.setAttribute('aria-current', 'date');
    return el('tr', { className: date === today ? 'today' : '' }, head, ...SLOTS.map((slot) => {
      const key = `${date} ${slot}`, where = `${title(slot)}, ${fmt(d, { weekday: 'long', day: 'numeric', month: 'long' })}`;
      const cell = el('td', {}, ...dishesOf(date, slot).map((dish) => {
        const button = el('button', { type: 'button', className: 'dish', textContent: dish.name });
        button.dataset.dish = dish.id;
        if (swap) button.setAttribute('aria-pressed', swap.dish?.id === dish.id);
        return button;
      }));
      const add = el('button', { type: 'button', className: 'add', textContent: swap?.dish ? 'Move here' : '+' });
      add.dataset.add = key;
      add.setAttribute('aria-label', swap?.dish ? `Move here: ${where}` : `Add a dish: ${where}`);
      add.hidden = Boolean(swap && !swap.dish);
      cell.dataset.cell = key;
      cell.append(add);
      return cell;
    }));
  }));
  if (focus?.dish) $(`[data-dish="${focus.dish}"]`)?.focus();
  if (focus?.add) $(`[data-add="${focus.add}"]`)?.focus();
}

$('#chart tbody').addEventListener('click', (e) => {
  const cell = e.target.closest('[data-cell]');
  if (!cell) return;
  const [date, slot] = cell.dataset.cell.split(' '), id = e.target.closest('[data-dish]')?.dataset.dish;
  if (swap) pickSwap(date, slot, id); else openSheet(date, slot);
});

// If today is below the edge of the screen, scroll to it. In another week, start at Monday.
function showDay() {
  const day = $('#chart tbody .today');
  if (day) day.scrollIntoView({ block: 'nearest' }); else scrollTo(0, 0);
}

function go(start) {
  week = start;
  meals = {};
  rev = '';
  drawWeek();
  showDay();
  load();
}
$('#prev').onclick = () => go(plus(week, -7));
$('#next').onclick = () => go(plus(week, 7));
$('#now').onclick = () => go(monday(new Date()));

// ---------- Swap ----------
let swap = null; // null, or { dish, date, slot, at }. `dish` is empty until the first dish is selected.

function setSwap(next) {
  swap = next;
  if (swap) $('#toast').hidden = true;
  document.body.classList.toggle('swapping', Boolean(swap));
  $('#swap').hidden = Boolean(swap);
  $('#swapbar').hidden = !swap;
  $('#swaptext').textContent = swap?.dish ? `Swap ${swap.dish.name}: tap another dish, or move it to a meal.` : 'Tap the dish that you want to swap.';
  drawWeek();
}
$('#swap').onclick = () => { setSwap({}); $('#cancel').focus(); };
$('#cancel').onclick = () => { setSwap(null); $('#swap').focus(); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && swap && !sheet.open) setSwap(null); });

const origin = (date, slot, id) => {
  const at = dishesOf(date, slot).findIndex((d) => d.id === id);
  return { dish: dishesOf(date, slot)[at], date, slot, at };
};

async function pickSwap(date, slot, id) {
  const from = swap;
  if (!from.dish) { if (id) setSwap(origin(date, slot, id)); return; }
  if (id === from.dish.id) { setSwap({}); return; }
  if (!id && date === from.date && slot === from.slot) return;
  setSwap(null);
  const other = id && origin(date, slot, id).dish;
  const body = other ? { id: from.dish.id, withId: other.id } : { id: from.dish.id, date, slot };
  const back = other ? body : { id: from.dish.id, date: from.date, slot: from.slot, at: from.at };
  if (!(await change(() => api('POST', '/api/swap', body)))) return;
  toast(other ? `${from.dish.name} and ${other.name} changed places.` : `${from.dish.name} moved to ${title(slot).toLowerCase()} on ${fmt(new Date(date + 'T00:00'), { weekday: 'long' })}.`,
    () => change(() => api('POST', '/api/swap', back)));
}

// ---------- The sheet of one meal ----------
let meal = null; // { date, slot } of the open sheet

function openSheet(date, slot) {
  meal = { date, slot };
  $('#sheet-title').textContent = title(slot);
  $('#sheet-day').textContent = fmt(new Date(date + 'T00:00'), { weekday: 'long', day: 'numeric', month: 'long' });
  $('#dishes').replaceChildren();
  drawSheet();
  sheet.showModal();
  // On a phone, focus on a field opens the keyboard. Do that only when there is no dish to look at.
  (dishesOf(date, slot).length ? $('#sheet-title') : $('#new').elements.name).focus();
}

// Keep the rows that exist, so a name that a person types now stays.
function drawSheet() {
  if (!meal) return;
  const list = dishesOf(meal.date, meal.slot), rows = new Map([...$('#dishes').children].map((li) => [li.dataset.id, li]));
  for (const [id, li] of rows) if (!list.some((d) => d.id === id)) li.remove();
  list.forEach((dish, i) => {
    let li = rows.get(dish.id);
    if (!li) {
      const field = el('input', { value: dish.name, maxLength: 100, enterKeyHint: 'done', autocomplete: 'off' });
      const move = el('button', { type: 'button', textContent: 'Swap' }), del = el('button', { type: 'button', className: 'x', textContent: '×' });
      li = el('li', {}, field, move, del);
      li.dataset.id = dish.id;
      li.dataset.saved = dish.name;
      field.onchange = () => rename(li);
      field.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) field.blur(); };
      move.onclick = () => { const from = origin(meal.date, meal.slot, li.dataset.id); sheet.close(); if (from.dish) setSwap(from); };
      del.onclick = () => removeDish(li);
    }
    const field = li.firstChild;
    if (field.value === li.dataset.saved && field !== document.activeElement) field.value = dish.name;
    if (field.value === dish.name || field !== document.activeElement) li.dataset.saved = dish.name;
    field.setAttribute('aria-label', `Name of dish ${i + 1}`);
    li.children[1].setAttribute('aria-label', `Swap ${dish.name}`);
    li.children[2].setAttribute('aria-label', `Remove ${dish.name}`);
    if ($('#dishes').children[i] !== li) $('#dishes').insertBefore(li, $('#dishes').children[i] || null);
  });
  $('#none').hidden = list.length > 0;
}

async function rename(li) {
  const field = li.firstChild, name = field.value.trim(), before = li.dataset.saved;
  if (!name) field.value = before;
  if (!name || name === before) return;
  li.dataset.saved = field.value; // do not send the same name two times
  if (!(await change(() => api('PATCH', '/api/dishes', { id: li.dataset.id, name })))) li.dataset.saved = before;
}

async function removeDish(li) {
  const { date, slot } = meal, { dish, at } = origin(date, slot, li.dataset.id);
  if (!dish) return;
  if (!(await change(() => api('DELETE', '/api/dishes', { id: dish.id })))) return;
  toast(`${dish.name} removed.`, () => change(() => api('POST', '/api/dishes', { date, slot, name: dish.name, at })));
}

let adding = false;
async function addDish() {
  const field = $('#new').elements.name, name = field.value.trim(), { date, slot } = meal;
  if (!name || adding) return;
  adding = true;
  field.value = '';
  if (!(await change(() => api('POST', '/api/dishes', { date, slot, name })))) field.value ||= name;
  adding = false;
}
$('#new').addEventListener('submit', (e) => { e.preventDefault(); addDish(); $('#new').elements.name.focus(); });
$('#done').onclick = () => sheet.close();
if (!('closedBy' in HTMLDialogElement.prototype)) sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
sheet.addEventListener('close', () => {
  // Save the text that is still in a field.
  for (const li of $('#dishes').children) rename(li);
  addDish();
  const key = `${meal.date} ${meal.slot}`;
  meal = null;
  document.body.append($('#toast'));
  if (!swap) $(`[data-add="${key}"]`)?.focus({ preventScroll: true });
});

// ---------- Shopping list ----------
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
  $('#clear').textContent = `Remove bought (${ordered.length})`;
}

async function change(work) {
  changes++;
  let ok = true;
  try { await work(); $('#toast').hidden = true; } catch (e) { ok = false; toast(e.message); }
  changes++;
  if (!(await load())) { drawItems(); drawWeek(); } // put the page back as it was
  return ok;
}

async function remove(list, text) {
  if (!(await change(() => api('DELETE', '/api/items', { ids: list.map((i) => i.id) })))) return;
  toast(text, () => change(async () => { for (const i of list) await api('POST', '/api/items', i); }));
}
$('#clear').onclick = () => {
  const list = items.filter((i) => i.ordered);
  remove(list, `${list.length} bought ${list.length === 1 ? 'item' : 'items'} removed.`);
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
  const start = iso(week), before = changes, since = rev;
  let state;
  try { state = await api('GET', `/api/state?week=${start}&since=${since}`); } catch { return false; }
  if (start !== iso(week) || before !== changes) return false;
  if (state.same) return since === rev; // nothing changed on the server
  rev = state.rev;
  if (JSON.stringify(meals) !== JSON.stringify(state.meals)) {
    const first = !Object.keys(meals).length; // the dishes make the rows taller, so find today again
    meals = state.meals;
    drawWeek();
    if (first) showDay();
  }
  drawSheet();
  if (JSON.stringify(items) !== JSON.stringify(state.items)) { items = state.items; drawItems(); }
  return true;
}

for (const tab of document.querySelectorAll('[data-tab]')) tab.onclick = () => {
  if (swap) setSwap(null);
  document.body.dataset.view = tab.dataset.tab;
  for (const t of document.querySelectorAll('[data-tab]')) t.setAttribute('aria-pressed', t === tab);
  scrollTo(0, 0);
};

// Another person can change the plan, so the open page reads it again every 30 seconds.
// It also reads it at once when a person comes back to the page. A hidden page does not ask.
let shownDay = iso(new Date());
function sync() {
  if (document.hidden) return;
  if (shownDay !== iso(new Date()) && !sheet.open) {
    const wasNow = iso(week) === iso(monday(new Date(shownDay + 'T00:00')));
    shownDay = iso(new Date());
    if (wasNow && iso(week) !== iso(monday(new Date()))) go(monday(new Date())); else drawWeek();
  }
  load();
}
setInterval(sync, 30_000);
document.addEventListener('visibilitychange', sync);

drawWeek();
drawItems();
showDay();
load().then((ok) => { if (!ok) toast('The timetable did not load. Reload the page.'); });
