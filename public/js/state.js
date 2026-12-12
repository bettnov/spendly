// Shared state of the screens: categories, the chosen month, the overview.
import { api } from './api.js';
import { currentMonth } from './format.js';

export const state = {
  categories: [],
  month: currentMonth(),
  months: [], // months with data, ascending
  overview: null,
};

export async function loadCategories() {
  state.categories = await api.get('/api/categories');
  return state.categories;
}

export async function loadOverview() {
  state.overview = await api.get('/api/overview');
  state.months = state.overview.months;
  return state.overview;
}

export function resetState() {
  state.categories = [];
  state.months = [];
  state.overview = null;
  state.month = currentMonth();
}
