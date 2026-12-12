import { api } from '../api.js';
import { clear, h } from '../dom.js';

// Draws the login screen into `root`; calls onSuccess() after a correct password.
export function renderLogin(root, onSuccess) {
  const password = h('input', {
    type: 'password', id: 'password', autocomplete: 'current-password', required: true, autofocus: true,
  });
  const error = h('p', { class: 'error', role: 'alert' });
  const button = h('button', { class: 'btn', type: 'submit' }, 'Log in');

  const form = h('form', { class: 'login card' },
    h('h2', {}, 'Spendly'),
    h('label', { for: 'password' }, 'Password'),
    password,
    error,
    button);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    button.disabled = true;
    try {
      await api.login(password.value);
      onSuccess();
    } catch (err) {
      error.textContent = err.message;
      password.select();
    } finally {
      button.disabled = false;
    }
  });

  clear(root).append(form);
  password.focus();
}
