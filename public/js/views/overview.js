import { api } from '../api.js';
import { clear, h, toast } from '../dom.js';
import { dateShort, emoji, eur, monthShort, shiftMonth, withoutEmoji } from '../format.js';
import { monthBar } from '../components/monthBar.js';
import { monthSummary } from '../components/monthSummary.js';
import { defaultMonth, loadOverview, onDataChanged, state } from '../state.js';

// Monthly overview (SPEC 4.1-4.4). All numbers come from /api/overview (O1); this file only
// formats them and works out the width of the bars.
export function renderOverview(root) {
  const page = h('div', { class: 'overview' });
  clear(root).append(page);

  let sequence = 0; // only the newest load may draw
  let overview = null;
  let loading = false; // a load is running

  function showMessage(content) {
    page.replaceChildren(...(state.monthReady ? [monthBar(state.month, shiftBy)] : []), content);
  }

  // The overview holds every month, so switching the month only draws it again.
  function shiftBy(delta) {
    state.month = shiftMonth(state.month, delta);
    if (overview) draw();
    else if (loading) showMessage(h('p', { class: 'muted empty' }, 'Loading…'));
    else load();
  }

  async function load() {
    const mine = ++sequence;
    loading = true;
    showMessage(h('p', { class: 'muted empty' }, 'Loading…'));
    try {
      const data = await loadOverview();
      if (!page.isConnected || mine !== sequence) return;
      loading = false;
      if (!state.monthReady) {
        state.month = defaultMonth(data.months);
        state.monthReady = true;
      }
      overview = data;
      draw();
    } catch (err) {
      if (!page.isConnected || mine !== sequence) return;
      loading = false;
      toast(err.message);
      showMessage(h('div', { class: 'empty' },
        h('p', { class: 'error' }, err.message),
        h('button', { class: 'btn secondary', type: 'button', onclick: load }, 'Try again')));
    }
  }

  // One category row; tapping it shows or hides its payments of the month (4.3).
  function categoryRow(month, item, max) {
    const { key, name, cents, percent } = item;
    const detail = h('div', { class: 'cat-detail', hidden: true });
    let opened = false;
    let loadId = 0;

    async function loadPayments() {
      const mine = ++loadId;
      detail.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
      try {
        const payments = await api.get(`/api/payments?month=${month}&category=${key}`);
        if (!detail.isConnected || mine !== loadId) return;
        detail.replaceChildren(payments.length
          ? h('ul', { class: 'plain-list' }, payments.map((p) => h('li', { class: 'list-row' },
            h('span', { class: 'muted' }, dateShort(p.date)),
            h('span', { class: 'grow' }, p.merchant || 'No merchant'),
            h('strong', {}, eur(p.amount_c)))))
          : h('p', { class: 'muted' }, 'Nothing here.'));
      } catch (err) {
        if (!detail.isConnected || mine !== loadId) return;
        detail.replaceChildren(h('p', { class: 'error' }, err.message),
          h('button', { class: 'btn secondary small', type: 'button', onclick: loadPayments }, 'Try again'));
      }
    }

    const head = h('button', {
      class: 'cat-head',
      type: 'button',
      'aria-expanded': 'false',
      onclick: () => {
        opened = !opened;
        head.setAttribute('aria-expanded', String(opened));
        detail.hidden = !opened;
        if (opened) loadPayments();
        else loadId++; // a load that is still running is dropped
      },
    },
    h('span', { class: 'icon', 'aria-hidden': 'true' }, key === 'none' ? '❔' : emoji(name)),
    h('span', { class: 'cat-main' },
      h('span', { class: 'cat-line' },
        h('span', { class: 'cat-name' }, key === 'none' ? 'Uncategorised' : withoutEmoji(name)),
        h('span', { class: 'muted cat-percent' }, `${percent.toFixed(1)}%`),
        h('strong', { class: 'cat-amount' }, eur(cents))),
      h('span', { class: 'bar' },
        h('span', { class: 'bar-fill', style: `width:${max ? (cents / max) * 100 : 0}%` }))));
    return h('li', { class: 'cat-item' }, head, detail);
  }

  function monthTable(o) {
    const months = o.months;
    const cell = (cents, cls = '') => h('td', { class: `num ${cls}`.trim() }, cents === 0 ? '–' : eur(cents));
    const row = (label, values, total, cls = '') => h('tr', { class: cls },
      h('th', { scope: 'row' }, label),
      months.map((m) => cell(values[m] ?? 0)),
      cell(total, 'total'));
    return h('div', { class: 'table-wrap' },
      h('table', { class: 'month-table' },
        h('thead', {}, h('tr', {},
          h('th', { scope: 'col' }, ''),
          months.map((m) => h('th', { scope: 'col', class: 'num' }, monthShort(m))),
          h('th', { scope: 'col', class: 'num' }, 'Total'))),
        h('tbody', {},
          o.categories.map((c) => row(c.name, o.matrix[c.id] ?? {}, o.totals.categories[c.id] ?? 0)),
          row('❔ Uncategorised', o.none, o.totals.none),
          row('Total spending', o.spending, o.totals.spending, 'sum'),
          row('Income', o.income, o.totals.income, 'sum'),
          row('Balance', o.balance, o.totals.balance, 'sum'))));
  }

  function draw() {
    const month = state.month;
    const o = overview;
    const items = o.categories
      .map((c) => ({ key: c.id, name: c.name, cents: o.matrix[c.id]?.[month] ?? 0, percent: o.share[c.id]?.[month] ?? 0 }))
      .filter((i) => i.cents > 0)
      .sort((a, b) => b.cents - a.cents); // stable: equal amounts keep the category order
    const noneCents = o.none[month] ?? 0;
    if (noneCents > 0) items.push({ key: 'none', name: '', cents: noneCents, percent: o.share.none?.[month] ?? 0 });
    const max = items.reduce((m, i) => Math.max(m, i.cents), 0);
    const own = o.own_transfers?.[month] ?? 0;

    page.replaceChildren(
      monthBar(month, shiftBy),
      monthSummary(o, month),
      h('section', { class: 'card overview-list' },
        h('h2', {}, 'Spending by category'),
        items.length
          ? h('ul', { class: 'plain-list' }, items.map((i) => categoryRow(month, i, max)))
          : h('p', { class: 'muted empty' }, 'No spending this month.'),
        own > 0 && h('p', { class: 'muted own-note' },
          `Own transfers (e.g. to Revolut) this month: ${eur(own)}. They are not counted as spending.`)),
      h('section', { class: 'overview-table' },
        h('h2', {}, 'By month'),
        monthTable(o)));
  }

  // A statement save that ended while this screen was open (8.2).
  onDataChanged(() => {
    if (page.isConnected) load();
  });

  load();
}
