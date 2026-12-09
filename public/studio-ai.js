import { action, element, feedback } from './discussion-ui.js';
import MarkdownIt from './vendor/markdown-it/markdown-it.mjs';
import { discardUpload, downloadPath, enableFileDrop, fileLimits, fileSize, uploadFile, validateFiles } from './studio-ai-files.js';
import { modelDisplay, modelRequestFields, restoreDraftModel } from './studio-ai-model-choice.js';
import { completedRequest, matches, payloadFor, processing, recoverableTask, submitPath, taskPath, taskSummary } from './studio-ai-tasks.js';

const conversationsPath = '/admin/ai/conversations';
const memoryDrafts = new Map();
const blankDraft = () => ({ content: '', articleType: 'TECH', images: [], attachments: [], pending: null, modelOverride: '' });

function readDraft(key) {
  if (memoryDrafts.has(key)) return memoryDrafts.get(key);
  try { return JSON.parse(sessionStorage.getItem(key)) || blankDraft(); }
  catch { return blankDraft(); }
}

function saveDraft(key, value) {
  if (value) memoryDrafts.set(key, value);
  else memoryDrafts.delete(key);
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch { /* In this tab, the in-memory draft still survives page navigation. */ }
}

function imagePreview(id, name) {
  const a = element('a', null, 'ai-preview');
  a.href = '/media/' + encodeURIComponent(id);
  a.target = '_blank';
  a.rel = 'noopener';
  const image = element('img');
  image.src = a.href;
  image.alt = name || '图片 ' + id;
  image.loading = 'lazy';
  a.append(image);
  return a;
}

function originalImage(id, name) {
  const download = element('a', '下载原图', 'ai-original');
  download.href = '/media/' + encodeURIComponent(id);
  download.download = name || '';
  download.setAttribute('aria-label', '下载原图 ' + (name || id));
  return download;
}

function makeRequestId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // getRandomValues is also available over a local network's HTTP connection.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false });
markdown.renderer.rules.image = (tokens, i) => markdown.utils.escapeHtml(tokens[i].content || '图片');
markdown.renderer.rules.link_open = (tokens, i, options, env, renderer) => {
  tokens[i].attrSet('rel', 'noopener noreferrer');
  tokens[i].attrSet('target', '_blank');
  return renderer.renderToken(tokens, i, options);
};

const icons = {
  history: 'M3 11a9 9 0 1 1 2.8 7.1 M3 5v6h6 M12 7v5l3 2',
  close: 'M6 6l12 12 M18 6 6 18',
  edit: 'M12 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7 M16 4l4 4 M10 18l-4 1 1-4L18 4a2.1 2.1 0 0 1 3 3z',
  plus: 'M12 5v14 M5 12h14', send: 'M21 3 3 10l7 3 3 7z M10 13 21 3',
  file: 'M6 3h8l4 4v14H6z M14 3v5h4 M9 13h6 M9 16h5'
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'ai-icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', icons[name]);
  svg.append(path);
  return svg;
}
function iconButton(name, caption, handler, cls) {
  const button = action('', handler, cls + ' ai-icon-button');
  button.append(icon(name));
  button.setAttribute('aria-label', caption);
  button.title = caption;
  return button;
}

function fileCard(file) {
  const link = element('a', null, 'ai-file-card');
  link.href = downloadPath(file.id);
  link.download = file.name;
  link.setAttribute('aria-label', '下载 ' + file.name);
  link.title = '下载 ' + file.name;
  const words = element('span', null, 'ai-file-copy');
  words.append(element('strong', file.name), element('small', fileSize(file.size) + ' · 下载'));
  link.append(icon('file'), words);
  return link;
}

