// Shared state of the screens: categories, the chosen month, the overview.
import { api } from './api.js';
import { currentMonth } from './format.js';

export const state = {
  categories: [],
  month: currentMonth(),
  monthReady: false, // false until the default month has been chosen after login (2.3)
  months: [], // months with data, ascending
  overview: null,
};

// Payments and Overview put here how to load their data again. Only one screen is open at a time,
// so a new one replaces the closed one. Called when a statement save ends after I left its tab (8.2).
let reload = () => {};

export function onDataChanged(fn) {
  reload = fn;
}

export function dataChanged() {
  reload();
}

export async function loadCategories() {
  state.categories = await api.get('/api/categories');
  return state.categories;
}

export async function loadOverview() {
  state.overview = await api.get('/api/overview');
  state.months = state.overview.months;
  return state.overview;
}

// The month shown when the app opens (SPEC 2.3): the current month if it has data or there is
// no data at all, otherwise the last month with data before it; with data only in the future
// the current month stays.
export function defaultMonth(months, current = currentMonth()) {
  if (months.length === 0 || months.includes(current)) return current;
  const earlier = months.filter((m) => m < current);
  return earlier.length ? earlier[earlier.length - 1] : current;
}

export function resetState() {
  state.categories = [];
  state.months = [];
  state.overview = null;
  state.month = currentMonth();
  state.monthReady = false;
}
