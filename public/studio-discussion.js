import { action, commentRow, element, feedback, link, statusNames } from './discussion-ui.js';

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
      state.textContent = '正在读取…';
      try {
        const setting = await api(path, open === undefined ? { signal }
          : { method: 'PUT', body: { open }, signal });
        if (!current()) return;
        state.textContent = setting.open ? '已开放新留言' : '已关闭新留言';
        const toggle = action(setting.open ? '关闭新留言' : '开放新留言', () => update(!setting.open), 'st-btn');
        controls.replaceChildren(toggle);
      } catch (error) {
        if (current()) {
          state.textContent = error.message;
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
      if (active && !window.confirm('停用 ' + reader.nickname + '（' + reader.email + '）？该读者将被退出登录。')) return;
      busy(true);
      change.disabled = true;
      try {
        const updated = await api('/admin/readers/' + encodeURIComponent(reader.id) + '/status', {
          method: 'PUT', body: { status: active ? 'DISABLED' : 'ACTIVE' }, signal
        });
        if (!signal.aborted) {
          show(updated);
          note.textContent = active ? '读者账号已停用。' : '读者账号已恢复，可以重新登录。';
        }
      } catch (error) {
        if (!signal.aborted) { note.textContent = error.message; result.replaceChildren(); }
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

export async function renderModeration(root, { api, go, query, signal }) {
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
  root.replaceChildren(panel, readerManagement(api, signal));

  async function load() {
    try {
      const data = await api('/admin/comments?' + new URLSearchParams({ status, page, pageSize }), { signal });
      if (signal.aborted) return;
      const last = Math.max(1, Math.ceil(data.total / pageSize));
      if (page > last) { await go(url(status, last)); return; }
      list.replaceChildren();
      if (!data.items.length) list.append(element('p', '暂无' + statusNames[status] + '评论。', 'rd-meta'));
      for (const item of data.items) {
        const row = commentRow(item);
        row.prepend(link(item.articleTitle, '/admin/articles/' + item.articleId));
        const choices = item.status === 'PENDING' ? [['APPROVED', '通过'], ['REJECTED', '驳回']]
          : item.status === 'APPROVED' ? [['HIDDEN', '隐藏']] : [];
        const actions = element('div', null, 'rd-actions');
        for (const [target, caption] of choices) {
          actions.append(action(caption, async () => {
            for (const button of actions.children) button.disabled = true;
            try {
              await api('/admin/comments/' + encodeURIComponent(item.id) + '/status', {
                method: 'PUT', body: { status: target }, signal
              });
              if (!signal.aborted) note.textContent = '操作已保存。';
            } catch (error) {
              if (!signal.aborted) note.textContent = error.message;
            }
            if (!signal.aborted) await load();
          }, 'st-btn'));
        }
        if (choices.length) row.append(actions);
        list.append(row);
      }
      if (last > 1) {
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