function modelPicker(api, signal, choose) {
  let effectiveModel = '', lastUsedModel = null, available = [], draft = {}, latestLoad = 0;
  let loading = false, catalogueError = '';
  const root = element('div', null, 'ai-model-picker');
  const trigger = action('', () => popup.hidden ? open() : close(true), 'ai-model-trigger');
  const prefix = element('span', '', 'ai-model-prefix');
  const label = element('span', '', 'ai-model-label');
  const caret = element('span', '', 'ai-model-caret');
  caret.setAttribute('aria-hidden', 'true');
  trigger.append(prefix, label, caret);
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', 'ai-model-dialog');
  const popup = element('div', null, 'ai-model-dialog');
  popup.id = 'ai-model-dialog';
  popup.hidden = true;
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-label', '选择模型');
  const search = element('input', null, 'ai-model-search');
  search.type = 'search';
  search.placeholder = '搜索模型';
  search.setAttribute('aria-label', '搜索模型');
  search.autocomplete = 'off';
  const list = element('div', null, 'ai-model-list');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', '可选模型');
  const status = element('p', null, 'ai-model-status');
  status.setAttribute('role', 'status');
  const reload = action('刷新列表', () => load(), 'ai-model-reload');
  const footer = element('div', null, 'ai-model-footer');
  footer.append(element('small', '部分模型不支持对话、看图或发布。'), reload);
  popup.append(search, list, status, footer);
  root.append(trigger, popup);

  function updateLabel() {
    const display = modelDisplay(draft, effectiveModel);
    prefix.textContent = display.prefix;
    label.textContent = display.name;
    trigger.dataset.selection = display.kind;
    const caption = '选择模型，当前：' + (display.kind === 'manual' ? '' : display.prefix + ' · ') + display.name;
    trigger.title = caption;
    trigger.setAttribute('aria-label', caption);
  }
  function renderOptions() {
    const selected = draft.modelOverride || '';
    const term = search.value.trim().toLowerCase();
    const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.model : undefined;
    const options = [];
    const ids = ['', ...available];
    if (selected && !available.includes(selected)) ids.push(selected);
    for (const id of ids) {
      const name = id || '跟随上次使用' + (effectiveModel ? ' · ' + effectiveModel : '');
      if (term && !name.toLowerCase().includes(term)) continue;
      const option = action(name, () => {
        choose(id);
        close(true);
      }, 'ai-model-option');
      option.dataset.model = id;
      option.title = name;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(id === selected));
      option.tabIndex = -1;
      options.push(option);
    }
    list.replaceChildren(...options);
    const active = options.find(o => o.dataset.model === focusedId) || options.find(o => o.dataset.model === selected) || options[0];
    if (active) active.tabIndex = 0;
    if (focusedId !== undefined) (active || search).focus({ preventScroll: true });
    status.textContent = loading ? '正在读取模型…' : catalogueError || (!options.length ? '没有匹配的模型。'
      : selected && !available.includes(selected) ? '本次选择的模型不在当前列表中，可重新选择。'
      : !term && !selected && effectiveModel && !lastUsedModel ? '还没有成功使用的记录，将使用配置的默认模型。'
      : !term && !selected && lastUsedModel && lastUsedModel !== effectiveModel ? '上次成功使用的 ' + lastUsedModel + ' 当前不可用，将使用 ' + effectiveModel + '。' : '');
    status.hidden = !status.textContent;
    reload.disabled = loading;
    reload.textContent = loading ? '读取中…' : '刷新列表';
  }
  function close(restoreFocus = false) {
    if (popup.hidden) return;
    popup.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }
  function open() {
    search.value = '';
    renderOptions();
    popup.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    search.focus({ preventScroll: true });
    void load();
  }
  async function load() {
    if (signal.aborted) return;
    const generation = ++latestLoad;
    loading = true; catalogueError = '';
    if (!popup.hidden) renderOptions();
    try {
      const result = await api('/admin/ai/models', { signal });
      if (signal.aborted || generation !== latestLoad) return;
      if (typeof result?.effectiveModel !== 'string' || !result.effectiveModel || !Array.isArray(result.models))
        throw new Error('模型列表格式有误。');
      effectiveModel = result.effectiveModel;
      lastUsedModel = result.lastUsedModel || null;
      available = [...new Set(result.models.filter(id => typeof id === 'string' && id.length))];
    } catch (error) {
      if (!signal.aborted && generation === latestLoad) {
        catalogueError = error.message || '暂时无法读取模型列表。';
        effectiveModel = '';
      }
    } finally {
      if (!signal.aborted && generation === latestLoad) {
        loading = false;
        updateLabel();
        if (!popup.hidden) renderOptions();
      }
    }
  }
  function sync(value, locked) {
    draft = value;
    trigger.disabled = locked;
    if (locked) close();
    updateLabel();
  }
  function focusOption(item) {
    if (!item) return;
    for (const other of list.children) other.tabIndex = other === item ? 0 : -1;
    item.focus();
  }
  search.addEventListener('input', renderOptions);
  search.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); focusOption(e.key === 'ArrowDown' ? list.firstElementChild : list.lastElementChild);
    }
  });
  list.addEventListener('keydown', e => {
    const option = e.target.closest('[role=option]');
    if (!option) return;
    const next = { ArrowDown: option.nextElementSibling || list.firstElementChild,
      ArrowUp: option.previousElementSibling || list.lastElementChild, Home: list.firstElementChild, End: list.lastElementChild };
    if (next[e.key]) { e.preventDefault(); focusOption(next[e.key]); }
  });
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.isComposing && !popup.hidden) { e.preventDefault(); close(true); }
  });
  root.addEventListener('focusout', e => { if (e.relatedTarget && !root.contains(e.relatedTarget)) close(); });
  document.addEventListener('pointerdown', e => { if (!root.contains(e.target)) close(); }, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void load();
  }, { signal });
  return { root, sync, load };
}

