import { renderArticleLetter } from './article-presentation.js';

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function editorPosition(fallback) {
  const active = document.activeElement;
  const field = active && active !== document.body ? active : fallback;
  const select = (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement)
    && typeof field.selectionStart === 'number'
    ? [field.selectionStart, field.selectionEnd, field.selectionDirection] : null;
  const { scrollTop, scrollLeft } = field;
  const { scrollX, scrollY } = window;
  return () => {
    const target = field.isConnected ? field : fallback;
    if (!target.isConnected) return;
    target.focus({ preventScroll: true });
    if (target === field) {
      if (select) field.setSelectionRange(...select);
      field.scrollTop = scrollTop;
      field.scrollLeft = scrollLeft;
    }
    window.scrollTo({ top: scrollY, left: scrollX, behavior: 'instant' });
  };
}

// The list loads the saved article on demand, while the editor supplies its current unsaved text.
export function articlePreviewButton({ signal, readArticle, readSettings, onOpenChange, fromList = false }) {
  const trigger = node('button', 'st-btn sc-preview-open', fromList ? '浏览' : '预览整篇');
  trigger.type = 'button';
  trigger.setAttribute('aria-haspopup', 'dialog');
  let current;
  // A pointer click ordinarily focuses the button before "click", losing the active editor selection.
  trigger.addEventListener('pointerdown', event => {
    if (!fromList && event.button === 0) event.preventDefault();
  });
  trigger.addEventListener('click', async () => {
    if (signal.aborted || current) return;
    const restorePosition = editorPosition(trigger);
    const viewRequest = new AbortController();
    const dialog = node('dialog', 'sc-article-preview');
    const header = node('header', 'sc-article-preview-bar');
    const tools = node('div', 'wrap sc-article-preview-tools');
    const title = node('strong', '', fromList ? '浏览文章' : '整篇预览');
    title.id = 'sc-article-preview-label';
    dialog.setAttribute('aria-labelledby', title.id);
    const back = node('button', 'st-btn', fromList ? '返回列表' : '返回编辑');
    back.type = 'button';
    back.autofocus = true;
    tools.append(title, back);
    header.append(tools);
    const reader = node('div', 'sc-article-preview-reader');
    reader.tabIndex = 0;
    reader.setAttribute('role', 'region');
    reader.setAttribute('aria-label', '文章阅读区');
    const page = node('div', 'wrap cat-page');
    page.dataset.section = 'articles';
    const status = node('p', 'cat-loading', '正在排版…');
    status.setAttribute('role', 'status');
    page.append(status);
    reader.append(page);
    dialog.append(header, reader);
    current = dialog;
    onOpenChange?.(true);
    function dismiss() {
      if (dialog.open) dialog.close();
    }
    function cleanup() {
      viewRequest.abort();
      signal.removeEventListener('abort', dismiss);
      dialog.remove();
      current = null;
      if (!signal.aborted) {
        restorePosition();
        onOpenChange?.(false);
      }
    }
    signal.addEventListener('abort', dismiss, { once: true });
    dialog.addEventListener('close', cleanup, { once: true });
    back.addEventListener('click', dismiss);
    document.body.append(dialog);
    dialog.showModal();
    try {
      const article = await readArticle(viewRequest.signal);
      if (!dialog.open || viewRequest.signal.aborted) return;
      const settings = article.publishedAt ? await readSettings(viewRequest.signal).catch(() => null) : null;
      if (!dialog.open || viewRequest.signal.aborted) return;
      const letter = await renderArticleLetter(article, { settings, preview: true, about: article.slug === 'about' });
      if (dialog.open && !viewRequest.signal.aborted) page.replaceChildren(letter);
    } catch (error) {
      if (error.status === 401) dismiss();
      else if (dialog.open && !viewRequest.signal.aborted)
        status.textContent = fromList ? '暂时无法读取文章，请返回列表后重试。' : '暂时无法显示预览，请返回编辑后重试。';
    }
  });
  return trigger;
}
