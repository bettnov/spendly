import { h } from '../dom.js';
import { dateShort, eur } from '../format.js';

// A dialog with a read-only list of payments (date, merchant, amount).
export function openListModal(title, items) {
  const dlg = h('dialog', { class: 'list-modal' },
    h('h2', {}, title),
    items.length
      ? h('ul', { class: 'plain-list' }, items.map((p) => h('li', { class: 'list-row' },
        h('span', { class: 'muted' }, dateShort(p.date)),
        h('span', { class: 'grow' }, p.merchant || 'No merchant'),
        h('strong', {}, eur(p.amount_c)))))
      : h('p', { class: 'muted' }, 'Nothing here.'),
    h('div', { class: 'dialog-actions' },
      h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Close')));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}
