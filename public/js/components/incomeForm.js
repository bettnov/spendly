import { openEntryForm } from './paymentForm.js';

// The income form: the payment form without the category (SPEC 2.5).
export function openIncomeForm({ income = null, onSaved } = {}) {
  return openEntryForm({ kind: 'income', entry: income, onSaved });
}
