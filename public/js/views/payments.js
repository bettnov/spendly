import { clear, h } from '../dom.js';

// Empty screen; the content comes in a later step.
export function renderPayments(root) {
  clear(root).append(h('div', { class: 'empty-screen muted' }, h('h2', {}, 'Payments')));
}
