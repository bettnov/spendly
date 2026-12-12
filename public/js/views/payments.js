import { api } from '../api.js';
import { clear, h, toast } from '../dom.js';
import { dateShort, emoji, eur, shiftMonth } from '../format.js';
import { state, defaultMonth, loadCategories, loadOverview, onDataChanged } from '../state.js';
import { categorySelect, categoryValue } from '../components/categorySelect.js';
import { openIncomeForm } from '../components/incomeForm.js';
import { monthBar } from '../components/monthBar.js';
import { monthSummary } from '../components/monthSummary.js';
import { openPaymentForm } from '../components/paymentForm.js';

// These stay while the user switches between the tabs.
let onlyUncategorised = false;
let incomeOpen = false;

const SOURCE_LABELS = { revolut: 'Revolut', cash: 'cash' };

const isGreyedOut = (p) => p.own_transfer && p.category_id == null;

// Payments and income of the chosen month (SPEC 2.1-2.6, 3.5).
export function renderPayments(root) {
  const page = h('div', { class: 'payments' });
  clear(root).append(page);

  let sequence = 0; // only the newest refresh may draw

  function shiftBy(delta) {
    state.month = shiftMonth(state.month, delta);
    // the new month name is visible at once, the old list is not shown under it
    showMessage(h('p', { class: 'muted empty' }, 'Loading…'));
    refresh();
  }

  function showMessage(content) {
    page.replaceChildren(...(state.monthReady ? [monthBar(state.month, shiftBy)] : []), content);
  }

  async function refresh() {
    const mine = ++sequence;
    try {
      const overview = (await Promise.all([loadCategories(), loadOverview()]))[1];
      if (!state.monthReady) {
        state.month = defaultMonth(overview.months);
        state.monthReady = true;
      }
      const month = state.month;
      const [payments, incomes] = await Promise.all([
        api.get(`/api/payments?month=${month}`),
        api.get(`/api/incomes?month=${month}`),
      ]);
      // the user may have left the screen or switched the month meanwhile
      if (!page.isConnected || month !== state.month || mine !== sequence) return;
      draw(month, overview, payments, incomes);
    } catch (err) {
      if (!page.isConnected || mine !== sequence) return;
      toast(err.message);
      showMessage(h('div', { class: 'empty' },
        h('p', { class: 'error' }, err.message),
        h('button', { class: 'btn secondary', type: 'button', onclick: refresh }, 'Try again')));
    }
  }

  function afterSave({ action, date }) {
    // after adding, the list switches to the month of the saved entry (2.1)
    if (action === 'add' && date) {
      state.month = date.slice(0, 7);
      state.monthReady = true; // a load that is still running or fails must not set the default month over it
    }
    refresh();
  }

  async function changeCategory(payment, select) {
    try {
      await api.put(`/api/payments/${payment.id}`, { category_id: categoryValue(select) });
    } catch (err) {
      toast(err.message);
    }
    refresh(); // the summary and the count are recalculated (3.5)
  }

  function paymentRow(p) {
    const category = state.categories.find((c) => c.id === p.category_id);
    const greyed = isGreyedOut(p);
    const icon = greyed ? '↔️' : category ? emoji(category.name) : '❔';
    const select = greyed ? null : categorySelect({ value: p.category_id });
    if (select) {
      select.addEventListener('click', (e) => e.stopPropagation());
      select.addEventListener('change', () => changeCategory(p, select));
    }
    const row = h('li', {
      class: `row${greyed ? ' greyed' : ''}`,
      tabindex: 0,
      role: 'button',
      onclick: () => openPaymentForm({ payment: p, onSaved: afterSave }),
      onkeydown: (e) => {
        if (e.target === row && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          row.click();
        }
      },
    },
    h('span', { class: 'icon', 'aria-hidden': 'true' }, icon),
    h('div', { class: 'main' },
      h('div', { class: 'title' },
        h('span', { class: p.merchant ? '' : 'muted' }, p.merchant || 'No merchant'),
        SOURCE_LABELS[p.source] && h('span', { class: 'tag' }, SOURCE_LABELS[p.source]),
        p.reconciled && h('span', { class: 'check', title: 'Reconciled' }, '✓')),
      h('div', { class: 'sub muted' },
        [dateShort(p.date), p.note, greyed ? 'not counted as spending' : ''].filter(Boolean).join(' · '))),
    h('div', { class: 'side' }, h('strong', {}, eur(p.amount_c)), select));
    return row;
  }

  function incomeRow(i) {
    const greyed = i.own_transfer;
    return h('li', {
      class: `row${greyed ? ' greyed' : ''}`,
      tabindex: 0,
      role: 'button',
      onclick: () => openIncomeForm({ income: i, onSaved: afterSave }),
      onkeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.currentTarget.click();
        }
      },
    },
    h('span', { class: 'icon', 'aria-hidden': 'true' }, greyed ? '↔️' : '💶'),
    h('div', { class: 'main' },
      h('div', { class: 'title' },
        h('span', { class: i.merchant ? '' : 'muted' }, i.merchant || 'No source'),
        SOURCE_LABELS[i.source] && h('span', { class: 'tag' }, SOURCE_LABELS[i.source]),
        i.reconciled && h('span', { class: 'check', title: 'Reconciled' }, '✓')),
      h('div', { class: 'sub muted' },
        [dateShort(i.date), i.note, greyed ? 'not counted as income' : ''].filter(Boolean).join(' · '))),
    h('div', { class: 'side' }, h('strong', {}, eur(i.amount_c))));
  }

  function draw(month, overview, payments, incomes) {
    const uncategorisedCount = overview.uncategorised?.[month] ?? 0;
    const shown = onlyUncategorised
      ? payments.filter((p) => p.category_id == null && !p.own_transfer)
      : payments;

    let list;
    if (payments.length === 0) {
      list = h('p', { class: 'muted empty' }, 'No payments this month yet. Add one with the + button.');
    } else if (shown.length === 0) {
      list = h('p', { class: 'muted empty' }, 'Everything is categorised 🎉');
    } else {
      list = h('ul', { class: 'plain-list' }, shown.map(paymentRow));
    }

    const toggle = h('button', {
      class: `chip${onlyUncategorised ? ' on' : ''}`,
      type: 'button',
      'aria-pressed': String(onlyUncategorised),
      onclick: () => {
        onlyUncategorised = !onlyUncategorised;
        draw(month, overview, payments, incomes);
      },
    }, `Uncategorised only (${uncategorisedCount})`);

    const income = h('details', {
      class: 'income card',
      open: incomeOpen,
      ontoggle: (e) => { incomeOpen = e.currentTarget.open; },
    },
    h('summary', {},
      h('span', {}, `Income this month (${incomes.length})`),
      h('button', {
        class: 'btn small',
        type: 'button',
        onclick: (e) => {
          e.preventDefault();
          e.stopPropagation();
          openIncomeForm({ onSaved: afterSave });
        },
      }, '+ income')),
    incomes.length
      ? h('ul', { class: 'plain-list' }, incomes.map(incomeRow))
      : h('p', { class: 'muted empty' }, 'No income this month.'));

    page.replaceChildren(
      monthBar(month, shiftBy),
      monthSummary(overview, month),
      h('div', { class: 'toolbar' }, toggle),
      list,
      income);
  }

  // A statement save that ended while this screen was open (8.2); an open form is not touched.
  onDataChanged(() => {
    if (page.isConnected) refresh();
  });

  const fab = document.getElementById('fab');
  fab.onclick = () => openPaymentForm({ onSaved: afterSave });

  page.append(h('p', { class: 'muted empty' }, 'Loading…'));
  refresh();
}
