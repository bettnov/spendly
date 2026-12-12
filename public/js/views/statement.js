import { api } from '../api.js';
import { clear, h, toast } from '../dom.js';
import { dateShort, eur } from '../format.js';
import { dataChanged, loadCategories, state } from '../state.js';
import { categorySelect, categoryValue, refillCategories, setCategoryValue } from '../components/categorySelect.js';

const MAX_BYTES = 20 * 1024 * 1024;
const TOO_LARGE = 'The file is too large (max 20 MB).';
const EXTRA_HELP = "It is in the app but not in the statement. Maybe it hasn't been booked yet, or the amount was entered differently.";
const UNKNOWN_SAVE = 'The connection dropped while saving, so it is not known what was saved. '
  + 'The changes were not sent again. What was saved is in Already reconciled.';

// ---- Logic without the DOM (tested in Node) -------------------------------------------------
// The server sends the comparison (5.8). The frontend adds only what the user decides:
// answers, ticks, a category and the "Own transfer" switch for each row.

// Adds the local state to every row of the response.
export function prepareRows(result) {
  return result.rows.map((r) => ({
    ...r,
    demoted: false, // "No" or "Not this one": the row is missing and the payment is not in the statement
    answer: null, // 'yes' for "Is it this payment?"
    ticked: false, // a missing row ticked for saving
    own: r.own_transfer, // the state of the "Own transfer" switch
    category: r.suggested_category_id ?? null,
    touched: false, // the category was picked by hand
    cleared: null, // what the category was before "Own transfer" cleared it
  }));
}

// A Revolut own transfer is logged on the side of the bank, so it is never offered as missing.
const isHidden = (r, source) => source === 'revolut' && r.own_transfer;

// Sorts the rows into the five groups of the screen (8.2).
export function groupRows(rows, extra, source) {
  const g = { missing: [], possible: [], auto: [], already: [], extra: [...extra] };
  for (const r of rows) {
    if (r.state === 'already') g.already.push(r);
    else if (r.state === 'match' && !r.demoted) g.auto.push(r);
    else if (r.state === 'possible' && !r.demoted) g.possible.push(r);
    else {
      if (r.demoted) g.extra.push(r.match); // the payment moves to "In the app, not in the statement"
      if (!(r.demoted && isHidden(r, source))) g.missing.push(r); // an own transfer just disappears
    }
  }
  g.extra.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.type < b.type ? -1 : a.type > b.type ? 1 : a.id - b.id));
  return g;
}

const payload = (r) => ({ amount_c: r.amount_c, date: r.date, merchant: r.merchant, own_transfer: r.own_transfer });

// The items for POST /api/statement/confirm (5.9): automatic matches, answers "Yes", ticked missing rows.
export function buildItems(g) {
  const items = [];
  for (const r of [...g.auto, ...g.possible.filter((p) => p.answer === 'yes')]) {
    items.push({ action: 'match', type: r.match.type, id: r.match.id, row: payload(r) });
  }
  for (const r of g.missing) {
    if (!r.ticked) continue;
    items.push({
      action: 'add',
      row: payload(r),
      category_id: r.amount_c < 0 ? r.category : null,
      own_transfer: r.own,
    });
  }
  return items;
}

// The category picked by hand.
export function pickCategory(r, id) {
  r.category = id;
  r.touched = true;
  r.cleared = null;
}

// The "Own transfer" switch works as in the forms (2.6): turning it on clears the category, a
// category picked afterwards stays; turning it off brings back what it cleared.
export function setOwn(r, on) {
  if (r.own === on) return;
  r.own = on;
  if (r.amount_c >= 0) return; // income has no category
  if (on) {
    r.cleared = { category: r.category, touched: r.touched };
    r.category = null;
    r.touched = false;
  } else {
    if (r.cleared && r.category === null && !r.touched) {
      r.category = r.cleared.category;
      r.touched = r.cleared.touched;
    }
    r.cleared = null;
  }
}

// ---- Screen ---------------------------------------------------------------------------------

const signed = (cents) => (cents < 0 ? eur(cents) : `+${eur(cents)}`);

