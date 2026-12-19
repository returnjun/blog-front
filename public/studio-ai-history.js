import { action, element } from './discussion-ui.js';

const dayNumber = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
const two = n => String(n).padStart(2, '0');

// Bucket by local calendar date. Midnight is a boundary even for two messages a minute apart.
export function historyDate(value, now = new Date()) {
  const at = new Date(value);
  if (!value || !Number.isFinite(at.getTime())) return { group: '更早', label: '' };
  const days = dayNumber(now) - dayNumber(at);
  const group = days <= 0 ? '今天' : days === 1 ? '昨天' : days < 7 ? '近七天' : '更早';
  const date = (now.getFullYear() === at.getFullYear() ? '' : at.getFullYear() + '/') +
    two(at.getMonth() + 1) + '/' + two(at.getDate());
  return { group, label: days <= 1 ? two(at.getHours()) + ':' + two(at.getMinutes()) : date };
}

export function historyEntries(rows, local, search, now = new Date()) {
  const term = search.trim().toLowerCase();
  const pending = local.map(source => ({
    source, group: '本机记录', label: source.pending ? '待确认' : '草稿',
    title: source.content?.trim().slice(0, 60) || '附件消息'
  }));
  const saved = rows.map(row => ({ ...row, ...historyDate(row.updatedAt, now), title: row.title || '新对话' }));
  return [...pending, ...saved].filter(row => row.title.toLowerCase().includes(term));
}

