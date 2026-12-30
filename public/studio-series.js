import { articleTypes, icon, link, node } from './catalog-elements.js';
import { ask, flash } from './studio-feedback.js';
import { bindLengthCounter, validateLength } from './studio-text.js';

const endpoint = '/admin/series';
const path = id => endpoint + '?id=' + id;

// 只广播列表已变更。接收页面用自己的会话重读，专栏内容不会跨标签传递。
export function seriesChanges(signal, reload) {
  if (typeof BroadcastChannel !== 'function') return () => {};
  const channel = new BroadcastChannel('studio.series.changed');
  if (reload) channel.addEventListener('message', reload, { signal });
  signal.addEventListener('abort', () => channel.close(), { once: true });
  return () => { if (!signal.aborted) channel.postMessage(null); };
}

function button(label, run, style = '', symbol) {
  const control = node('button', 'st-btn ' + style, label);
  control.type = 'button';
  if (symbol) control.prepend(icon(symbol));
  control.addEventListener('click', run);
  return control;
}

export async function askSeriesName(signal, currentName = '') {
  const field = node('label', 'st-field');
  const caption = node('span', 'st-count-label', '专栏名称');
  const input = node('input');
  input.value = currentName;
  input.placeholder = '例如实习面试';
  input.autofocus = true;
  bindLengthCounter(input, caption, 60);
  field.append(caption, input);
  const confirmed = await ask({
    title: currentName ? '修改专栏名称' : '新建专栏', icon: 'flag', signal, content: field,
    confirmLabel: currentName ? '保存名称' : '创建并选中',
    message: currentName ? '修改后，专栏内所有文章都会显示新名称。' : '专栏中有公开发布的文章后，读者就能在博客中看到它。',
    canConfirm: () => !validateLength(input, '专栏名称', 60) && !!input.value.trim() && input.value.trim() !== currentName
  });
  return confirmed ? input.value.trim() : null;
}

function stateLabel(item) {
  if (item.deletedAt) return '回收站';
  if (item.scheduledAt) return '已定时';
  if (item.status === 'DRAFT') return '草稿';
  if (item.status === 'OFFLINE') return '已下线';
  return item.visibility === 'PUBLIC' ? '已公开' : '私密';
}

