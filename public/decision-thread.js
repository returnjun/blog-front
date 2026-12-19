import { icon, link, node } from './catalog-elements.js';
import { button, mark, notice, pages } from './decision-ui.js';
import { showPhotos } from './decision-photos.js';

const threadSize = 8;

function byline(item, format) {
  const { author } = item;
  const meta = node('div', 'dc-byline');
  const avatar = node('span', 'dc-initial', [...author.nickname][0]);
  avatar.setAttribute('aria-hidden', 'true');
  if (author.owner) avatar.replaceChildren(icon('stamp'));
  const time = node('time', '', format.format(new Date(item.createdAt)));
  time.dateTime = item.createdAt;
  time.title = '发布时间';
  meta.append(avatar, node('strong', '', author.nickname));
  if (author.owner && author.nickname !== '站主') meta.append(node('span', 'dc-badge', '站主'));
  if (author.mine) meta.append(node('span', 'dc-badge', '我'));
  meta.append(time);
  return meta;
}

function removeButton(item, action, isDecision) {
  const title = item.author.mine ? '撤回' : '移除';
  const type = isDecision ? '这条决定' : '这条留言';
  const control = button(title, async () => {
    if (!window.confirm('确定' + title + type + '吗？' + (isDecision ? '相关留言也将不再显示。' : ''))) return;
    control.disabled = true;
    try { await action(); } finally { control.disabled = false; }
  }, 'dc-text dc-remove');
  control.setAttribute('aria-label', title + type);
  return control;
}

export function entryCard(item, ctx) {
  const { viewer, format, login, request, signal, go, page, total, size } = ctx;
  const card = node('article', 'dc-post paper-panel');
  const head = byline(item, format);
  const title = node('h3', '', item.title);
  const status = notice();
  const thread = node('section', 'dc-thread');
  thread.hidden = true;
  thread.id = 'thread-' + item.id;
  thread.setAttribute('aria-label', '给「' + item.title + '」的留言');
  const open = button('', () => {
    thread.hidden = !thread.hidden;
    open.setAttribute('aria-expanded', String(!thread.hidden));
    if (!thread.hidden && !loaded) loadComments(1);
  }, 'dc-text dc-discuss');
  open.setAttribute('aria-controls', thread.id);
  open.setAttribute('aria-expanded', 'false');
  const updateCount = count => open.replaceChildren(icon('chat'), '留言 ' + count);
  updateCount(item.commentCount);
  if (item.author.removable) head.append(removeButton(item, async () => {
    try {
      await request('/' + item.id, 'DELETE');
      if (!signal.aborted) go({ page: Math.min(page, Math.max(1, Math.ceil((total - 1) / size))) });
    } catch (error) { status.textContent = error.message; }
  }, true));
  card.append(head, title);
  if (item.detail) card.append(node('p', 'dc-detail', item.detail));
  showPhotos(card, item);
  card.append(open, status, thread);

  const endpoint = '/' + item.id + '/comments';
  const list = node('div', 'dc-messages');
  const note = notice();
  let loaded = false;
  let version = 0;
  async function loadComments(number) {
    const current = ++version;
    list.setAttribute('aria-busy', 'true');
    note.textContent = '正在读取留言…';
    try {
      const result = await request(endpoint, 'GET', null, { page: number, pageSize: threadSize });
      if (signal.aborted || current !== version) return;
      if (!result.items.length && number > 1) return loadComments(Math.max(1, Math.ceil(result.total / threadSize)));
      loaded = true;
      updateCount(result.total);
      note.textContent = '';
      list.replaceChildren();
      for (const comment of result.items) {
        const row = node('article', 'dc-message');
        const info = byline(comment, format);
        if (comment.author.removable) info.append(removeButton(comment, async () => {
          try {
            await request(endpoint + '/' + comment.id, 'DELETE');
            if (!signal.aborted) await loadComments(number);
          } catch (error) { note.textContent = error.message; }
        }, false));
        row.append(info, node('p', 'dc-detail', comment.body));
        list.append(row);
      }
      if (!result.total) list.append(node('p', 'dc-first', '还没有留言，来写第一条吧。'));
      list.append(pages(number, result.total, threadSize, loadComments));
    } catch (error) {
      if (signal.aborted || current !== version) return;
      loaded = false;
      list.replaceChildren(button('重试', () => loadComments(number)));
      note.textContent = error.message;
    } finally {
      if (current === version) list.removeAttribute('aria-busy');
    }
  }
  if (viewer) {
    const form = node('form', 'dc-reply');
    const text = node('textarea');
    text.rows = 2;
    text.maxLength = 1000;
    text.required = true;
    text.placeholder = '给' + item.author.nickname + '留句话…';
    text.setAttribute('aria-label', '留言内容');
    const submit = mark('button', 'primary', '发送留言', 'plane');
    submit.type = 'submit';
    form.append(text, submit);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled || !text.value.trim()) { text.focus(); return; }
      submit.disabled = text.readOnly = true;
      try {
        await request(endpoint, 'POST', { body: text.value });
        if (signal.aborted) return;
        text.value = '';
        await loadComments(1);
      } catch (error) {
        if (!signal.aborted) note.textContent = error.message;
      } finally { text.readOnly = submit.disabled = false; }
    });
    thread.append(form);
  } else thread.append(link('登录后留言', login('#' + thread.id), 'dc-btn'));
  thread.append(note, list);
  return card;
}
