import { action, commentRow, element, feedback, link, statusNames } from './discussion-ui.js';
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

export async function renderModeration(root, { api, go, query, signal, onDirty, onLeave }) {
  const filters = ['PENDING', 'APPROVED', 'REJECTED', 'HIDDEN', 'WITHDRAWN'];
  const requestedStatus = query.get('status');
  const status = filters.includes(requestedStatus) ? requestedStatus : 'PENDING';
  const requestedPage = Number(query.get('page'));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const pageSize = 20;
  const url = (state, number = 1) => '/admin/comments?' + new URLSearchParams({ status: state, page: number });
  const filtersBar = element('nav', null, 'rd-actions');
  filtersBar.setAttribute('aria-label', '按审核状态筛选');
  for (const value of filters) {
    const anchor = link(statusNames[value], url(value));
    if (value === status) anchor.setAttribute('aria-current', 'page');
    filtersBar.append(anchor);
  }
  const panel = element('section', null, 'st-panel rd-moderation');
  const note = feedback();
  const list = element('div');
  panel.append(element('h1', '评论审核'), filtersBar, note, list);
  let pending = 0;
  async function request(path, options) {
    if (options.method !== 'PUT') return api(path, options);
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

  async function load() {
    try {
      const data = await api('/admin/comments?' + new URLSearchParams({ status, page, pageSize }), { signal });
      if (signal.aborted) return;
      const last = Math.max(1, Math.ceil(data.total / pageSize));
      if (page > last && await go(url(status, last))) return;
      list.replaceChildren();
      if (!data.items.length) list.append(element('p', '暂无' + statusNames[status] + '评论。', 'rd-meta'));
      for (const item of data.items) {
        const row = commentRow(item);
        row.prepend(link(item.articleTitle, '/admin/articles/' + item.articleId));
        const choices = item.status === 'PENDING' ? [['APPROVED', '通过'], ['REJECTED', '驳回']]
          : item.status === 'APPROVED' ? [['HIDDEN', '隐藏']] : [];
        const actions = element('div', null, 'rd-actions');
        for (const [target, caption] of choices) {
          actions.append(action(caption, async event => {
            // 操作会重新分页，避免同一列表并发刷新后旧结果覆盖新结果。
            for (const button of list.querySelectorAll('button')) button.disabled = true;
            event.currentTarget.setAttribute('aria-busy', 'true');
            event.currentTarget.textContent = '处理中…';
            try {
              await request('/admin/comments/' + encodeURIComponent(item.id) + '/status', {
                method: 'PUT', body: { status: target }, signal
              });
              if (signal.aborted) return;
              note.textContent = '评论' + statusNames[target] + '。';
              flash(note.textContent, { tone: 'success', signal });
            } catch (error) {
              if (signal.aborted) return;
              note.textContent = error.message;
              flash(error.message, { tone: 'error', signal });
            }
            if (!signal.aborted) await load();
          }, 'st-btn'));
        }
        if (choices.length) row.append(actions);
        list.append(row);
      }
      if (last > 1 || page > last) {
        const pager = element('nav', null, 'rd-actions');
        if (page > 1) pager.append(link('上一页', url(status, page - 1)));
        pager.append(element('span', page + ' / ' + last));
        if (page < last) pager.append(link('下一页', url(status, page + 1)));
        list.append(pager);
      }
    } catch (error) {
      if (!signal.aborted) list.replaceChildren(element('p', error.message, 'st-error'), action('重试', load, 'st-btn'));
    }
  }
  await load();
}