export function conversationHistory({ signal, icon, iconButton, refresh, openSaved, openLocal, remove }) {
  const aside = element('aside', null, 'ai-sidebar');
  aside.id = 'ai-sidebar';
  aside.setAttribute('role', 'dialog');
  aside.setAttribute('aria-labelledby', 'ai-history-heading');
  const head = element('header', null, 'ai-sidebar-head');
  const heading = element('h2', '最近对话');
  heading.id = 'ai-history-heading';
  const count = element('span', '', 'ai-session-count');
  count.setAttribute('aria-hidden', 'true');
  const close = iconButton('close', '关闭最近对话', () => show(false), 'ai-collapse');
  head.append(heading, count, close);
  const field = element('label', null, 'ai-history-search');
  const search = element('input');
  search.type = 'search';
  search.placeholder = '搜索对话标题';
  search.setAttribute('aria-label', search.placeholder);
  search.autocomplete = 'off';
  field.append(icon('search'), search);
  const list = element('nav', null, 'ai-sessions');
  list.setAttribute('aria-label', '最近对话');
  const empty = element('p', '', 'ai-history-empty');
  empty.setAttribute('role', 'status');
  aside.append(head, field, list, empty);
  const scrim = action('', () => show(false), 'ai-scrim');
  scrim.setAttribute('aria-hidden', 'true');
  scrim.tabIndex = -1;
  const menu = action('', () => show(aside.hidden), 'ai-menu ai-history-trigger');
  menu.append(icon('history'), element('span', '最近对话'));
  menu.setAttribute('aria-haspopup', 'dialog');
  menu.setAttribute('aria-controls', aside.id);
  let rows = [], drafts = [], active, locked = false;

  function show(open) {
    const wasOpen = !aside.hidden;
    aside.hidden = scrim.hidden = !open;
    menu.setAttribute('aria-expanded', String(open));
    if (open) {
      search.value = '';
      draw();
      list.scrollTop = 0;
      search.focus({ preventScroll: true });
      list.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
      void refresh();
    } else if (wasOpen && menu.isConnected) menu.focus({ preventScroll: true });
  }

  // Keep the confirmation in the top layer, independent of title refreshes and keyboard navigation.
  const dialog = element('dialog', null, 'ai-delete-dialog');
  dialog.setAttribute('aria-labelledby', 'ai-delete-title');
  dialog.setAttribute('aria-describedby', 'ai-delete-name ai-delete-description');
  const title = element('h2', '删除这段对话？');
  title.id = 'ai-delete-title';
  title.prepend(icon('trash'));
  const name = element('p', '', 'ai-delete-name');
  name.id = 'ai-delete-name';
  const description = element('p', '消息、对话草稿和随消息发送的私有文件将永久删除，无法恢复。已发布文章和媒体库图片会保留。');
  description.id = 'ai-delete-description';
  const warning = element('p', '', 'st-error');
  warning.setAttribute('role', 'alert');
  const actions = element('div', null, 'ai-delete-actions');
  const cancel = action('取消', () => dialog.close(), 'st-btn');
  cancel.autofocus = true;
  const confirm = action('确认删除', async () => {
    if (!target || confirm.disabled) return;
    cancel.disabled = confirm.disabled = true;
    confirm.textContent = '正在删除…';
    warning.textContent = '';
    try {
      await remove(target.id);
      if (!signal.aborted) dialog.close();
    } catch (error) {
      if (signal.aborted || error.status === 401) dialog.close();
      else {
        warning.textContent = error.status === 409 ? '这段对话还有任务在排队或处理中，请等任务结束后再删除。'
          : error.message || '暂时无法删除，请稍后重试。';
      }
    } finally {
      cancel.disabled = confirm.disabled = false;
      confirm.textContent = '确认删除';
    }
  }, 'st-btn ai-delete-confirm');
  actions.append(cancel, confirm);
  dialog.append(title, name, description, warning, actions);
  let target;
  function ask(row) {
    if (locked || !row?.id || dialog.open) return;
    target = row;
    name.textContent = '「' + (row.title || '新对话') + '」';
    warning.textContent = '';
    dialog.showModal();
  }
  dialog.addEventListener('cancel', event => { if (confirm.disabled) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    target = null;
    if (!aside.hidden && !aside.contains(document.activeElement)) search.focus({ preventScroll: true });
  });
  signal.addEventListener('abort', () => dialog.close(), { once: true });

  function lock(value) {
    locked = value;
    for (const button of list.querySelectorAll('button')) button.disabled = locked;
  }
  function draw() {
    const previous = list.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
    const entries = historyEntries(rows, drafts, search.value);
    count.textContent = String(entries.length);
    empty.hidden = entries.length !== 0;
    empty.textContent = search.value.trim() ? '没有匹配的对话。' : '还没有对话，发一条消息试试吧。';
    const nodes = [];
    let group;
    for (const row of entries) {
      if (row.group !== group) {
        group = row.group;
        nodes.push(element('p', group, 'ai-history-group'));
      }
      const item = element('div', null, 'ai-session-row');
      const select = action('', () => row.source ? openLocal(row.source) : openSaved(row.id), 'ai-session');
      select.title = row.title;
      select.dataset.focus = 'open-' + (row.id || row.source.receiptId);
      select.setAttribute('aria-label', row.title);
      select.append(icon(row.source ? 'edit' : 'chat'), element('span', row.title), element('small', row.label));
      if (row.id && row.id === active) select.setAttribute('aria-current', 'page');
      item.append(select);
      if (row.id) {
        const trash = iconButton('trash', '删除对话「' + row.title + '」', () => ask(row), 'ai-delete');
        trash.dataset.focus = 'delete-' + row.id;
        item.append(trash);
      }
      nodes.push(item);
    }
    list.replaceChildren(...nodes);
    lock(locked);
    if (previous) {
      const match = [...list.querySelectorAll('button')].find(b => b.dataset.focus === previous);
      (match || search).focus({ preventScroll: true });
    }
  }
  search.addEventListener('input', draw);
  document.addEventListener('pointerdown', event => {
    if (!dialog.open && !aside.hidden && !aside.contains(event.target) && !menu.contains(event.target) && event.target !== scrim) show(false);
  }, { signal });
  aside.addEventListener('keydown', event => {
    if (aside.hidden || event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); show(false); return; }
    if (event.key !== 'Tab') return;
    const last = [...aside.querySelectorAll('input, button:not(:disabled)')].at(-1);
    if (document.activeElement === (event.shiftKey ? close : last)) {
      event.preventDefault(); (event.shiftKey ? last : close).focus();
    }
  });
  show(false);
  return { aside, scrim, menu, dialog, ask, show, lock,
    update(saved, local, id) {
      rows = saved; drafts = local; active = id;
      if (!aside.hidden) draw();
    }
  };
}