export async function renderAiStudio(root, { api, signal, query, replace, onDirty, onLeave }, ownerId) {
  const titles = await api(conversationsPath, { signal });
  if (signal.aborted) return;
  let detail = null;
  const key = (id = detail?.id) => 'studio.ai.draft.' + ownerId + '.' + (id ?? 'new');
  function composerDraft(id) {
    const saved = readDraft(key(id));
    // Previously saved drafts and their original image-only retry requests remain usable.
    if (!Array.isArray(saved.attachments)) saved.attachments = [];
    return restoreDraftModel(saved);
  }
  let draft = composerDraft();
  let operation = '';
  let composing = false;
  let compositionEnded = -Infinity;
  let missingSelection = false;
  let viewVersion = 0, timer, pollVersion = 0, listVersion = 0, pollFailures = 0;
  let observed = null, pollError = '';
  const posting = new Set();
  const unsitedKey = 'studio.ai.unconfirmed.' + ownerId;
  function unsited() {
    const rows = readDraft(unsitedKey);
    return Array.isArray(rows) ? rows : [];
  }
  const receiptId = source => source?.receiptId || source?.pending?.requestId;
  function keepUnsited(source) {
    const id = receiptId(source);
    if (!id) return;
    const rest = unsited().filter(d => receiptId(d) !== id);
    if (source.pending || source.content?.trim() || source.images?.length || source.attachments?.length)
      rest.push({ ...source, receiptId: id });
    saveDraft(unsitedKey, rest.length ? rest : null);
  }
  function forgetUnsited(requestId) {
    const next = unsited().filter(d => d.pending?.requestId !== requestId && receiptId(d) !== requestId);
    saveDraft(unsitedKey, next.length ? next : null);
  }
  const narrow = matchMedia('(max-width: 760px)');
  const persist = () => !detail && draft.receiptId ? keepUnsited(draft) : saveDraft(key(), draft);
  const mode = () => draft.pending?.action || draft.mode || 'CHAT';

  const pageHead = element('header', null, 'ai-page-head');
  const pageTitle = element('div', null, 'sc-heading-name');
  const mark = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  mark.setAttribute('class', 'sc-icon');
  mark.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(mark.namespaceURI, 'use');
  use.setAttribute('href', '/icons.svg#chat');
  mark.append(use);
  pageTitle.append(mark, element('h1', '对话'));
  pageHead.append(pageTitle, element('p', '查找旧文、聊聊想法，也可以把对话写成文章。'));
  const shell = element('div', null, 'ai-layout');
  const aside = element('aside', null, 'ai-sidebar');
  aside.id = 'ai-sidebar';
  aside.setAttribute('role', 'dialog');
  aside.setAttribute('aria-labelledby', 'ai-history-heading');
  aside.hidden = true;
  const sideHead = element('header', null, 'ai-sidebar-head');
  const historyTitle = element('h2', '最近对话');
  historyTitle.id = 'ai-history-heading';
  const close = iconButton('close', '关闭最近对话', () => setHistory(false), 'ai-collapse');
  sideHead.append(historyTitle, close);
  const newButton = action('', newConversation, 'ai-new');
  newButton.append(icon('edit'), element('span', '新对话'));
  const list = element('nav', null, 'ai-sessions');
  list.setAttribute('aria-label', '最近对话');
  const emptyHistory = element('p', '还没有聊过的内容。', 'ai-history-empty');
  aside.append(sideHead, list, emptyHistory);
  const scrim = action('', () => setHistory(false), 'ai-scrim');
  scrim.setAttribute('aria-hidden', 'true');
  scrim.tabIndex = -1;
  scrim.hidden = true;
  const panel = element('section', null, 'ai-thread');
  panel.setAttribute('aria-label', '对话内容');
  const topbar = element('header', null, 'ai-topbar');
  const topActions = element('div', null, 'ai-topbar-actions');
  const menu = action('', () => setHistory(aside.hidden), 'ai-menu ai-history-trigger');
  menu.append(icon('history'), element('span', '最近对话'));
  menu.setAttribute('aria-haspopup', 'dialog');
  menu.setAttribute('aria-controls', aside.id);
  topActions.append(menu, newButton);
  const modes = element('div', null, 'ai-modes');
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', '当前模式');
  for (const [value, caption] of [['CHAT', '对话'], ['PUBLISH', '发布']]) {
    const button = action(caption, () => {
      if (operation || draft.pending) return;
      draft.mode = value;
      persist(); controls();
      input.focus({ preventScroll: true });
    }, 'ai-mode');
    button.dataset.mode = value.toLowerCase();
    modes.append(button);
  }
  const models = modelPicker(api, signal, id => {
    if (operation || draft.pending) return;
    draft.modelOverride = id;
    persist(); controls();
  });
  topbar.append(topActions, modes, models.root);
  const conversation = element('div', null, 'ai-conversation');
  const welcome = element('div', null, 'ai-welcome');
  const art = element('span', null, 'ai-welcome-art stamp-art');
  art.setAttribute('aria-hidden', 'true');
  art.append(element('i'));
  const welcomeTitle = element('h2', '今天有什么新鲜事？');
  welcome.append(art, welcomeTitle);
  const transcript = element('div', null, 'ai-messages');
  transcript.setAttribute('role', 'log');
  transcript.setAttribute('aria-label', '对话记录');
  transcript.setAttribute('aria-live', 'polite');
  conversation.append(welcome, transcript);
  const composeArea = element('div', null, 'ai-compose-area');
  const publishNote = element('p', '', 'ai-publish-note');
  const composer = element('form', null, 'ai-composer');
  composer.setAttribute('aria-label', '写消息');
  const tray = element('div', null, 'ai-images ai-attachments');
  tray.setAttribute('aria-label', '待发送附件');
  const input = element('textarea', null, 'ai-input');
  input.setAttribute('aria-label', '消息');
  input.maxLength = 12000;
  input.rows = 1;
  const bar = element('div', null, 'ai-composer-bar');
  const files = element('input');
  files.type = 'file';
  files.multiple = true;
  files.hidden = true;
  const attach = iconButton('plus', '添加附件', () => files.click(), 'ai-attach');
  attach.append(element('span', '添加附件'));
  attach.title = '选择图片或文件，也可以拖到对话窗口。' + fileLimits;
  const dropHint = element('small', '也可拖入文件', 'ai-drop-hint');
  const typeLabel = element('label', null, 'ai-type');
  const type = element('select');
  type.setAttribute('aria-label', '文章类型');
  for (const [value, label] of [['TECH', '技术'], ['LIFE', '生活'], ['DIARY', '日记']]) type.add(new Option(label, value));
  typeLabel.append(type);
  const sendButton = element('button', null, 'ai-send');
  sendButton.type = 'submit';
  const sendText = element('span', '发送');
  sendButton.append(sendText, icon('send'));
  bar.append(attach, files, dropHint, typeLabel, sendButton);
  composer.append(tray, input, bar);
  const recovery = element('div', null, 'ai-recovery');
  const hint = element('span', null, 'ai-pending');
  const retry = action('重试原请求', () => retryCurrent(), 'ai-text-button');
  const revise = action('修改后再发', () => editFailed(currentTask()), 'ai-text-button');
  const recheck = action('刷新任务状态', () => checkTask(), 'ai-text-button');
  recovery.setAttribute('aria-label', '后台任务状态');
  hint.setAttribute('role', 'status');
  recovery.append(hint, retry, revise, recheck);
  const note = feedback();
  note.className = 'ai-notice';
  composeArea.append(publishNote, composer, recovery, note);
  panel.append(topbar, conversation, composeArea);
  const dropPrompt = element('div', null, 'ai-drop-prompt');
  dropPrompt.hidden = true;
  dropPrompt.append(icon('file'), element('strong', '松开以添加附件'), element('span', fileLimits));
  shell.append(aside, scrim, panel, dropPrompt);
  root.replaceChildren(pageHead, shell);
  onDirty(() => operation === 'upload');
  onLeave(() => operation !== 'upload' || window.confirm('附件还在上传。离开将中断剩余上传，已上传的附件会保留。'));

  const busy = () => Boolean(operation || draft.pending || processing(detail?.latestTask) || processing(observed) || missingSelection || posting.has(currentTask()?.requestId));
  const items = () => [...draft.images, ...draft.attachments];
  const canSend = () => Boolean(draft.content.trim() || draft.images.length || draft.attachments.length);
  enableFileDrop(root, {
    signal, locked: busy, highlight: shown => { dropPrompt.hidden = !shown; },
    choose: addFiles, reject: message => notice(message, true)
  });

  function notice(message, error = false) {
    note.classList.toggle('st-error', error);
    note.textContent = message;
    note.hidden = !message;
  }
  function setHistory(open) {
    const wasOpen = !aside.hidden;
    aside.hidden = scrim.hidden = !open;
    shell.dataset.navOpen = String(open);
    menu.setAttribute('aria-expanded', String(open));
    if (open) {
      void refreshTitles();
      const current = list.querySelector('button[aria-current]:not(:disabled)');
      (current || close).focus({ preventScroll: true });
      current?.scrollIntoView({ block: 'nearest' });
    } else if (wasOpen) menu.focus({ preventScroll: true });
  }
  document.addEventListener('pointerdown', event => {
    if (!aside.hidden && !aside.contains(event.target) && !menu.contains(event.target) && event.target !== scrim) setHistory(false);
  }, { signal });
  aside.addEventListener('keydown', event => {
    if (aside.hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); setHistory(false); return; }
    if (event.key !== 'Tab') return;
    const choices = [...aside.querySelectorAll('button:not(:disabled), a[href]')];
    const [first] = choices, last = choices.at(-1);
    if (document.activeElement === (event.shiftKey ? first : last)) {
      event.preventDefault(); (event.shiftKey ? last : first).focus();
    }
  });
  function resizeInput() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 168) + 'px';
  }
  function controls() {
    const locked = busy();
    models.sync(draft, locked);
    const publish = mode() === 'PUBLISH';
    shell.dataset.mode = publish ? 'publish' : 'chat';
    for (const button of modes.children) {
      button.disabled = locked;
      button.setAttribute('aria-pressed', String(button.dataset.mode === shell.dataset.mode));
    }
    newButton.hidden = !detail && !draft.pending && !draft.receiptId;
    newButton.disabled = operation === 'upload';
    for (const button of list.children) button.disabled = operation === 'upload';
    for (const button of tray.querySelectorAll('button')) button.disabled = locked;
    for (const button of transcript.querySelectorAll('[data-reuse]')) {
      button.disabled = locked || draft[button.dataset.collection].some(item => String(item.id) === button.dataset.reuse);
    }
    for (const block of transcript.querySelectorAll('.ai-historic-task')) {
      for (const button of block.querySelectorAll('button')) button.disabled = locked || posting.has(block.dataset.requestId);
    }
    input.disabled = type.disabled = files.disabled = attach.disabled = locked;
    sendButton.disabled = locked || !canSend();
    sendButton.setAttribute('aria-label', publish ? '发布文章' : '发送消息');
    sendButton.title = publish ? '发布文章' : '发送消息';
    sendText.textContent = publish ? '发布文章' : '发送';
    typeLabel.hidden = !publish;
    input.placeholder = publish ? '写下文章主题或大意…' : '发消息…';
    welcomeTitle.textContent = publish ? '这次想写点什么？' : '今天有什么新鲜事？';
    publishNote.hidden = !publish;
    publishNote.textContent = draft.images.length ? '生成的文章和本次所选图片将公开发布到博客。' : '生成的文章将公开发布到博客。';
    if (draft.attachments.length) publishNote.textContent += '附件原件保持私有，文章可能引用其中的内容。';
    const task = currentTask();
    const state = task?.state || (draft.pending ? (posting.has(draft.pending.requestId) ? 'SUBMITTING' : draft.pending.missing ? 'MISSING' : 'VERIFYING') : '');
    recovery.dataset.state = state;
    recovery.hidden = !state;
    hint.textContent = taskSummary(state, task?.action || draft.pending?.action, task?.error) + (pollError ? ' ' + pollError : '');
    retry.hidden = revise.hidden = state !== 'FAILED' && state !== 'MISSING';
    retry.disabled = revise.disabled = Boolean(operation || posting.has(task?.requestId || draft.pending?.requestId));
    recheck.hidden = !['QUEUED','RUNNING','VERIFYING','MISSING'].includes(state) && !pollError;
  }
  function drawList() {
    list.replaceChildren();
    const local = unsited();
    emptyHistory.hidden = Boolean(titles.length || local.length);
    for (const source of local) {
      const button = action((source.pending ? '待确认 · ' : '草稿 · ') + (source.content?.trim().slice(0, 32) || '附件消息'), () => openUnsited(source), 'ai-session');
      list.append(button);
    }
    for (const row of titles) {
      const title = row.title || '新对话';
      const button = action(title, () => openConversation(row.id), 'ai-session');
      button.title = title;
      if (String(row.id) === String(detail?.id)) button.setAttribute('aria-current', 'page');
      list.append(button);
    }
  }
  function updateListEntry(value) {
    const index = titles.findIndex(row => String(row.id) === String(value.id));
    if (index >= 0) titles.splice(index, 1);
    titles.unshift({ id: value.id, title: value.title, updatedAt: value.updatedAt });
  }
  async function removeItem(collection, item) {
    if (busy()) return;
    const source = draft;
    draft[collection] = draft[collection].filter(row => row.id !== item.id);
    persist(); drawAttachments(); controls(); notice('');
    if (collection === 'attachments' && item.staged) {
      // A previous send may already have bound the file. Its history copy must stay downloadable.
      try { await discardUpload(api, signal, item.id); }
      catch (error) { if (!signal.aborted && source === draft && ![404, 409].includes(error.status)) notice('已从消息移除，暂未能清理服务器上的临时文件。', true); }
    }
  }
  function drawAttachments() {
    tray.replaceChildren();
    if (draft.pending) return;
    for (const collection of ['images', 'attachments']) {
      for (const item of draft[collection]) {
        const photo = collection === 'images';
        const group = element('div', null, photo ? 'ai-image' : 'ai-file');
        const remove = action('移除', () => removeItem(collection, item), 'ai-text-button');
        remove.setAttribute('aria-label', '移除' + (item.name || '图片 ' + item.id));
        const actions = element('div', null, 'ai-attachment-actions');
        if (photo) actions.append(originalImage(item.id, item.name));
        actions.append(remove);
        group.append(photo ? imagePreview(item.id, item.name) : fileCard(item), actions);
        tray.append(group);
      }
    }
  }
  function messageRow(message, local = false) {
    const mine = message.role === 'user';
    const row = element('article', null, 'ai-message ' + (mine ? 'ai-user' : 'ai-assistant'));
    const author = element('strong', mine ? '你' : '助手', 'ai-author');
    if (!mine && message.model) author.append(element('span', message.model, 'ai-message-model'));
    row.append(author);
    if (local) row.dataset.pending = 'true';
    if (message.content) {
      const body = element('div', null, 'ai-content' + (mine ? '' : ' ai-markdown'));
      if (mine) body.textContent = message.content;
      else body.innerHTML = markdown.render(message.content);
      row.append(body);
    }
    if (message.mediaIds?.length || message.attachments?.length) {
      const group = element('div', null, 'ai-images ai-attachments');
      const media = (message.mediaIds || []).map(id => ({ id }));
      for (const [collection, records] of [['images', media], ['attachments', message.attachments || []]]) for (const record of records) {
        const photo = collection === 'images';
        const item = element('div', null, photo ? 'ai-image' : 'ai-file');
        item.append(photo ? imagePreview(record.id) : fileCard(record));
        const actions = element('div', null, 'ai-attachment-actions');
        if (photo) actions.append(originalImage(record.id));
        if (!local) {
          const reuse = action('用于本次', () => photo ? reuseImage(record.id) : reuseFile(record), 'ai-text-button');
          reuse.dataset.reuse = String(record.id);
          reuse.dataset.collection = collection;
          actions.append(reuse);
        }
        if (actions.childElementCount) item.append(actions);
        group.append(item);
      }
      row.append(group);
    }
    if (message.articleSlug) {
      const published = element('a', '查看已发布文章', 'st-text-link');
      published.href = '/articles/' + encodeURIComponent(message.articleSlug);
      published.target = '_blank'; published.rel = 'noopener';
      row.append(published);
    }
    const previous = mine && (detail?.failedTasks || []).find(t => matches(t, message));
    if (previous && !matches(previous, currentTask())) {
      const block = element('div', null, 'ai-historic-task');
      block.dataset.state = 'FAILED';
      block.dataset.requestId = previous.requestId;
      block.append(element('span', taskSummary('FAILED', previous.action, previous.error)));
      const again = action('重试此任务', () => retryTask(previous), 'ai-text-button');
      const edit = action('编辑这条消息', () => editFailed(previous), 'ai-text-button');
      block.append(again, edit); row.append(block);
    }
    return row;
  }
  function drawHistory() {
    const records = detail?.messages || [];
    const nodes = records.map(message => messageRow(message));
    if (draft.pending) {
      const mediaIds = draft.images.map(image => image.id);
      const duplicate = records.some(entry => entry.role === 'user' && matches(entry, draft.pending));
      if (!duplicate) nodes.push(messageRow({ role: 'user', content: draft.content.trim(), mediaIds, attachments: draft.attachments }, true));
    }
    const empty = nodes.length === 0;
    shell.dataset.empty = String(empty);
    welcome.hidden = !empty;
    transcript.hidden = empty;
    transcript.replaceChildren(...nodes);
    conversation.scrollTop = conversation.scrollHeight;
  }
  function update() {
    input.value = draft.pending ? '' : draft.content;
    type.value = draft.articleType;
    drawList(); drawHistory(); drawAttachments(); controls(); resizeInput();
  }
  function newConversation() {
    if (operation === 'upload') return;
    resetView();
    const blank = composerDraft(null);
    if (blank.pending) { keepUnsited(blank); saveDraft(key(null), null); }
    detail = null;
    missingSelection = false;
    draft = composerDraft();
    replace('/admin/ai');
    setHistory(false); notice(''); update(); void models.load();
    input.focus({ preventScroll: true });
  }
  async function openConversation(id) {
    if (operation === 'upload') return;
    setHistory(false);
    void models.load();
    const version = resetView();
    operation = 'load';
    controls(); notice('正在读取对话…');
    try {
      const result = await api(conversationsPath + '/' + encodeURIComponent(id), { signal });
      if (signal.aborted || version !== viewVersion) return;
      missingSelection = false;
      detail = result;
      draft = composerDraft();
      replace('/admin/ai?conversation=' + encodeURIComponent(id));
      notice(''); restoreReceipt(); update();
    } catch (error) {
      if (!signal.aborted && version === viewVersion) {
        missingSelection = !detail;
        notice(error.message + ' ', true);
        note.append(action('重新读取', () => openConversation(id), 'ai-text-button'));
      }
    } finally { if (!signal.aborted && version === viewVersion) { operation = ''; controls(); } }
  }
  function reuseFile(file) {
    if (busy() || draft.attachments.some(item => item.id === file.id)) return;
    try {
      validateFiles([...items(), file]);
      draft.attachments.push({ ...file, staged: false });
      persist(); drawAttachments(); controls(); notice('');
    } catch (error) { notice(error.message, true); }
  }
  async function reuseImage(id) {
    if (busy() || draft.images.some(image => image.id === id)) return;
    operation = 'upload'; controls();
    try {
      const head = await fetch('/media/' + encodeURIComponent(id), { method: 'HEAD', credentials: 'same-origin', signal });
      if (!head.ok) throw new Error('无法读取此图片，请从本机重新选择。');
      const image = { id, name: '图片 ' + id, size: Number(head.headers.get('Content-Length')) || 0 };
      validateFiles([...items(), image]);
      if (!signal.aborted) { draft.images.push(image); persist(); drawAttachments(); notice(''); }
    } catch (error) { if (!signal.aborted) notice(error.message, true); }
    finally { operation = ''; controls(); }
  }
  async function addFiles(chosen) {
    if (!chosen.length || busy()) return;
    operation = 'upload'; controls();
    let uploaded = 0;
    try {
      validateFiles([...items(), ...chosen]);
      for (const file of chosen) {
        notice('正在上传 ' + file.name + '…');
        const { collection, item } = await uploadFile(api, signal, file);
        if (signal.aborted) return;
        draft[collection].push(item);
        uploaded++;
        persist(); drawAttachments(); controls();
      }
      notice('');
    } catch (error) { if (!signal.aborted) notice((uploaded ? '已保留前 ' + uploaded + ' 个附件。' : '') + error.message, true); }
    finally { operation = ''; controls(); }
  }
  files.addEventListener('change', () => {
    const chosen = [...files.files];
    files.value = '';
    void addFiles(chosen);
  });
  input.addEventListener('input', () => { draft.content = input.value; persist(); controls(); resizeInput(); });
  type.addEventListener('change', () => { draft.articleType = type.value; persist(); });
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; compositionEnded = performance.now(); });
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || composing || event.keyCode === 229 ||
        performance.now() - compositionEnded < 40) return;
    event.preventDefault();
    if (!event.repeat) send();
  });
  composer.addEventListener('submit', event => { event.preventDefault(); if (!composing) send(); });

  function currentTask() {
    if (draft.pending) return matches(observed, draft.pending) ? observed : recoverableTask(detail, draft.pending.requestId);
    const task = observed || detail?.latestTask;
    return task?.state === 'FAILED' && draft.editingTask === task.requestId ? null : task;
  }
  function resetView() {
    clearTimeout(timer); pollVersion++; pollFailures = 0; observed = null; pollError = ''; operation = '';
    return ++viewVersion;
  }
  function later(ms) {
    clearTimeout(timer);
    if (!signal.aborted) timer = setTimeout(checkTask, ms);
  }
  async function refreshTitles() {
    const version = ++listVersion;
    try {
      const rows = await api(conversationsPath, { signal });
      if (!signal.aborted && version === listVersion) { titles.splice(0, titles.length, ...rows); drawList(); controls(); }
    } catch { /* A failed list refresh should not discard the current conversation. */ }
  }
  function openUnsited(source) {
    if (operation === 'upload') return;
    resetView();
    const blank = composerDraft(null);
    if (blank.pending) { keepUnsited(blank); saveDraft(key(null), null); }
    detail = null; missingSelection = false; draft = { ...source, receiptId: receiptId(source) };
    persist(); replace('/admin/ai?receipt=' + encodeURIComponent(draft.receiptId)); setHistory(false); notice(''); update();
    if (draft.pending) later(0);
  }
  function clearFinished() {
    if (!draft.pending) return;
    forgetUnsited(draft.pending.requestId);
    draft = { ...blankDraft(), mode: draft.pending.action || draft.mode, articleType: draft.articleType };
    persist(); void models.load();
  }
  function restoreReceipt() {
    if (completedRequest(detail, draft.pending)) clearFinished();
    observed = recoverableTask(detail, draft.pending?.requestId);
    if (matches(observed, draft.pending) && observed.state === 'DONE') clearFinished();
    if (draft.pending || processing(observed)) later(0);
  }
  // A submit may finish after switching conversations or leaving this view. Bind only its own receipt.
  function bindNew(task, source) {
    if (!source?.pending) return;
    const request = source.pending;
    const saved = composerDraft(task.conversationId);
    if ((!saved.pending && !saved.content?.trim() && !saved.images.length && !saved.attachments.length) || matches(saved.pending, request))
      saveDraft(key(task.conversationId), { ...source, receiptId: undefined });
    if (matches(composerDraft(null).pending, request)) saveDraft(key(null), null);
    forgetUnsited(request.requestId);
  }
  async function paintTask(task, source) {
    if (signal.aborted || operation === 'load') return;
    if (!detail && matches(draft.pending, task)) {
      detail = { id: task.conversationId, title: source?.content?.trim().slice(0, 60) || '新对话', messages: [], failedTasks: [] };
      delete draft.receiptId;
      replace('/admin/ai?conversation=' + encodeURIComponent(task.conversationId));
      updateListEntry(detail); drawList();
    }
    if (detail?.id !== task.conversationId) return;
    const version = viewVersion, revision = ++pollVersion;
    observed = task; pollError = ''; pollFailures = 0;
    if (draft.pending && matches(draft.pending, task)) { delete draft.pending.missing; persist(); }
    const lacksUser = !detail.messages.some(m => m.role === 'user' && matches(m, task));
    const terminal = task.state === 'DONE' || task.state === 'FAILED';
    if (processing(task)) detail.latestTask = task;
    controls();
    if (lacksUser || terminal) {
      try {
        const loaded = await api(conversationsPath + '/' + encodeURIComponent(task.conversationId), { signal });
        if (signal.aborted || version !== viewVersion || revision !== pollVersion || detail?.id !== task.conversationId) return;
        detail = loaded;
        if (completedRequest(detail, draft.pending) || (task.state === 'DONE' && matches(task, draft.pending))) clearFinished();
        if (!draft.pending) observed = detail.latestTask;
        updateListEntry(detail); update();
      } catch (error) {
        if (!signal.aborted && version === viewVersion && revision === pollVersion) {
          pollError = '暂时无法读取对话记录，将继续核对。'; controls(); later(4500);
        }
        return;
      }
    }
    if (version === viewVersion && (processing(observed) || processing(detail.latestTask))) later(1800);
  }
  async function checkTask() {
    clearTimeout(timer);
    const pending = draft.pending, task = currentTask(), request = pending || task;
    if (!request || signal.aborted || posting.has(request.requestId)) return;
    const version = viewVersion, revision = ++pollVersion, current = draft, id = detail?.id;
    try {
      const found = await api(taskPath(id, request.requestId), { signal });
      if (signal.aborted || viewVersion !== version || revision !== pollVersion) return;
      if (!id) bindNew(found, current);
      await paintTask(found, current);
    } catch (error) {
      if (signal.aborted || viewVersion !== version || revision !== pollVersion) return;
      if (error.status === 404 && pending) {
        if (completedRequest(detail, pending)) { clearFinished(); observed = detail?.latestTask; }
        else { pending.missing = true; observed = null; persist(); }
        pollError = ''; update();
      } else {
        pollError = '暂时无法确认任务状态，将继续核对。'; controls();
        if (error.status !== 401 && error.status !== 403) later(Math.min(15000, 2000 * 2 ** Math.min(++pollFailures, 3)));
      }
    }
  }
  async function send() {
    if (busy() || !canSend()) return;
    draft.pending = { requestId: makeRequestId(), action: mode(), afterId: detail?.messages.at(-1)?.id || 0,
      ...modelRequestFields(draft.modelOverride) };
    delete draft.editingTask; observed = null; persist();
    await submitCurrent();
  }
  async function submitCurrent() {
    const source = draft, request = source.pending, id = detail?.id ?? null;
    if (!request || posting.has(request.requestId)) return;
    delete request.missing;
    if (id == null) keepUnsited(source);
    const path = submitPath(id);
    posting.add(request.requestId); persist(); notice(''); update();
    try {
      // Submission is a short atomic acceptance request. Changing studio routes must not abort it.
      const task = await api(path, { method: 'POST', body: payloadFor(source) });
      if (id == null) bindNew(task, source);
      posting.delete(request.requestId);
      if (!signal.aborted) { void refreshTitles(); await paintTask(task, source); }
    } catch (error) {
      posting.delete(request.requestId);
      const same = !signal.aborted && matches(draft.pending, request);
      if ([400, 401, 403, 413, 422].includes(error.status)) {
        if (id == null && source.receiptId) {
          source.pending = null; keepUnsited(source);
        } else if (matches(composerDraft(id).pending, request)) {
          source.pending = null; saveDraft(key(id), source);
        }
        if (id == null && !source.receiptId) forgetUnsited(request.requestId);
        if (same) { draft.pending = null; observed = null; notice(error.message, true); update(); }
      } else if (same) {
        pollError = '没有收到受理回执，正在向服务器确认。'; controls(); later(0);
      }
    } finally { posting.delete(request.requestId); if (!signal.aborted) controls(); }
  }
  async function retryTask(task) {
    if (!task || task.state !== 'FAILED' || operation || processing(detail?.latestTask) || posting.has(task.requestId)) return;
    if (draft.pending && !matches(draft.pending, task)) return;
    const version = viewVersion;
    posting.add(task.requestId); notice('正在提交重试…'); controls();
    try {
      const result = await api(taskPath(task.conversationId, task.requestId) + '/retry',
        { method: 'POST', body: { attempt: task.attempt } });
      posting.delete(task.requestId);
      if (!signal.aborted && version === viewVersion) {
        delete draft.editingTask; notice(''); await paintTask(result, draft);
      }
    } catch (error) {
      if (!signal.aborted && version === viewVersion) {
        observed = task; notice('未能确认这次重试。' + error.message, true); later(0);
      }
    } finally { posting.delete(task.requestId); if (!signal.aborted) controls(); }
  }
  function retryCurrent() {
    const task = currentTask();
    if (task?.state === 'FAILED') { void retryTask(task); return; }
    if (draft.pending?.missing && !operation) void submitCurrent();
  }
  async function editFailed(task) {
    if (operation || processing(detail?.latestTask) || (task ? task.state !== 'FAILED' || posting.has(task.requestId) : !draft.pending?.missing)) return;
    const pending = draft.pending;
    if (pending && (!task || matches(pending, task))) {
      if (!task && pending.action === 'PUBLISH' && !window.confirm('服务器尚未找到原发布任务。请先核对历史，修改后再次发布会创建新请求。返回编辑？')) return;
      forgetUnsited(pending.requestId); draft.mode = pending.action; draft.pending = null;
    } else {
      if (pending) return;
      const original = detail?.messages.find(m => m.role === 'user' && matches(m, task));
      if (!original) { notice('无法读取原消息，请刷新对话后再试。', true); return; }
      if (canSend() && !window.confirm('用原消息替换当前未发送的草稿？')) return;
      const version = viewVersion, source = draft;
      operation = 'restore'; controls();
      try {
        const images = await Promise.all((original.mediaIds || []).map(async id => {
          const response = await fetch('/media/' + encodeURIComponent(id), { method: 'HEAD', credentials: 'same-origin', signal });
          if (!response.ok) throw new Error('无法读取原消息的图片。');
          return { id, name: '图片 ' + id, size: Number(response.headers.get('Content-Length')) || 0 };
        }));
        if (signal.aborted || version !== viewVersion || source !== draft) return;
        draft = { ...blankDraft(), content: original.content || '', articleType: task.articleType || 'TECH', mode: task.action,
          images, attachments: (original.attachments || []).map(item => ({ ...item, staged: false })) };
      } catch (error) { if (!signal.aborted && version === viewVersion) notice(error.message, true); return; }
      finally { if (version === viewVersion) { operation = ''; controls(); } }
    }
    draft.editingTask = task?.requestId; observed = null; pollError = ''; clearTimeout(timer); pollVersion++;
    persist(); notice('已恢复为草稿。只有再次点击发送或发布才会提交。'); update(); input.focus({ preventScroll: true });
  }

  signal.addEventListener('abort', () => { clearTimeout(timer); pollVersion++; }, { once: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (draft.pending || processing(currentTask())) void checkTask();
    else if (detail && !operation && !busy()) {
      const version = viewVersion, id = detail.id;
      void api(conversationsPath + '/' + id, { signal }).then(result => {
        if (signal.aborted || version !== viewVersion || draft.pending || operation) return;
        detail = result; restoreReceipt(); update();
      }).catch(() => {});
    }
  }, { signal });
  setHistory(false); notice(''); update();
  const selected = query.get('conversation');
  const receipt = query.get('receipt'), local = receipt && unsited().find(d => receiptId(d) === receipt);
  if (selected) await openConversation(selected);
  else if (local) { void models.load(); openUnsited(local); }
  else { void models.load(); if (draft.pending) later(0); }
}
