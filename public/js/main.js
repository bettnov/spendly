// Start of the app and switching between screens.
import { api, setUnauthorizedHandler } from './api.js';
import { clear, h, toast } from './dom.js';
import { resetState } from './state.js';
import { renderLogin } from './views/login.js';
import { renderOverview } from './views/overview.js';
import { renderPayments } from './views/payments.js';
import { renderSettings } from './views/settings.js';
import { renderStatement } from './views/statement.js';

const SCREENS = {
  payments: renderPayments,
  overview: renderOverview,
  statement: renderStatement,
  settings: renderSettings,
};
const DEFAULT_SCREEN = 'payments';

const view = document.getElementById('view');
const header = document.getElementById('header');
const tabs = document.getElementById('tabs');
const fab = document.getElementById('fab');
let loggedIn = false;

function currentScreen() {
  const name = location.hash.slice(1);
  return Object.hasOwn(SCREENS, name) ? name : DEFAULT_SCREEN;
}

function showLogin() {
  loggedIn = false;
  header.hidden = true;
  tabs.hidden = true;
  fab.hidden = true;
  // an open form would cover the login screen and block it
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  resetState();
  // The hash stays, so after logging in the app returns to the same tab (section 9).
  renderLogin(view, () => showApp());
}

function showScreen() {
  if (!loggedIn) return;
  const name = currentScreen();
  for (const link of tabs.querySelectorAll('a')) link.classList.toggle('active', link.dataset.tab === name);
  fab.hidden = name !== 'payments';
  clear(view);
  try {
    SCREENS[name](view);
  } catch (err) {
    view.append(h('p', { class: 'error' }, err.message));
  }
}

function showApp() {
  loggedIn = true;
  header.hidden = false;
  tabs.hidden = false;
  showScreen();
}

async function start() {
  setUnauthorizedHandler(() => {
    if (loggedIn) showLogin();
  });
  document.getElementById('settings-btn').addEventListener('click', () => {
    location.hash = '#settings';
  });
  window.addEventListener('hashchange', showScreen);
  try {
    const me = await api.me();
    if (me.loggedIn) showApp();
    else showLogin();
  } catch (err) {
    showLogin();
    toast(err.message);
  }
}

start();
