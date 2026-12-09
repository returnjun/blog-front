import { splitMediaMarkdown, formatMediaMarkdown, safeMediaInsertion } from './article-markdown.js';

function element(tag, className) {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

function fit(area) {
  if (!area.clientWidth) return;
  area.style.height = 'auto';
  area.style.height = area.scrollHeight + 'px';
}

function mediaElement(kind, src, alt) {
  const node = document.createElement(kind === 'video' ? 'video' : 'img');
  if (kind === 'video') {
    node.controls = true;
    node.playsInline = true;
    node.preload = 'metadata';
    node.setAttribute('aria-label', alt || '正文视频');
  } else {
    node.alt = alt || '';
    node.draggable = false;
  }
  node.src = src;
  return node;
}

// 原生文本框的文件 drop 不会跨浏览器更新 selectionStart。用相同排版的文本
// 镜像命中鼠标下的那个字符，换行、中文和自动折行仍然跟实际输入位置一致。
function droppedOffset(area, x, y) {
  if (!area.value) return 0;
  const mirror = document.createElement('div');
  const bounds = area.getBoundingClientRect();
  const computed = getComputedStyle(area);
  for (const prop of ['font', 'lineHeight', 'letterSpacing', 'wordSpacing', 'padding', 'border',
    'textAlign', 'tabSize', 'direction', 'textIndent', 'wordBreak']) {
    mirror.style[prop] = computed[prop];
  }
  Object.assign(mirror.style, {
    position: 'fixed', left: bounds.left + 'px', top: bounds.top + 'px',
    width: bounds.width + 'px', height: bounds.height + 'px', boxSizing: 'border-box',
    whiteSpace: 'pre-wrap', overflowWrap: 'break-word', overflow: 'hidden',
    opacity: '0', zIndex: '2147483647'
  });
  const content = document.createTextNode(area.value + '\u200b');
  mirror.append(content);
  document.body.append(mirror);
  try {
    mirror.scrollTop = area.scrollTop;
    const point = document.caretPositionFromPoint?.(x, y);
    if (point?.offsetNode === content) return Math.min(point.offset, area.value.length);
    const range = document.caretRangeFromPoint?.(x, y);
    if (range?.startContainer === content) return Math.min(range.startOffset, area.value.length);
    return y < bounds.top + bounds.height / 2 ? 0 : area.value.length;
  } finally {
    mirror.remove();
  }
}

/** 每个媒体卡之间是一段可直接编辑的原始 Markdown。只有作者改过的卡片需要重新序列化。 */
export function createInlineMediaEditor(source, { uploadFile, signal, onError, onBusyChange }) {
  const editor = element('div', 'im-editor');
  editor.setAttribute('role', 'group');
  editor.setAttribute('aria-label', '图文写作');
  const parts = new WeakMap();
  const uploading = new Set();
  const failures = [];
  let lastText, readOnly = false;

  function frozen() { return readOnly || source.readOnly || source.matches(':disabled') || signal.aborted; }
  function plainText(node) {
    const { prefix, suffix } = parts.get(node);
    return prefix + node.value + suffix;
  }
  function missingBreaks(text, leading, count) {
    const existing = (leading ? text.match(/^\n*/) : text.match(/\n*$/))[0].length;
    return '\n'.repeat(Math.max(0, count - existing));
  }
  function raw(node) {
    const part = parts.get(node);
    if (!part.text) return part.raw;
    let value = plainText(node);
    const previous = node.previousElementSibling, next = node.nextElementSibling;
    // 旧图片可能只以单换行与相邻文字相连。仅在加上图注期间补足 figure 段落空行；
    // 作者清空图注后可精确回到原 Markdown，原有刻意留下的空行也不会丢失。
    if (parts.get(previous)?.converted && (value || next)) value = missingBreaks(value, true, 2) + value;
    if (parts.get(next)?.converted && (value || previous)) value += missingBreaks(value, false, 2);
    return value;
  }
  function markdown() { return Array.from(editor.children, raw).join(''); }
  function changed() {
    const value = markdown();
    if (source.value === value) return;
    source.value = value;
    source.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function focusText(area, position = 0) {
    lastText = area;
    area.focus({ preventScroll: true });
    area.setSelectionRange(position, position);
  }

  function textPart(value = '', prefix = '', suffix = '') {
    const area = element('textarea', 'im-text');
    area.rows = 1;
    area.setAttribute('aria-label', '正文段落');
    area.placeholder = '写下正文，也可以粘贴截图或拖入图片…';
    area.readOnly = readOnly;
    area.value = value;
    parts.set(area, { text: true, prefix, suffix });
    area.addEventListener('focus', () => { lastText = area; });
    area.addEventListener('input', () => {
      // 原文末尾可能紧挨着媒体，首次接着写时为新段补上 Markdown 空行。
      if (area.value) {
        if (area.previousElementSibling) separate(area.previousElementSibling);
        if (area.nextElementSibling) separate(area.nextElementSibling);
      }
      fit(area);
      changed();
    });
    return area;
  }

  function separate(card) {
    const part = parts.get(card);
    if (part.text || part.pending) return;
    const count = part.marked ? 2 : 1;
    const left = card.previousElementSibling, right = card.nextElementSibling;
    if (left && (plainText(left) || left.previousElementSibling)) {
      parts.get(left).suffix += missingBreaks(plainText(left), false, count);
    }
    if (right && (plainText(right) || right.nextElementSibling)) {
      parts.get(right).prefix = missingBreaks(plainText(right), true, count) + parts.get(right).prefix;
    }
  }

  function position() {
    const area = lastText?.parentNode === editor ? lastText : editor.lastElementChild;
    return { area, start: area.selectionStart, end: area.selectionEnd };
  }
  function splitAt({ area, start, end }, cards) {
    // 列表、代码块、表格内部不能直接塞入顶层 figure，收束到该结构末尾再插入。
    ({ start, end } = safeMediaInsertion(area.value, start, end));
    const previous = parts.get(area);
    const left = textPart(area.value.slice(0, start), previous.prefix);
    const replaced = area.value.slice(start, end);
    previous.prefix = '';
    area.value = area.value.slice(end);
    area.before(left);
    cards.forEach((card, index) => {
      if (index) area.before(textPart());
      area.before(card);
    });
    fit(left);
    fit(area);
    focusText(area);
    return replaced;
  }
  function removeCard(card, replacement = '', restoreFocus = true) {
    const left = card.previousElementSibling, right = card.nextElementSibling;
    const before = left.value + parts.get(left).suffix + replacement + parts.get(right).prefix;
    // 上传失败时作者可能已在占位两侧继续修改；合并文本框要保留光标和仍选中的文字。
    const active = document.activeElement;
    const area = active === left || active === right ? active : null;
    const base = active === right ? before.length : 0;
    const start = area ? base + area.selectionStart : left.value.length;
    const end = area ? base + area.selectionEnd : start;
    const direction = area?.selectionDirection || 'none';
    parts.get(right).prefix = parts.get(left).prefix;
    right.value = before + right.value;
    if (lastText === left) lastText = right;
    left.remove();
    card.remove();
    fit(right);
    if (restoreFocus) {
      lastText = right;
      right.focus({ preventScroll: true });
      right.setSelectionRange(start, end, direction);
    }
    changed();
  }
  function continueAfter(card) {
    const next = card.nextElementSibling;
    const part = parts.get(next);
    part.prefix = missingBreaks(part.prefix, true, 2) + part.prefix;
    if (next.value && !next.value.startsWith('\n')) next.value = '\n\n' + next.value;
    else if (next.nextElementSibling) part.suffix += missingBreaks(part.suffix, false, 2);
    fit(next);
    focusText(next);
    changed();
  }
  function cardPart(data) {
    const card = element('figure', 'im-card' + (data.pending ? ' im-pending' : ''));
    const caption = element('input', 'im-caption');
    caption.type = 'text';
    caption.value = data.caption || '';
    caption.readOnly = readOnly;
    caption.placeholder = data.kind === 'video' ? '写一句视频说明…' : '写一句图注…';
    caption.setAttribute('aria-label', data.kind === 'video' ? '视频说明' : '图片图注');
    const remove = element('button', 'im-remove');
    remove.type = 'button';
    remove.textContent = '移除';
    remove.disabled = readOnly;
    remove.setAttribute('aria-label', '从正文移除这段媒体');
    remove.hidden = !!data.pending;
    remove.addEventListener('click', () => { if (!frozen()) removeCard(card); });
    const box = element('figcaption', 'im-caption-row');
    box.append(caption, remove);
    parts.set(card, data);
    card.append(mediaElement(data.kind, data.src, data.alt), box);
    if (data.pending) {
      const status = element('span', 'im-upload-state');
      status.textContent = '正在上传…';
      status.setAttribute('role', 'status');
      card.append(status);
    }
    caption.addEventListener('input', () => {
      if (data.pending) return;
      data.converted = !data.marked && caption.value !== data.caption;
      data.raw = caption.value === data.caption ? data.originalRaw
        : formatMediaMarkdown({ ...data, caption: caption.value });
      changed();
    });
    caption.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 || frozen()) return;
      event.preventDefault();
      continueAfter(card);
    });
    return card;
  }

  function sync() {
    if (uploading.size) return;
    if (editor.childElementCount && markdown() === source.value) {
      editor.querySelectorAll('.im-text').forEach(fit);
      return;
    }
    const nodes = [];
    let pendingText = '';
    for (const part of splitMediaMarkdown(source.value)) {
      if (part.kind === 'text') { pendingText += part.raw; continue; }
      nodes.push(displayText(pendingText, nodes.length > 0, true));
      nodes.push(cardPart({ ...part, originalRaw: part.raw }));
      pendingText = '';
    }
    nodes.push(displayText(pendingText, nodes.length > 0, false));
    editor.replaceChildren(...nodes);
    lastText = nodes[0];
    editor.querySelectorAll('.im-text').forEach(fit);
  }
  // 编辑区省去媒体前后的排版空行，原来的分隔符仍随原文保存。
  function displayText(rawText, afterCard, beforeCard) {
    const prefix = afterCard ? rawText.match(/^\n{0,2}/)[0] : '';
    const rest = rawText.slice(prefix.length);
    const suffix = beforeCard ? rest.match(/\n{0,2}$/)[0] : '';
    return textPart(rest.slice(0, rest.length - suffix.length), prefix, suffix);
  }
  function insertKnown(at, media) {
    if (frozen() || at.area.parentNode !== editor) return;
    const src = '/media/' + media.id;
    const alt = media.name.replace(/[\r\n]+/g, ' ');
    if (!media.mime?.startsWith('image/') && media.mime !== 'video/mp4') {
      const escaped = alt.replace(/[\\[\]]/g, '\\$&');
      at.area.setRangeText('[' + escaped + '](' + src + ')', at.start, at.end, 'end');
      at.area.focus();
      at.area.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    const data = { marked: true, kind: media.mime === 'video/mp4' ? 'video' : 'image', src, alt, caption: '' };
    data.raw = data.originalRaw = formatMediaMarkdown(data);
    const card = cardPart(data);
    splitAt(at, [card]);
    separate(card);
    changed();
  }
  function captureInsert() {
    const at = position();
    return media => insertKnown(at, media);
  }

  // 占位卡只持有本地预览；文件上传完成前，草稿中仍然保留原选区文字。
  async function insertFiles(files, at = position()) {
    const batch = Array.from(files);
    if (!batch.length || frozen() || at.area.parentNode !== editor) return;
    const cards = batch.map(file => {
      const kind = file.type === 'video/mp4' || /\.mp4$/i.test(file.name) ? 'video' : 'image';
      return cardPart({ pending: true, raw: '', kind, src: URL.createObjectURL(file), alt: file.name, caption: '' });
    });
    const wasIdle = !uploading.size;
    cards.forEach(card => uploading.add(card));
    if (wasIdle) onBusyChange(true);
    const selected = splitAt(at, cards);
    parts.get(cards[0]).raw = selected;
    for (const [i, card] of cards.entries()) {
      const part = parts.get(card);
      if (signal.aborted) break;
      try {
        const media = await uploadFile(batch[i]);
        if (signal.aborted) break;
        URL.revokeObjectURL(part.src);
        part.kind = media.mime === 'video/mp4' ? 'video' : 'image';
        part.src = '/media/' + media.id;
        part.alt = media.name;
        part.pending = false;
        part.marked = true;
        part.caption = card.querySelector('.im-caption').value;
        part.raw = part.originalRaw = formatMediaMarkdown(part);
        card.firstElementChild.replaceWith(mediaElement(part.kind, part.src, part.alt));
        card.querySelector('.im-upload-state').remove();
        card.querySelector('.im-remove').hidden = false;
        card.classList.remove('im-pending');
        separate(card);
        changed();
      } catch (error) {
        if (signal.aborted) break;
        URL.revokeObjectURL(part.src);
        const next = card.nextElementSibling;
        const refocus = card.contains(document.activeElement) || document.activeElement === next ||
          document.activeElement === card.previousElementSibling;
        removeCard(card, part.raw, refocus);
        failures.push('「' + batch[i].name + '」' + error.message);
      } finally {
        uploading.delete(card);
      }
    }
    if (!signal.aborted && !uploading.size) {
      onBusyChange(false);
      // 后续成功图片会派发 input，待整批落位后再告知哪些文件需要重试。
      if (failures.length) onError(failures.splice(0).join(' '));
    }
  }
  function dropPosition(event) {
    const area = event.target.closest('.im-text');
    if (area) {
      const offset = droppedOffset(area, event.clientX, event.clientY);
      return { area, start: offset, end: offset };
    }
    const card = event.target.closest('.im-card');
    if (card) {
      const rect = card.getBoundingClientRect();
      const after = event.clientY >= rect.top + rect.height / 2;
      const where = after ? card.nextElementSibling : card.previousElementSibling;
      const offset = after ? 0 : where.value.length;
      return { area: where, start: offset, end: offset };
    }
    return nearestText(event.clientY);
  }
  function nearestText(y) {
    const areas = editor.querySelectorAll('.im-text');
    const where = Array.from(areas).find(area => area.getBoundingClientRect().bottom >= y) || areas[areas.length - 1];
    const offset = y <= where.getBoundingClientRect().top ? 0 : where.value.length;
    return { area: where, start: offset, end: offset };
  }
  editor.addEventListener('click', event => {
    if (event.target !== editor || frozen()) return;
    const at = nearestText(event.clientY);
    focusText(at.area, at.start);
  });
  editor.addEventListener('paste', event => {
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const files = clipboard.files.length ? clipboard.files
      : Array.from(clipboard.items).filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(Boolean);
    if (!files.length) return;
    event.preventDefault();
    if (frozen()) return;
    const area = event.target.closest('.im-text');
    const afterCard = event.target.closest('.im-card')?.nextElementSibling;
    const at = area ? { area, start: area.selectionStart, end: area.selectionEnd }
      : afterCard ? { area: afterCard, start: 0, end: 0 } : position();
    void insertFiles(files, at);
  });
  editor.addEventListener('dragover', event => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = frozen() ? 'none' : 'copy';
    if (!frozen()) editor.classList.add('im-dragover');
  });
  editor.addEventListener('dragleave', event => {
    if (!editor.contains(event.relatedTarget)) editor.classList.remove('im-dragover');
  });
  editor.addEventListener('drop', event => {
    editor.classList.remove('im-dragover');
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    if (!frozen()) void insertFiles(event.dataTransfer.files, dropPosition(event));
  });
  function setReadOnly(value) {
    readOnly = value;
    editor.querySelectorAll('input, textarea').forEach(node => { node.readOnly = value; });
    editor.querySelectorAll('button').forEach(node => { node.disabled = value; });
  }
  let width = 0;
  const observer = new ResizeObserver(() => {
    if (editor.clientWidth === width) return;
    width = editor.clientWidth;
    editor.querySelectorAll('.im-text').forEach(fit);
  });
  observer.observe(editor);
  signal.addEventListener('abort', () => {
    observer.disconnect();
    for (const card of uploading) URL.revokeObjectURL(parts.get(card).src);
    uploading.clear();
  }, { once: true });
  sync();
  return {
    element: editor, sync, setReadOnly, insertFiles, captureInsert,
    focus() { (lastText?.parentNode === editor ? lastText : editor.firstElementChild).focus(); }
  };
}
