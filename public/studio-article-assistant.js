import { action, element as el } from './discussion-ui.js';
import { articleTypes } from './studio-article-shelves.js';
import { compareLines, shanghaiDate } from './studio-article-diff.js';

const names = { create_draft: '新建草稿', update_article: '修改文章', update_article_metadata: '修改文章信息',
  change_visibility: '修改可见性', insert_image: '插入配图', restore_article: '恢复历史版本' };
const visibility = { PUBLIC: '公开', PRIVATE: '私密' };
const states = { PUBLISHED: '已发布', DRAFT: '草稿', OFFLINE: '已下线' };
const primary = 'st-btn st-primary';
const base = '/admin/ai/';
const hint = text => el('p', text, 'ae-hint');
const button = (text, handle, style = 'st-btn') => action(text, handle, style);
const editLink = id => {
  const a = el('a', '打开编辑器', 'st-text-link');
  a.href = '/admin/articles/' + id;
  return a;
};
function line(...children) {
  const row = el('div', null, 'ae-row');
  row.append(...children);
  return row;
}
function validImage(id, label) {
  const photo = el('img');
  photo.src = '/media/' + id;
  photo.loading = 'lazy';
  photo.alt = label;
  return photo;
}

// 旧会话可能仍有待确认的改稿。保留原记录的查看、保存与放弃，不再创建新提案。
export function historicalReviews({ api, signal, icon, notify, received }) {
  const modal = el('dialog', null, 'ae-dialog');
  modal.setAttribute('aria-labelledby', 'ae-heading');
  const head = el('header');
  const heading = el('h2');
  heading.id = 'ae-heading';
  const close = button('', () => modal.close(), 'st-btn ae-close');
  close.append(icon('close'));
  close.setAttribute('aria-label', '关闭改稿');
  head.append(heading, close);
  const main = el('div', null, 'ae-main');
  const error = el('p', '', 'ae-error');
  error.setAttribute('role', 'alert');
  const foot = el('footer');
  modal.append(head, main, error, foot);
  let generation = 0, applying = false;
  const request = (path, options) => api(path, { signal, ...options });
  const post = (path, body) => request(path, { method: 'POST', body });
  const active = token => token === generation && !signal.aborted && modal.open;
  function screen(title, symbol = 'edit') {
    const token = ++generation;
    heading.replaceChildren(icon(symbol), el('span', title));
    main.replaceChildren();
    main.scrollTop = 0;
    foot.replaceChildren();
    error.textContent = '';
    if (!modal.open) modal.showModal();
    return token;
  }
  const failed = e => {
    if (e.status === 401) modal.close();
    else error.textContent = e.message || '暂时无法读取，请重试。';
  };
  function exclusive(value) {
    applying = value;
    close.disabled = value;
    main.inert = foot.inert = value;
  }
  modal.addEventListener('cancel', e => { if (applying) e.preventDefault(); });
  modal.addEventListener('close', () => { generation++; main.replaceChildren(); foot.replaceChildren(); });
  signal.addEventListener('abort', () => modal.close(), { once: true });
  async function inspect(ticket) {
    const token = screen('核对改稿');
    main.append(hint('正在核对当前版本…'));
    try {
      const proposal = await request(base + 'reviews/' + ticket.id);
      const changedSeries = (proposal.before?.seriesId ?? null) !== (proposal.after.seriesId ?? null);
      const series = changedSeries && active(token) ? await request('/admin/series').catch(() => []) : [];
      if (active(token)) review(proposal, series);
    } catch (e) {
      if (!active(token)) return;
      main.replaceChildren(hint('这份改稿暂时无法保存。'));
      failed(e);
      if (ticket.articleId) foot.append(editLink(ticket.articleId));
      foot.append(button('关闭', () => modal.close()));
    }
  }
  function review({ticket, before, after, status, expose}, series) {
    screen(names[ticket.operation] + ' · 核对改动','file');
    const label = before ? states[status] + ' · 版本 ' + ticket.version + ' · ' + before.slug : '将存入草稿箱 · 仅站主可见';
    const summary = el('section', null, 'ae-target');
    summary.append(el('strong', after.title || '未命名草稿'), hint(label));
    main.append(summary);
    const fields = { title:'标题', summary:'摘要', articleType:'类型', seriesId:'所属专栏', tags:'标签',
      visibility:'可见性', contentDate:'记录日期', publishedAt:'发布日期（北京时间）', coverMediaId:'封面编号', featuredRank:'精选排名' };
    const format = (key,v) => {
      if (v == null) return '未设置';
      if (key === 'publishedAt') return shanghaiDate(v);
      if (key === 'visibility') return visibility[v];
      if (key === 'articleType') return articleTypes[v];
      if (key === 'seriesId') return series.find(item => item.id === v)?.name || '专栏 #' + v;
      if (Array.isArray(v)) return v.join('、') || '无';
      return String(v) || '空';
    };
    for (const [key, name] of Object.entries(fields)) {
      if (JSON.stringify(before?.[key]) === JSON.stringify(after[key]) || (!before && after[key] == null)) continue;
      const change = el('div', null, 'ae-change');
      change.append(el('strong',name));
      if (before) change.append(el('del',format(key, before[key])), el('span','→'));
      change.append(el('ins',format(key, after[key])));
      main.append(change);
    }
    const bodyChanged = before?.bodyMarkdown !== after.bodyMarkdown;
    main.append(hint(bodyChanged ? '正文对照 · − 删除　+ 新增' : '正文未改动'));
    if (bodyChanged) {
      const diff = el('div', null, 'ae-diff');
      for (const block of compareLines(before?.bodyMarkdown,after.bodyMarkdown)) {
        const same = block.kind === 'same';
        const row = el('div', null, 'ae-' + block.kind);
        row.append(el('b', same ? ' ' : block.kind === 'added' ? '+' : '−'), el('span', block.lines.join('\n') || ' '));
        if (same && (block.lines.length > 4 || row.textContent.length > 420)) {
          const rest = el('details');
          rest.append(el('summary', '展开未修改的 ' + block.lines.length + ' 行'), row);
          diff.append(rest);
        } else diff.append(row);
      }
      main.append(diff);
      const images = text => new Map(Array.from((text || '').matchAll(/!\[([^\]\n]*)\]\(\/media\/(\d+)(?:#image)?\)/g),
        match => [match[2], match[1]]));
      const previous = images(before?.bodyMarkdown);
      const added = [...images(after.bodyMarkdown)].filter(([id]) => !previous.has(id));
      if (added.length) {
        const gallery = el('div', null, 'ae-images');
        for (const [id, alt] of added) {
          const figure = el('figure', null, 'ae-image');
          figure.append(validImage(id, alt), el('figcaption', (alt || '配图') + ' · #' + id));
          gallery.append(figure);
        }
        main.append(gallery);
      }
    }
    const isPublic = status === 'PUBLISHED' && after.visibility === 'PUBLIC';
    if (isPublic) main.append(hint('保存后，访客即可在原文章地址看到新版。'));
    if (before?.visibility === 'PUBLIC' && after.visibility === 'PRIVATE') main.append(hint('文章将仅站主可见，原来已公开的媒体文件不会自动变为私密。'));
    let approval;
    if (expose.length) {
      const consent = el('div', null, 'ae-expose');
      for (const m of expose) consent.append(line(el('span', '#' + m.id + ' · ' + m.name)));
      approval = el('input');
      approval.type = 'checkbox';
      const text = el('label');
      text.append(approval, el('span','同意公开以上文件，访客将能通过文件地址访问。'));
      consent.append(text);
      main.append(consent);
    }
    const confirm = button(before ? '确认保存' : '确认存为草稿', () => finish(true), primary);
    if (approval) approval.addEventListener('change', () => { error.textContent = ''; });
    async function finish(apply) {
      if (applying) return;
      if (apply && approval && !approval.checked) { error.textContent = '请先确认公开列出的文件。'; approval.focus(); return; }
      exclusive(true);
      const path = base + 'reviews/' + ticket.id;
      try {
        const result = await (apply ? post(path + '/apply', { version: ticket.version,
          publicMedia: expose.map(m => m.id) }) : request(path,{ method:'DELETE' }));
        if (signal.aborted) return;
        received(result);
        if (!apply) { modal.close(); notify('已放弃这次改稿'); return; }
        screen(before ? '修改已保存' : '已存入草稿箱');
        main.append(el('strong', after.title || '未命名草稿'), hint('版本 ' + result.version + ' · ' +
          (isPublic ? '已更新原文，保留原网址。' : states[status] + ' · ' + visibility[after.visibility])));
        foot.append(editLink(result.articleId),button('完成', () => modal.close(),primary));
      } catch (e) { failed(e); }
      finally { exclusive(false); }
    }
    foot.append(button('放弃改稿', () => finish(false), 'st-btn ae-discard'), button('稍后处理', () => modal.close()), confirm);
  }
  function card(ticket) {
    const block = el('div', null, 'ae-ticket');
    const status = { PENDING: '待确认', APPLIED: '已保存', DISMISSED: '已放弃或过期' }[ticket.state];
    const title = el('span');
    title.append(el('strong', names[ticket.operation]), el('small', status + (ticket.articleId ? ' · 文章 #' + ticket.articleId + ' · 版本 ' + ticket.version : '')));
    block.append(icon('file'), title);
    if (ticket.state === 'PENDING') block.append(button('核对改稿', () => inspect(ticket), primary));
    if (ticket.state === 'APPLIED') block.append(editLink(ticket.articleId));
    return block;
  }
  return { modal, card, busy: () => applying };
}
