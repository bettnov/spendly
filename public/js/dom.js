// Small helpers for building the page. Texts are always set as plain text, never as HTML.

// h('button', { class: 'btn', onclick: fn }, 'Save') -> element
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'value') continue; // below: a select needs its options first
    else if (key in el && key !== 'list') el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  if (attrs?.value != null) el.value = attrs.value;
  return el;
}

export function clear(el) {
  el.replaceChildren();
  return el;
}

// A short message (toast) that disappears by itself.
export function toast(text, ms = 3000) {
  const box = document.getElementById('toasts');
  const el = h('div', { class: 'toast' }, text);
  box.append(el);
  // A popover lives in the top layer, so it can be shown above an open modal dialog.
  // Showing it again after the dialog opened lifts it above the dialog.
  const canPop = typeof box.showPopover === 'function';
  if (canPop) {
    if (box.matches(':popover-open')) box.hidePopover();
    box.showPopover();
  }
  setTimeout(() => {
    el.remove();
    if (canPop && !box.children.length && box.matches(':popover-open')) box.hidePopover();
  }, ms);
}

// A dialog over the page; resolves to true / false. Used for confirmations.
export function confirmDialog(text, okLabel = 'OK') {
  return new Promise((resolve) => {
    const dlg = h('dialog', {},
      h('p', {}, text),
      h('div', { class: 'dialog-actions' },
        h('button', { class: 'btn secondary', type: 'button', onclick: () => dlg.close('no') }, 'Cancel'),
        h('button', { class: 'btn', type: 'button', onclick: () => dlg.close('yes') }, okLabel)));
    dlg.addEventListener('close', () => {
      dlg.remove();
      resolve(dlg.returnValue === 'yes');
    });
    document.body.append(dlg);
    dlg.showModal();
  });
}
