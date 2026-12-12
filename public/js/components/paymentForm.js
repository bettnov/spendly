import { api } from '../api.js';
import { confirmDialog, h, toast } from '../dom.js';
import { today } from '../format.js';
import { loadCategories, state } from '../state.js';
import { categorySelect, categoryValue, refillCategories, setCategoryValue } from './categorySelect.js';

const SOURCES = [['bank', '💳 Card / account'], ['revolut', 'Revolut'], ['cash', '💵 Cash']];

const KINDS = {
  payment: {
    base: '/api/payments',
    newTitle: 'New payment',
    editTitle: 'Edit payment',
    merchantLabel: 'Merchant / payee',
    sourceLabel: 'Paid with',
    added: 'Payment added',
    deleteQuestion: 'Delete this payment?',
  },
  income: {
    base: '/api/incomes',
    newTitle: 'New income',
    editTitle: 'Edit income',
    merchantLabel: 'From',
    sourceLabel: 'Received to',
    added: 'Income added',
    deleteQuestion: 'Delete this income?',
  },
};

// 1250 -> "12.50", without decimal numbers
function centsToText(c) {
  return `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`;
}

const isOwnAccountNote = (text) => /own account/i.test(text);

// The form for adding (entry = null) or editing a payment or income, as a dialog.
// onSaved({ kind, action: 'add' | 'edit' | 'delete', date }) is called after the server answered.
export function openEntryForm({ kind, entry = null, onSaved }) {
  const cfg = KINDS[kind];
  const withCategory = kind === 'payment';
  const editing = entry !== null;

  const amount = h('input', {
    id: 'f-amount', type: 'text', inputmode: 'decimal', autocomplete: 'off',
    value: editing ? centsToText(entry.amount_c) : '',
  });
  const merchant = h('input', {
    id: 'f-merchant', type: 'text', autocomplete: 'off', value: editing ? entry.merchant : '',
    list: withCategory ? 'f-merchants' : null,
  });
  const datalist = h('datalist', { id: 'f-merchants' });
  const note = h('input', { id: 'f-note', type: 'text', autocomplete: 'off', value: editing ? entry.note : '' });
  const date = h('input', { id: 'f-date', type: 'date', value: editing ? entry.date : today() });
  const source = h('select', { id: 'f-source', value: editing ? entry.source : 'bank' },
    SOURCES.map(([value, label]) => h('option', { value }, label)));
  const own = h('input', { id: 'f-own', type: 'checkbox', checked: editing && entry.own_transfer });
  const category = withCategory
    ? categorySelect({ id: 'f-category', value: editing ? entry.category_id : null })
    : null;
  const error = h('p', { class: 'error', role: 'alert' });
  const saveBtn = h('button', { class: 'btn', type: 'submit' }, 'Save');

  // Category state (3.2, 2.6). `touched`: the user picked a category by hand.
  // `autoFilled`: the current value of the select came from a suggestion.
  let touched = false;
  let autoFilled = false;
  let stale = false; // the merchant changed after the suggestion was filled in
  let timer = null;
  let sequence = 0;
  let cleared = null; // what the select held before "Own transfer" cleared it

  function setCategory(id, auto) {
    setCategoryValue(category, id);
    autoFilled = auto;
    stale = false;
  }

  function canSuggest() {
    if (!withCategory || touched || own.checked) return false;
    // when editing, only a payment that has no category yet gets a suggestion
    return !editing || entry.category_id == null;
  }

  function scheduleSuggest() {
    clearTimeout(timer);
    sequence++;
    if (autoFilled) stale = true;
    if (!canSuggest()) return;
    const mine = sequence;
    timer = setTimeout(async () => {
      const text = merchant.value.trim();
      let id = null;
      if (text) {
        try {
          id = (await api.get(`/api/suggest?merchant=${encodeURIComponent(text)}`)).category_id;
        } catch {
          return; // a suggestion is only a help; the form works without it
        }
      }
      if (mine !== sequence || !canSuggest()) return;
      if (id != null) setCategory(id, true);
      else if (autoFilled) setCategory(null, false);
    }, 250);
  }

  function setOwnTransfer(on) {
    if (own.checked === on) return;
    own.checked = on;
    if (!withCategory) return;
    clearTimeout(timer);
    sequence++;
    if (on) {
      cleared = { value: category.value, touched, autoFilled };
      setCategory(null, false);
      touched = false;
    } else {
      if (cleared && category.value === '' && !touched) {
        setCategoryValue(category, cleared.value === '' ? null : cleared.value);
        touched = cleared.touched;
        autoFilled = cleared.autoFilled;
      }
      cleared = null;
      scheduleSuggest();
    }
  }

  merchant.addEventListener('input', scheduleSuggest);
  own.addEventListener('change', () => {
    const on = own.checked;
    own.checked = !on; // setOwnTransfer does the change
    setOwnTransfer(on);
  });
  if (category) {
    category.addEventListener('change', () => {
      touched = true;
      autoFilled = false;
      cleared = null;
    });
  }
  let noteWasOwn = isOwnAccountNote(note.value);
  note.addEventListener('input', () => {
    const isOwn = isOwnAccountNote(note.value);
    // only when the note starts to match, so the user can turn the switch off again
    if (isOwn && !noteWasOwn) setOwnTransfer(true);
    noteWasOwn = isOwn;
  });

  // What the request says about the category, or undefined to leave it out (section 8.2).
  function categoryForRequest() {
    const value = categoryValue(category);
    if (autoFilled && stale) return undefined; // an outdated suggestion is never sent
    if (editing) {
      if (value !== entry.category_id) return value;
      // turning "Own transfer" on clears the category on the server; one picked afterwards must be sent
      return touched && own.checked && !entry.own_transfer ? value : undefined;
    }
    if (touched) return value;
    return value != null ? value : undefined;
  }

  function field(label, input, id) {
    return h('div', { class: 'field' }, h('label', { for: id }, label), input);
  }

  const dlg = h('dialog', { class: 'entry-form' },
    h('form', { novalidate: true, onsubmit: onSubmit },
      h('h2', {}, editing ? cfg.editTitle : cfg.newTitle),
      field('Amount (€)', amount, 'f-amount'),
      category && field('Category', category, 'f-category'),
      field(cfg.merchantLabel, merchant, 'f-merchant'),
      datalist,
      field('Note', note, 'f-note'),
      field('Date', date, 'f-date'),
      field(cfg.sourceLabel, source, 'f-source'),
      h('div', { class: 'field switch' }, own, h('label', { for: 'f-own' }, 'Own transfer')),
      error,
      h('div', { class: 'dialog-actions form-actions' },
        editing && h('button', { class: 'btn danger', type: 'button', onclick: onDelete }, 'Delete'),
        h('span', { class: 'grow' }),
        h('button', { class: 'btn secondary', type: 'button', onclick: () => dlg.close() }, 'Cancel'),
        saveBtn)));

  async function finish(action, savedDate) {
    dlg.close();
    onSaved?.({ kind, action, date: savedDate });
  }

  async function onSubmit(event) {
    event.preventDefault();
    error.textContent = '';
    saveBtn.disabled = true;
    const body = {
      amount: amount.value,
      date: date.value,
      merchant: merchant.value,
      note: note.value,
      source: source.value,
      own_transfer: own.checked,
    };
    if (withCategory) {
      const id = categoryForRequest();
      if (id !== undefined) body.category_id = id;
    }
    try {
      if (editing) {
        await api.put(`${cfg.base}/${entry.id}`, body);
        toast('Saved');
        await finish('edit', body.date);
      } else {
        await api.post(cfg.base, body);
        toast(cfg.added);
        await finish('add', body.date);
      }
    } catch (err) {
      if (editing && err.status === 404) {
        // deleted in another window (section 9)
        toast(err.message);
        await finish('delete', null);
      } else {
        error.textContent = err.message;
      }
    } finally {
      saveBtn.disabled = false;
    }
  }

  async function onDelete() {
    if (!(await confirmDialog(cfg.deleteQuestion, 'Delete'))) return;
    try {
      await api.del(`${cfg.base}/${entry.id}`);
      toast('Deleted');
      await finish('delete', null);
    } catch (err) {
      if (err.status === 404) {
        toast(err.message);
        await finish('delete', null);
      } else {
        error.textContent = err.message;
      }
    }
  }

  dlg.addEventListener('close', () => {
    clearTimeout(timer);
    dlg.remove();
  });
  document.body.append(dlg);
  dlg.showModal();
  amount.focus();

  if (withCategory) {
    // the categories may be missing (first load still running or failed): load them into the open form
    let complete = state.categories.length > 0;
    let loading = false;
    const refill = () => {
      refillCategories(category);
      complete = true;
    };
    const ensureCategories = () => {
      if (complete || loading) return;
      if (state.categories.length > 0) { // the screen has loaded them meanwhile
        refill();
        return;
      }
      loading = true;
      loadCategories().then(() => { if (dlg.isConnected) refill(); })
        .catch(() => {})
        .finally(() => { loading = false; });
    };
    ensureCategories();
    category.addEventListener('pointerdown', ensureCategories);
    category.addEventListener('focus', ensureCategories);
    api.get('/api/merchants').then((list) => {
      datalist.replaceChildren(...list.map((m) => h('option', { value: m })));
    }).catch(() => {});
  }
  return dlg;
}

export function openPaymentForm({ payment = null, onSaved } = {}) {
  return openEntryForm({ kind: 'payment', entry: payment, onSaved });
}
