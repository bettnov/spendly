import { h } from '../dom.js';
import { monthName } from '../format.js';

// Month name in words with the arrows ‹ › (SPEC 2.3). onShift(delta) gets -1 or 1, so quick taps count from the current month, not from the drawn one.
export function monthBar(month, onShift) {
  return h('div', { class: 'month-bar' },
    h('button', {
      class: 'icon-btn', type: 'button', 'aria-label': 'Previous month', onclick: () => onShift(-1),
    }, '‹'),
    h('strong', { class: 'month-name' }, monthName(month)),
    h('button', {
      class: 'icon-btn', type: 'button', 'aria-label': 'Next month', onclick: () => onShift(1),
    }, '›'));
}
