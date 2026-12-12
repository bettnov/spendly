import { h } from '../dom.js';
import { state } from '../state.js';

function buildOptions(current) {
  const options = [h('option', { value: '' }, 'Uncategorised'),
    ...state.categories.map((c) => h('option', { value: String(c.id) }, c.name))];
  // a value whose category is not known yet (not loaded) still needs an option, so the select is never blank
  if (current !== '' && !state.categories.some((c) => String(c.id) === current)) {
    options.push(h('option', { value: current }, '…'));
  }
  return options;
}

// Sets the value (a category id or null); the select never goes blank.
export function setCategoryValue(select, value) {
  const wanted = value == null ? '' : String(value);
  if (![...select.options].some((o) => o.value === wanted)) {
    select.append(h('option', { value: wanted }, '…'));
  }
  select.value = wanted;
}

// Rebuilds the options from state.categories and keeps the chosen value (and focus).
export function refillCategories(select) {
  const current = select.value;
  select.replaceChildren(...buildOptions(current));
  select.value = current;
}

// A <select> of all categories in their order, with "Uncategorised" first.
// value: a category id or null. The value of the element is '' for "Uncategorised".
export function categorySelect({ value = null, id, onchange } = {}) {
  const current = value == null ? '' : String(value);
  const select = h('select', { id, class: 'category-select', 'aria-label': 'Category', onchange },
    buildOptions(current));
  select.value = current;
  return select;
}

// The value of a category select as an id or null.
export function categoryValue(select) {
  return select.value === '' ? null : Number(select.value);
}
