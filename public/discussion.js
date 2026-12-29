import { api } from './api.js';
import { action, commentRow, currentReader, element, feedback, readDraft, saveDraft } from './discussion-ui.js';
import { removeAfterConfirm } from './reader-removal.js';

export async function renderDiscussion(view, article, signal, navigate) {
  const section = element('section', null, 'rd-panel rd-thread');
  section.id = 'comments';
  section.setAttribute('aria-label', '文章评论');
  const heading = element('header', null, 'rd-thread-head');
  const count = element('span', null, 'rd-meta');
  const filter = element('label', null, 'rd-only-mine');
  const onlyMine = element('input');
  onlyMine.type = 'checkbox';
  onlyMine.addEventListener('change', () => { page = 1; load(); });
  filter.append(onlyMine, '只看我的');
  filter.hidden = true;
  heading.append(element('h2', '文章评论'), count, filter);
  const note = feedback();
  const composer = element('div');
  const lists = element('div');
  section.append(heading, composer, note, lists);
  view.append(section);

  const publicPath = '/articles/' + encodeURIComponent(article.slug) + '/comments';
  const ownPath = '/reader' + publicPath;
  const pageSize = 10;
  let reader;
  let open = false;
  let page = 1;
  let generation = 0;
  let sending = false;
  const expectedAuthor = () => reader ? 'READER:' + reader.id : undefined;

  function showPublic() {
    onlyMine.checked = false;
    page = 1;
    return load();
  }

  function form() {
    if (sending) return;
    composer.replaceChildren();
    // 是否允许留言由文章决定；是否需要登录只决定提交按钮的行为。
    if (!open) {
      composer.append(element('p', '本篇已关闭新评论。', 'rd-closed'));
      return;
    }
    if (reader === undefined) return;
    const write = element('form', null, 'rd-form');
    const label = element('label', reader ? '以 ' + reader.nickname + ' 的身份留言' : '写下你的评论');
    const field = element('textarea');
    field.rows = 3;
    field.required = Boolean(reader);
    const readerId = reader?.id;
    field.value = readDraft(article.id, readerId);
    field.addEventListener('input', () => saveDraft(article.id, readerId, field.value));
    label.append(field);
    const send = element('button', reader ? '发表评论' : '登录后进行评论', 'rd-button rd-primary');
    send.type = 'submit';
    write.append(label, send);
    write.addEventListener('submit', async event => {
      event.preventDefault();
      if (sending) return;
      const draft = field.value;
      if (!reader) {
        const query = new URLSearchParams({ next: location.pathname });
        if (draft) query.set('commentDraft', article.id);
        await navigate('/reader?' + query);
        return;
      }
      if (!draft.trim()) { field.focus(); note.textContent = '请输入评论内容。'; return; }
      if ([...draft.trim()].length > 2000) {
        field.focus(); note.textContent = '评论最多 2000 字。'; return;
      }
      sending = send.disabled = true;
      field.readOnly = true;
      try {
        await api(ownPath, { method: 'POST', body: { body: draft.trim() }, signal, expectedAuthor: expectedAuthor() });
        if (signal.aborted) return;
        field.value = '';
        sending = false;
        saveDraft(article.id, readerId, '');
        note.textContent = '评论已发表。';
        await showPublic();
      } catch (error) {
        if (signal.aborted) return;
        sending = false;
        note.textContent = error.message;
        if (error.status === 401) {
          reader = null;
          await showPublic();
        } else if (error.status === 409 || error.status === 404) {
          await load();
        }
      } finally {
        sending = send.disabled = false;
        field.readOnly = false;
      }
    });
    composer.append(write);
  }

  async function withdraw(id, author) {
    try {
      await api('/reader/comments/' + encodeURIComponent(id), { method: 'DELETE', signal, expectedAuthor: author });
      if (!signal.aborted) { note.textContent = '评论已撤回。'; await load(); }
    } catch (error) {
      if (!signal.aborted) {
        note.textContent = error.message;
        if (error.status === 401) { reader = null; await showPublic(); }
        else if (error.status === 404 || error.status === 409) await load();
      }
    }
  }

  async function load() {
    const active = ++generation;
    const mine = reader && onlyMine.checked;
    try {
      const args = '?' + new URLSearchParams({ page, pageSize });
      const result = await api((mine ? ownPath : publicPath) + args, {
        signal, expectedAuthor: mine ? expectedAuthor() : undefined
      });
      if (signal.aborted || active !== generation) return;
      const last = Math.max(1, Math.ceil(result.total / pageSize));
      if (page > last) { page = last; return load(); }
      open = result.open;
      form();
      count.textContent = result.total + ' 条';
      filter.hidden = !reader;
      lists.replaceChildren();
      for (const comment of result.items) {
        const author = expectedAuthor();
        const control = author && comment.mine
          ? action('撤回', event => removeAfterConfirm(event.currentTarget, {
            label: '撤回', kind: '评论', text: comment.body, signal
          }, () => withdraw(comment.id, author)), 'rd-text-button')
          : null;
        control?.setAttribute('aria-haspopup', 'dialog');
        lists.append(commentRow(comment, control));
      }
      if (last > 1) {
        const pages = element('nav', null, 'rd-actions');
        pages.setAttribute('aria-label', '评论分页');
        if (page > 1) pages.append(action('上一页', () => { page--; load(); }));
        pages.append(element('span', page + ' / ' + last));
        if (page < last) pages.append(action('下一页', () => { page++; load(); }));
        lists.append(pages);
      }
    } catch (error) {
      if (signal.aborted || active !== generation) return;
      if (mine && (error.status === 401 || error.status === 409)) {
        if (error.status === 401) reader = null;
        else note.textContent = error.message;
        return showPublic();
      }
      composer.replaceChildren();
      count.textContent = '';
      filter.hidden = true;
      if (error.status === 404) {
        lists.replaceChildren(element('p', '这篇文章的评论暂不可见。', 'rd-meta'));
      } else lists.replaceChildren(element('p', error.message), action('重新读取评论', load));
    }
  }

  async function loadReader() {
    try {
      reader = await currentReader(signal);
      if (signal.aborted) return;
      note.replaceChildren();
    } catch (error) {
      if (signal.aborted) return;
      reader = undefined;
      note.replaceChildren(element('span', '暂时无法读取读者登录状态。 '), action('重试', loadReader, 'rd-text-button'));
    }
    await load();
  }
  await loadReader();
  if (!signal.aborted && location.hash === '#comments') {
    section.scrollIntoView({ block: 'start' });
    const field = composer.querySelector('textarea');
    if (reader && field?.value) field.focus({ preventScroll: true });
  }
}
