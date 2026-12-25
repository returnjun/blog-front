import { action, commentRow, element, feedback, link } from './discussion-ui.js';
import { ask, flash } from './studio-feedback.js';

// 评论开关独立保存，调整开关无需提交文章正文。
export function commentSetting(parent, { api, signal }) {
  const panel = element('div', null, 'sc-field rd-setting');
  const label = element('strong', '文章评论');
  const state = feedback();
  const controls = element('div');
  parent.append(panel);
  let currentKey;

  function show(id, removed, status) {
    const key = [id, removed, status].join('/');
    if (currentKey === key) return;
    currentKey = key;
    if (!id || removed) { panel.replaceChildren(); return; }
    const path = '/admin/articles/' + encodeURIComponent(id) + '/comments/settings';
    const current = () => !signal.aborted && currentKey === key;
    async function update(open) {
      controls.replaceChildren();
      state.textContent = open === undefined ? '正在读取…' : '正在保存…';
      try {
        const setting = await api(path, open === undefined ? { signal }
          : { method: 'PUT', body: { open }, signal });
        if (!current()) return;
        state.textContent = setting.open ? '已开放新留言' : '已关闭新留言';
        if (open !== undefined) flash(state.textContent, { tone: 'success', signal });
        const toggle = action(setting.open ? '关闭新留言' : '开放新留言', () => update(!setting.open), 'st-btn');
        controls.replaceChildren(toggle);
      } catch (error) {
        if (current()) {
          state.textContent = error.message;
          if (open !== undefined) flash(error.message, { tone: 'error', signal });
          controls.replaceChildren(action('重新读取', () => update(), 'st-btn'));
        }
      }
    }
    panel.replaceChildren(label, state, controls);
    update();
  }
  return { show };
}

// 邮箱只在站主明确查询时使用，公开评论与读者资料各有单独的返回结构。
function readerManagement(api, signal) {
  const panel = element('details', null, 'st-panel rd-reader-admin');
  const form = element('form', null, 'rd-form');
  const label = element('label', '读者邮箱');
  const email = element('input');
  email.type = 'email';
  email.required = true;
  email.maxLength = 254;
  email.autocomplete = 'off';
  label.append(email);
  const search = element('button', '查询读者', 'st-btn');
  search.type = 'submit';
  form.append(label, search);
  const note = feedback();
  const result = element('div');
  panel.append(element('summary', '读者管理'), form, note, result);

  function busy(value) { email.disabled = search.disabled = value; }
  email.addEventListener('input', () => {
    note.textContent = '';
    result.replaceChildren();
  });

  function show(reader) {
    const active = reader.status === 'ACTIVE';
    const state = active ? '正常' : '已停用';
    const row = element('article', null, 'rd-comment');
    const change = action(active ? '停用账号' : '恢复账号', async () => {
      if (active && !await ask({
        title: '停用读者账号？', message: '「' + reader.nickname + '」（' + reader.email + '）将退出登录，恢复账号后才能重新登录。',
        confirmLabel: '停用账号', tone: 'danger', signal
      })) return;
      if (signal.aborted || change.disabled || !change.isConnected) return;
      busy(true);
      change.disabled = true;
      change.setAttribute('aria-busy', 'true');
      change.textContent = active ? '停用中…' : '恢复中…';
      try {
        const updated = await api('/admin/readers/' + encodeURIComponent(reader.id) + '/status', {
          method: 'PUT', body: { status: active ? 'DISABLED' : 'ACTIVE' }, signal
        });
        if (!signal.aborted) {
          show(updated);
          note.textContent = active ? '读者账号已停用。' : '读者账号已恢复，可以重新登录。';
          flash(note.textContent, { tone: 'success', signal });
        }
      } catch (error) {
        if (!signal.aborted) {
          note.textContent = error.message;
          flash(error.message, { tone: 'error', signal });
          result.replaceChildren();
        }
      } finally { busy(false); }
    }, 'st-btn');
    row.append(element('strong', reader.nickname), element('p', reader.email + ' · ' + state, 'rd-meta'), change);
    result.replaceChildren(row);
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (search.disabled) return;
    busy(true);
    result.replaceChildren();
    note.textContent = '正在查询…';
    try {
      const reader = await api('/admin/readers?' + new URLSearchParams({ email: email.value.trim() }), { signal });
      if (!signal.aborted) { note.textContent = ''; show(reader); }
    } catch (error) {
      if (!signal.aborted) note.textContent = error.status === 404 ? '没有找到已验证的读者账号。' : error.message;
    } finally { busy(false); }
  });
  return panel;
}