export async function renderSeriesStudio(root, { api, signal, go, replace, query, onDirty, onLeave }) {
  const owned = await api(endpoint, { signal });
  const requested = query.get('id');
  const selected = owned.find(item => String(item.id) === requested) ?? owned[0];
  const url = selected && endpoint + '/' + selected.id;
  let current = selected && await api(url, { signal });
  if (signal.aborted) return;
  if (requested && String(current?.id) !== requested) {
    flash('原专栏已不存在', { tone: 'info', signal, detail: current && '已切换至「' + current.name + '」' });
  }
  replace(current ? path(current.id) : endpoint);

  const notifyChange = seriesChanges(signal);
  let order = [];
  let dirty = false;
  const panel = node('fieldset', 'st-panel sc-list ss-panel');
  const header = node('header', 'sc-heading');
  const heading = node('div', 'sc-heading-name');
  const flag = icon('flag');
  flag.setAttribute('class', 'sc-icon');
  heading.append(flag, node('h1', '', '专栏管理'));
  const shortcuts = node('div', 'st-actions');
  const assistant = link('用 AI 管理', '/admin/ai?seriesId=' + (current?.id ?? 'new'), 'st-btn');
  assistant.prepend(icon('chat'));
  const add = button('新建专栏', create, 'st-primary', 'pen');
  shortcuts.append(assistant, add);
  header.append(heading, shortcuts);
  const error = node('div', 'ss-error');
  error.setAttribute('role', 'alert');
  panel.append(header, error);
  root.replaceChildren(panel);

  onDirty(() => dirty || panel.disabled);
  onLeave(() => {
    if (panel.disabled) {
      flash('正在提交，请稍后再离开。', { tone: 'info', signal });
      return false;
    }
    return !dirty || ask({
      title: '放弃顺序调整？', message: '离开后将丢失本次未保存的文章顺序。', tone: 'danger',
      confirmLabel: '放弃并离开', cancelLabel: '继续调整', signal
    });
  });

  async function submit(target, method, body) {
    if (panel.disabled || signal.aborted) return;
    panel.disabled = true;
    error.replaceChildren();
    try {
      const data = await api(target, { method, body, signal });
      if (!signal.aborted) return data;
    } catch (e) {
      if (signal.aborted) return;
      error.append(node('span', 'st-error', e.message), button('重新读取', () => go(current ? path(current.id) : endpoint)));
      error.scrollIntoView({ block: 'nearest' });
    } finally {
      panel.disabled = false;
    }
  }

  async function create() {
    const name = await askSeriesName(signal);
    if (!name) return;
    const created = await submit(endpoint, 'POST', { name });
    if (!created) return;
    notifyChange();
    if (await go(path(created.id))) flash('专栏已创建', { detail: name });
  }

  if (!current) {
    panel.append(node('p', 'ss-empty', '还没有专栏。新建后，写文章时就可以选择它。'));
    return;
  }

  const tools = node('div', 'ss-tools');
  const field = node('label', 'st-field', '当前专栏');
  const select = node('select');
  select.id = 'ss-series';
  for (const item of owned) select.add(new Option(item.name, item.id));
  select.value = current.id;
  select.addEventListener('change', () => {
    const next = select.value;
    select.value = current.id;
    go(path(next));
  });
  field.append(select);
  const actions = node('div', 'st-actions');
  const rename = button('修改名称', async () => {
    const name = await askSeriesName(signal, current.name);
    if (!name) return;
    const saved = await submit(url, 'PUT', { name, version: current.version });
    if (saved) {
      accept(saved);
      notifyChange();
      flash('专栏名称已更新', { detail: saved.name, signal });
    }
  });
  const remove = button('删除专栏', async () => {
    const count = current.articles.length;
    if (!await ask({
      title: '删除「' + current.name + '」？', tone: 'danger', icon: 'flag', signal,
      message: count ? '专栏内的 ' + count + ' 篇文章都会保留，并移出专栏。文章的发布状态和可见性保持不变。'
        : '这个专栏还没有文章。删除后无法恢复。',
      confirmLabel: '确认删除'
    })) return;
    const result = await submit(url + '?version=' + current.version, 'DELETE');
    if (result === undefined) return;
    notifyChange();
    replace(endpoint);
    if (await go(endpoint)) flash('专栏已删除', { detail: count ? count + ' 篇文章已保留' : '' });
  }, 'ss-delete');
  actions.append(rename, remove);
  tools.append(field, actions);
  const title = node('h2', 'ss-title');
  const hint = node('p', 'ss-hint');
  const list = node('ol', 'ss-list');
  list.setAttribute('aria-label', '专栏文章顺序');
  const footer = node('div', 'ss-footer');
  const status = node('span', 'ss-status');
  status.setAttribute('role', 'status');
  const reset = button('还原顺序', () => accept(current));
  const save = button('保存顺序', async () => {
    const saved = await submit(url + '/order', 'PUT', { version: current.version, articleIds: order.map(item => item.id) });
    if (saved) {
      accept(saved);
      flash('文章顺序已保存', { signal });
    }
  }, 'st-primary');
  footer.append(status, reset, save);
  panel.append(tools, title, hint, list, footer);

  function accept(saved) {
    current = saved;
    select.selectedOptions[0].textContent = current.name;
    order = current.articles.slice();
    title.replaceChildren('文章顺序', node('small', '', '共 ' + order.length + ' 篇'));
    hint.textContent = order.length ? '读者会按此顺序看到专栏中的公开文章。' : '写文章时，在「投递设置」里选择这个专栏即可加入。';
    hint.classList.toggle('ss-empty', order.length === 0);
    list.replaceChildren(...order.map(row));
    footer.hidden = order.length < 2;
    syncOrder();
  }

  function syncOrder() {
    dirty = order.some((item, i) => item.id !== current.articles[i].id);
    add.disabled = rename.disabled = remove.disabled = dirty;
    save.disabled = reset.disabled = !dirty;
    status.textContent = dirty ? '顺序尚未保存' : '';
    for (let i = 0; i < order.length; i++) {
      const row = list.children[i];
      row.querySelector('.ss-number').textContent = String(i + 1).padStart(2, '0');
      row.querySelector('.ss-up').disabled = i === 0;
      row.querySelector('.ss-down').disabled = i === order.length - 1;
    }
  }

  function move(item, to, focus) {
    const from = order.indexOf(item);
    if (from === to || from < 0 || to < 0 || to >= order.length) return;
    order.splice(from, 1);
    order.splice(to, 0, item);
    const row = list.children[from];
    list.insertBefore(row, list.children[to > from ? to + 1 : to] ?? null);
    syncOrder();
    (focus.disabled ? row.querySelector('button:enabled') : focus).focus({ preventScroll: true });
    row.scrollIntoView({ block: 'nearest' });
  }

  async function jump(item, control) {
    const field = node('label', 'st-field', '移至第几篇');
    const input = node('input');
    input.type = 'number';
    input.min = 1;
    input.max = order.length;
    input.required = input.autofocus = true;
    const from = order.indexOf(item) + 1;
    input.placeholder = '输入 1 至 ' + order.length;
    field.append(input);
    if (await ask({
      title: '调整文章位置', message: item.title || '未命名文章', signal, content: field,
      confirmLabel: '移动', canConfirm: () => input.validity.valid && input.valueAsNumber !== from
    })) move(item, input.valueAsNumber - 1, control);
  }

  function row(item) {
    const row = node('li', 'ss-row');
    row.dataset.id = item.id;
    const copy = node('div', 'ss-copy');
    const title = link(item.title || '未命名文章', '/admin/articles/' + item.id, 'sc-title-link');
    const state = stateLabel(item);
    const meta = node('span', 'ss-meta', articleTypes[item.articleType] + ' · ' + state);
    copy.append(title, meta);
    const actions = node('div', 'ss-moves');
    actions.hidden = order.length < 2;
    if (order.length > 2) actions.append(button('移至', e => jump(item, e.currentTarget)));
    for (const [offset, label, direction] of [[-1, '上移', 'up'], [1, '下移', 'down']]) {
      const control = button('', () => move(item, order.indexOf(item) + offset, control), 'ss-' + direction, 'chevron');
      control.title = label;
      control.setAttribute('aria-label', label);
      actions.append(control);
    }
    row.append(node('span', 'ss-number'), copy, actions);
    return row;
  }
  accept(current);
}