function shouldRetry(err) {
  return err.code === 'NETWORK' || err.status >= 500;
}

// C13. One random id for each comparison shown; crypto.randomUUID needs HTTPS, so getRandomValues.
export function newSaveId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

// The running save belongs to the whole app, not to one rendering of the screen: a screen that is
// opened again while a save is running shows "Saving…" and can pick a file only after it ends (8.2).
// Only the screen opened last listens, so closed ones (and their files) do not stay in memory.
const saveState = { active: false, listener: () => {} };

function setSaving(active) {
  saveState.active = active;
  saveState.listener();
}

// Statement check (SPEC 5.1-5.6).
export function renderStatement(root) {
  const page = h('div', { class: 'statement' });
  clear(root).append(page);

  let seq = 0; // only the newest comparison may draw
  let file = null; // { name, bytes }: kept, so the statement can be compared again after saving
  let model = null; // { result, rows, g }
  let loadingCategories = false;
  let categoriesNote = null;
  const selects = new Set();
  const ticks = new Map(); // row -> checkbox
  const opened = { missing: true, possible: false, auto: false, extra: false, already: false };

  // The native input is hidden but stays focusable; the label is its button "Choose file", so the
  // text is in English whatever the language of the device (8.2).
  const input = h('input', {
    id: 'stm-file',
    class: 'stm-input',
    type: 'file',
    accept: '.pdf,.csv,application/pdf,text/csv',
    'aria-labelledby': 'stm-title',
    'aria-describedby': 'stm-chosen',
    onchange: onPick,
  });
  const chosen = h('span', { class: 'muted stm-chosen', id: 'stm-chosen' }, 'No file chosen');
  const output = h('div', { class: 'stm-output' });
  page.append(
    h('div', { class: 'card stm-file' },
      h('span', { class: 'stm-title', id: 'stm-title' }, 'Statement (PDF or CSV)'),
      h('div', { class: 'stm-pick' }, input,
        h('label', { class: 'btn secondary stm-choose', for: 'stm-file' }, 'Choose file'), chosen)),
    output);

  // While a save runs, everything that could change what is saved is disabled; the groups can
  // still be opened and closed (8.2). When it ends everything is enabled again.
  function applyFrozen() {
    const on = saveState.active;
    input.disabled = on;
    for (const el of output.querySelectorAll('button, input, select')) el.disabled = on;
    if (model?.saveBtn) model.saveBtn.textContent = on ? 'Saving…' : 'Save changes';
  }

  function onSavingChange() {
    if (!page.isConnected) return;
    applyFrozen();
    if (!model && !file) {
      output.replaceChildren(...(saveState.active ? [h('p', { class: 'muted empty', role: 'status' }, 'Saving…')] : []));
    }
  }
  saveState.listener = onSavingChange;
  if (saveState.active) onSavingChange();

  // The categories may be missing (first load still running or failed): load them into the open lists.
  async function ensureCategories() {
    if (state.categories.length > 0 || loadingCategories) return;
    loadingCategories = true;
    try {
      await loadCategories();
      if (page.isConnected) {
        for (const s of selects) refillCategories(s);
        categoriesNote?.remove();
        categoriesNote = null;
      }
    } catch {
      // the lists try again when they are opened
    } finally {
      loadingCategories = false;
    }
  }

  function showLoading(name) {
    output.replaceChildren(h('p', { class: 'muted empty', role: 'status' }, `Comparing ${name}…`));
  }

  function showError(text, canRetry, options = {}) {
    output.replaceChildren(
      ...[options.notice, options.failNote].filter(Boolean).map((n) => h('p', { class: 'stm-notice' }, n)),
      h('p', { class: 'error stm-error', role: 'alert' }, text),
      ...(canRetry && file ? [h('button', {
        class: 'btn secondary', type: 'button', onclick: () => compare(++seq, options),
      }, 'Try again')] : []));
  }

  async function onPick() {
    const picked = input.files[0];
    input.value = ''; // so choosing the same file again fires the event again
    if (!picked) return;
    if (saveState.active) return;
    const mine = ++seq;
    file = null;
    model = null;
    chosen.textContent = picked.name;
    if (picked.size > MAX_BYTES) {
      showError(TOO_LARGE, false);
      return;
    }
    showLoading(picked.name);
    let bytes;
    try {
      bytes = await picked.arrayBuffer();
    } catch {
      if (!page.isConnected || mine !== seq) return;
      showError("Can't read the file.", false);
      return;
    }
    if (!page.isConnected || mine !== seq) return;
    file = { name: picked.name, bytes };
    compare(mine);
  }

  // Uploads the kept file and draws the result. Nothing is written to the database (5.1).
  async function compare(mine, { notice = null, failNote = null } = {}) {
    model = null;
    showLoading(file.name);
    ensureCategories();
    let result;
    try {
      result = await api.upload(`/api/statement/upload?name=${encodeURIComponent(file.name)}`, file.bytes);
    } catch (err) {
      if (!page.isConnected || mine !== seq) return; // left the screen or chose another file
      if (err.code === 'NOT_LOGGED_IN') return; // the login screen is shown
      showError(err.message, shouldRetry(err), { notice, failNote });
      return;
    }
    if (!page.isConnected || mine !== seq) return;
    if (!result || !Array.isArray(result.rows)) {
      showError('Something went wrong on the server.', true, { notice, failNote });
      return;
    }
    model = { result, rows: prepareRows(result), g: null, saveId: newSaveId() };
    draw(notice);
  }

  function draw(notice = null) {
    const { result } = model;
    const g = groupRows(model.rows, result.extra, result.source);
    model.g = g;
    selects.clear();
    ticks.clear();
    categoriesNote = state.categories.length === 0
      ? h('p', { class: 'muted stm-notice' }, "The categories could not be loaded yet. Tap a category list to try again.")
      : null;

    const saveInfo = h('span', { class: 'muted stm-save-info' });
    const saveBtn = h('button', { class: 'btn', type: 'button', onclick: save }, 'Save changes');
    const updateInfo = () => {
      const n = buildItems(g).length;
      saveInfo.textContent = n === 0 ? 'Nothing selected yet' : `${n} to save`;
    };
    model.updateInfo = updateInfo;
    model.saveBtn = saveBtn;
    updateInfo();

    output.replaceChildren(
      ...(notice ? [h('p', { class: 'stm-notice', role: 'status' }, notice)] : []),
      summaryCard(result, g),
      ...(categoriesNote ? [categoriesNote] : []),
      group('missing', 'Missing in the app', g.missing, () => g.missing.length
        ? [missingTools(g, updateInfo), h('ul', { class: 'plain-list' }, g.missing.map((r) => missingRow(r, updateInfo)))]
        : [h('p', { class: 'muted' }, 'Nothing here.')]),
      group('possible', 'Is it this payment?', g.possible, () => g.possible.length
        ? [h('p', { class: 'muted stm-help' }, 'A question without an answer is not saved.'),
          h('ul', { class: 'plain-list' }, g.possible.map((r) => possibleRow(r, updateInfo)))]
        : [h('p', { class: 'muted' }, 'Nothing here.')]),
      group('auto', 'Matched automatically', g.auto, () => g.auto.length
        ? [h('ul', { class: 'plain-list' }, g.auto.map(autoRow))]
        : [h('p', { class: 'muted' }, 'Nothing here.')]),
      group('extra', 'In the app, not in the statement', g.extra, () => g.extra.length
        ? [h('p', { class: 'muted stm-help' }, EXTRA_HELP),
          h('ul', { class: 'plain-list' }, g.extra.map(extraRow))]
        : [h('p', { class: 'muted' }, 'Nothing here.')]),
      group('already', 'Already reconciled', g.already, () => g.already.length
        ? [h('ul', { class: 'plain-list' }, g.already.map(alreadyRow))]
        : [h('p', { class: 'muted' }, 'Nothing here.')]),
      h('div', { class: 'stm-save' }, saveInfo, saveBtn));
    applyFrozen();
  }

  // "No" and "Not this one": the row is missing and the payment is not in the statement.
  function demote(r) {
    if (saveState.active) return;
    r.demoted = true;
    r.answer = null;
    draw();
  }

  function summaryCard(result, g) {
    const zero = result.difference_c === 0;
    const period = `${dateShort(result.from)} – ${dateShort(result.to)}`;
    const cell = (label, content) => h('div', { class: 'summary-cell' }, h('span', { class: 'muted' }, label), content);
    return h('section', { class: 'card stm-card' },
      h('p', { class: 'muted stm-file-name' }, `${file.name} · ${period}`),
      h('div', { class: 'stm-diff' },
        cell('Spending in the statement', h('strong', {}, eur(result.statementTotal_c))),
        cell('Payments in the app', h('strong', {}, eur(result.appTotal_c))),
        cell('Difference', h('strong', { class: zero ? 'positive' : '' }, zero ? '€0.00 ✓' : eur(result.difference_c)))),
      h('p', { class: 'muted stm-counts' },
        `Matched: ${g.auto.length} · To confirm: ${g.possible.length} · Missing in the app: ${g.missing.length} · Already reconciled: ${g.already.length}`));
  }

  function group(key, title, items, content) {
    return h('details', {
      class: 'card stm-group',
      open: opened[key],
      ontoggle: (e) => { opened[key] = e.currentTarget.open; },
    },
    h('summary', {}, h('span', {}, title), h('span', { class: 'muted' }, ` (${items.length})`)),
    content());
  }

  function line(date, merchant, amountText, extra = []) {
    return h('div', { class: 'stm-line' },
      h('span', { class: 'muted stm-date' }, dateShort(date)),
      h('span', { class: `stm-merchant${merchant ? '' : ' muted'}` }, merchant || 'No merchant'),
      h('strong', { class: 'stm-amount' }, amountText),
      ...extra);
  }

  const rowLine = (r) => line(r.date, r.merchant, signed(r.amount_c),
    r.own_transfer ? [h('span', { class: 'tag' }, '↔️ own transfer')] : []);

  const entryLine = (c) => line(c.date, c.merchant, c.type === 'income' ? signed(c.amount_c) : eur(c.amount_c), [
    c.own_transfer && h('span', { class: 'tag' }, '↔️ own transfer'),
    c.reconciled && h('span', { class: 'check', title: 'Reconciled' }, '✓'),
  ]);

  const pairLines = (r) => [
    h('div', { class: 'stm-side' }, h('span', { class: 'stm-label muted' }, 'Statement'), rowLine(r)),
    h('div', { class: 'stm-side' }, h('span', { class: 'stm-label muted' }, 'In the app'), entryLine(r.match),
      r.match.note && h('div', { class: 'muted stm-note' }, r.match.note)),
  ];

  function missingTools(g, updateInfo) {
    const setAll = (value) => {
      for (const r of g.missing) {
        r.ticked = value;
        const box = ticks.get(r);
        if (box) box.checked = value;
      }
      updateInfo();
    };
    return h('div', { class: 'stm-tools' },
      h('button', { class: 'btn secondary small', type: 'button', onclick: () => setAll(true) }, 'Select all'),
      h('button', { class: 'btn secondary small', type: 'button', onclick: () => setAll(false) }, 'Clear selection'));
  }

  function missingRow(r, updateInfo) {
    const tick = h('input', {
      type: 'checkbox',
      checked: r.ticked,
      'aria-label': `Add ${r.merchant || 'this row'} to the app`,
      onchange: () => { r.ticked = tick.checked; updateInfo(); },
    });
    ticks.set(r, tick);

    let select = null;
    if (r.amount_c < 0) {
      select = categorySelect({
        value: r.category,
        onchange: () => pickCategory(r, categoryValue(select)),
      });
      select.addEventListener('pointerdown', ensureCategories);
      select.addEventListener('focus', ensureCategories);
      selects.add(select);
    }
    const own = h('input', { type: 'checkbox', checked: r.own, onchange: () => onOwn(r, own, select) });
    return h('li', { class: 'stm-row' },
      h('div', { class: 'stm-top' }, tick, h('div', { class: 'stm-main' }, rowLine({ ...r, own_transfer: false }))),
      h('div', { class: 'stm-controls' },
        select || h('span', { class: 'muted' }, 'Income'),
        h('label', { class: 'stm-switch' }, own, 'Own transfer')));
  }

  function onOwn(r, box, select) {
    setOwn(r, box.checked);
    if (select) setCategoryValue(select, r.category);
    if (!r.own && select && r.category === null && !r.touched && r.merchant.trim()) suggestFor(r, select);
  }

  // Like the form: turning the switch off asks for a suggestion, if nothing was picked.
  async function suggestFor(r, select) {
    try {
      const { category_id: id } = await api.get(`/api/suggest?merchant=${encodeURIComponent(r.merchant.trim())}`);
      if (id != null && page.isConnected && !saveState.active && !r.own && !r.touched && r.category === null) {
        r.category = id;
        setCategoryValue(select, id);
      }
    } catch {
      // a suggestion is only a help
    }
  }

  function possibleRow(r, updateInfo) {
    const yes = h('button', {
      class: `chip${r.answer === 'yes' ? ' on' : ''}`,
      type: 'button',
      'aria-pressed': String(r.answer === 'yes'),
      onclick: () => {
        r.answer = r.answer === 'yes' ? null : 'yes';
        yes.classList.toggle('on', r.answer === 'yes');
        yes.setAttribute('aria-pressed', String(r.answer === 'yes'));
        updateInfo();
      },
    }, 'Yes');
    return h('li', { class: 'stm-row' },
      ...pairLines(r),
      h('div', { class: 'stm-controls' }, yes,
        h('button', { class: 'chip', type: 'button', onclick: () => demote(r) }, 'No')));
  }

  function autoRow(r) {
    return h('li', { class: 'stm-row' },
      ...pairLines(r),
      h('div', { class: 'stm-controls' },
        h('button', { class: 'btn secondary small', type: 'button', onclick: () => demote(r) }, 'Not this one')));
  }

  const extraRow = (c) => h('li', { class: 'stm-row' }, entryLine(c));

  const alreadyRow = (r) => h('li', { class: 'stm-row' },
    line(r.date, r.merchant, signed(r.amount_c), [
      r.own_transfer && h('span', { class: 'tag' }, '↔️ own transfer'),
      h('span', { class: 'check', title: 'Reconciled' }, '✓'),
    ]));

  // "Save changes" (5.3). One request at a time; no answer means the changes are never sent again.
  async function save() {
    if (saveState.active || !model) return; // a double tap
    const items = buildItems(model.g);
    const source = model.result.source;
    setSaving(true); // freezes the whole screen, also a screen that is opened again meanwhile
    let unknown = false;
    let answer = null;
    try {
      answer = await api.post('/api/statement/confirm', { save_id: model.saveId, source, items });
      if (!answer || typeof answer.matched !== 'number') unknown = true;
    } catch (err) {
      if (err.code === 'NETWORK' || [502, 503, 504].includes(err.status)) {
        unknown = true; // the server may have saved it
      } else {
        // The server answered with an error: nothing was saved and the selection stays (section 9).
        setSaving(false);
        toast(err.code === 'NOT_LOGGED_IN' ? 'Not saved: your login expired. Log in and try again.' : err.message, 5000);
        return;
      }
    }
    setSaving(false);
    // On this screen the notice above the new comparison explains it.
    if (unknown && !page.isConnected) toast("Can't be sure the changes were saved. Open the Statement tab and compare the statement again.", 6000);
    if (!unknown) toast(`Done: ${answer.matched} matched, ${answer.added} added`);
    if (!page.isConnected) {
      // The user moved on: the screen that is open now loads its data again.
      dataChanged();
      return;
    }
    // The statement is compared again with the kept file (5.3).
    compare(++seq, unknown
      ? { notice: UNKNOWN_SAVE }
      : { failNote: 'Your changes were saved, but the statement could not be compared again.' });
  }

  ensureCategories();
}