// 升级前已打开的写作台首次进入评论页时仍按旧名称加载，同一入口只提供评论管理。
export { renderCommentManagement as renderModeration };

export async function renderCommentManagement(root, { api, go, query, signal, onDirty, onLeave }) {
  const requestedPage = Number(query.get('page'));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const pageSize = 20;
  const url = number => number === 1 ? '/admin/comments' : '/admin/comments?page=' + number;
  const panel = element('section', null, 'st-panel rd-comments-admin');
  const note = feedback();
  const list = element('div');
  panel.append(element('h1', '评论管理'), note, list);

  let pending = 0;
  async function request(path, options) {
    if (!options.method || options.method === 'GET') return api(path, options);
    pending++;
    try { return await api(path, options); }
    finally { pending--; }
  }
  onDirty(() => pending > 0);
  onLeave(() => {
    if (!pending) return true;
    flash('正在提交修改，请稍后再离开。', { tone: 'info', signal });
    return false;
  });
  root.replaceChildren(panel, readerManagement(request, signal));

  async function remove(item, trigger) {
    if (!await ask({
      title: '删除这条评论？',
      message: '将删除「' + item.nickname + '」在《' + item.articleTitle + '》下的评论。',
      confirmLabel: '删除评论', tone: 'danger', signal
    })) return;
    if (signal.aborted || trigger.disabled || !trigger.isConnected) return;
    for (const button of list.querySelectorAll('button')) button.disabled = true;
    trigger.setAttribute('aria-busy', 'true');
    trigger.textContent = '删除中…';
    try {
      await request('/admin/comments/' + encodeURIComponent(item.id), { method: 'DELETE', signal });
      if (signal.aborted) return;
      note.textContent = '评论已删除。';
      flash(note.textContent, { signal });
    } catch (error) {
      if (signal.aborted) return;
      note.textContent = error.message;
      flash(error.message, { tone: 'error', signal });
    }
    await load();
  }

  async function load() {
    try {
      const data = await api('/admin/comments?' + new URLSearchParams({ page, pageSize }), { signal });
      if (signal.aborted) return;
      const last = Math.max(1, Math.ceil(data.total / pageSize));
      if (page > last && await go(url(last))) return;
      list.replaceChildren();
      if (!data.items.length) list.append(element('p', '暂无评论。', 'rd-meta'));
      for (const item of data.items) {
        const del = action('删除', event => remove(item, event.currentTarget), 'st-btn rd-delete');
        const row = commentRow(item);
        const source = element('div', null, 'rd-actions rd-comment-source');
        source.append(link(item.articleTitle, '/admin/articles/' + item.articleId), del);
        row.prepend(source);
        list.append(row);
      }
      if (last > 1 || page > last) {
        const pager = element('nav', null, 'rd-actions');
        pager.setAttribute('aria-label', '评论分页');
        if (page > 1) pager.append(link('上一页', url(page - 1)));
        pager.append(element('span', page + ' / ' + last));
        if (page < last) pager.append(link('下一页', url(page + 1)));
        list.append(pager);
      }
    } catch (error) {
      if (!signal.aborted) list.replaceChildren(element('p', error.message, 'st-error'), action('重试', load, 'st-btn'));
    }
  }
  await load();
}
