// 写作台只显示最近一次操作的结果。路由切换后不要留下旧页面的提醒。
let dismissNotice;
export function flash(message, { tone = 'success', detail, signal, duration = tone === 'error' ? 5500 : 3000 } = {}) {
  if (signal?.aborted) return;
  dismissNotice?.();
  const host = document.getElementById('studio-notice');
  const toast = element('div', 'sf-toast');
  toast.dataset.tone = tone;
  const badge = element('span', 'sf-badge', tone === 'error' ? '!' : tone === 'info' ? 'i' : '');
  badge.setAttribute('aria-hidden', 'true');
  const words = element('div', 'sf-text');
  words.append(element('strong', 'sf-result', message));
  if (detail) words.append(element('span', 'sf-detail', detail));
  const close = element('button', 'sf-dismiss');
  close.type = 'button';
  close.setAttribute('aria-label', '关闭提醒');
  close.append(symbol('close'));
  close.onclick = dismiss;
  toast.style.setProperty('--notice-duration', duration + 'ms');
  toast.append(badge, words, close);
  host.replaceChildren(toast);
  const timer = setTimeout(dismiss, duration);
  function dismiss() {
    if (dismissNotice !== dismiss) return;
    clearTimeout(timer);
    signal?.removeEventListener('abort', dismiss);
    toast.remove();
    dismissNotice = null;
  }
  signal?.addEventListener('abort', dismiss, { once: true });
  dismissNotice = dismiss;
}

function element(tag, cls, text) {
  const item = document.createElement(tag);
  item.className = cls;
  if (text) item.textContent = text;
  return item;
}

function symbol(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '/icons.svg#' + name);
  svg.append(use);
  return svg;
}

// 仅明确点击主按钮才授权。取消、Esc、返回及页面销毁都不会提交。
export function ask({ title, message, confirmLabel, cancelLabel = '取消', content,
  tone = 'primary', icon = 'stamp', signal, canConfirm }) {
  if (signal?.aborted || document.querySelector('.sf-dialog[open]')) return Promise.resolve(false);
  dismissNotice?.();
  const dialog = element('dialog', 'sf-dialog');
  dialog.dataset.tone = tone;
  const heading = element('h2', 'sf-title', title);
  heading.id = 'sf-title';
  dialog.setAttribute('aria-labelledby', heading.id);
  const header = element('div', 'sf-head');
  const stamp = element('span', 'sf-mark');
  stamp.append(symbol(icon));
  const close = element('button', 'sf-close');
  close.setAttribute('aria-label', '关闭确认窗口');
  close.append(symbol('close'));
  header.append(stamp, heading, close);
  const body = element('div', 'sf-body');
  if (message) {
    const description = element('p', 'sf-message', message);
    description.id = 'sf-message';
    dialog.setAttribute('aria-describedby', description.id);
    body.append(description);
  }
  if (content) body.append(content);
  const footer = element('div', 'sf-actions');
  const cancel = element('button', 'st-btn sf-cancel', cancelLabel);
  const confirm = element('button', 'st-btn st-primary sf-confirm', confirmLabel);
  if (canConfirm) {
    const refresh = () => { confirm.disabled = !canConfirm(); };
    body.addEventListener('input', refresh);
    refresh();
  }
  cancel.autofocus = true;
  for (const button of [close, cancel, confirm]) button.type = 'button';
  footer.append(cancel, confirm);
  dialog.append(header, body, footer);
  document.body.append(dialog);
  return new Promise(resolve => {
    function finish(approved) {
      signal?.removeEventListener('abort', decline);
      dialog.close();
      dialog.remove();
      resolve(approved && !signal?.aborted);
    }
    function decline() { finish(false); }
    close.onclick = cancel.onclick = decline;
    confirm.onclick = () => finish(true);
    dialog.oncancel = event => { event.preventDefault(); decline(); };
    dialog.onclose = () => { if (dialog.isConnected) decline(); };
    let fromBackdrop = false;
    dialog.onpointerdown = event => { fromBackdrop = event.target === dialog; };
    dialog.onclick = event => { if (fromBackdrop && event.target === dialog) decline(); };
    signal?.addEventListener('abort', decline, { once: true });
    dialog.showModal();
  });
}
