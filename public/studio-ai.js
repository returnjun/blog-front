import { action, element, feedback } from './discussion-ui.js';
import { ask } from './studio-feedback.js';
import MarkdownIt from './vendor/markdown-it/markdown-it.mjs';
import { discardUpload, downloadPath, draftText, enableFileDrop, fileLimits, fileSize, isDraftText, textFile, uploadFile, validateFiles } from './studio-ai-files.js';
import { modelDisplay, modelRequestFields, refreshDraftModel, restoreDraftModel } from './studio-ai-model-choice.js';
import { gatewaySettings } from './studio-ai-gateway.js';
import { conversationHistory } from './studio-ai-history.js';
import { historicalReviews } from './studio-article-assistant.js';
import { seriesChanges } from './studio-series.js';
import { promptCursor, promptLinks, welcomePrompts } from './studio-ai-prompts.js';
import { attachLongMessage, completedRequest, composerState, matches, maxMessageLength, payloadFor, processing, recoverableTask, submitPath, taskPath, taskSummary } from './studio-ai-tasks.js';

const conversationsPath = '/admin/ai/conversations';
const memoryDrafts = new Map();
const memoryOnly = new Set();
const blankDraft = () => ({ content: '', images: [], attachments: [], pending: null, modelOverride: '' });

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
    memoryOnly.delete(key);
  } catch {
    // 超大附件可能超过浏览器的会话存储额度。保留本页草稿并明确提示，不能假装刷新后还能恢复。
    if (value) memoryOnly.add(key);
    else memoryOnly.delete(key);
  }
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

export function renderAssistantMessage(content) {
  return markdown.render(content);
}

export { welcomePrompts };

const icons = {
  settings: 'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M7 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  search: 'M18 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 5 6',
  chat: 'M21 11.5a9 9 0 0 1-9 9H4l1-3.7A9 9 0 1 1 21 11.5Z',
  trash: 'M3 6h18 M9 6V3h6v3 M5.5 6l1 14a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1l1-14 M10 10v7 M14 10v7',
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

function fileCard(file, localUrl) {
  const link = element('a', null, 'ai-file-card');
  link.href = localUrl || downloadPath(file.id);
  link.download = file.name;
  link.setAttribute('aria-label', '下载 ' + file.name);
  link.title = '下载 ' + file.name;
  const words = element('span', null, 'ai-file-copy');
  words.append(element('strong', file.name), element('small', fileSize(file.size) + (localUrl ? ' · 发送时上传' : ' · 下载')));
  link.append(icon('file'), words);
  return link;
}

function modelPicker(api, signal, choose, persist) {
  let effectiveModel = '', lastUsedModel = null, available = [], draft = {}, latestLoad = 0;
  let loading = false, catalogueError = '', followLast = true, gatewayVersion, fallbackModel = '';
  const root = element('div', null, 'ai-model-picker');
  const trigger = action('', () => popup.hidden ? open() : close(true), 'ai-model-trigger');
  const label = element('span', '', 'ai-model-label');
  const caret = element('span', '', 'ai-model-caret');
  caret.setAttribute('aria-hidden', 'true');
  trigger.append(label, caret);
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
  footer.append(element('small', '部分模型不支持看图或调用工具。'), reload);
  popup.append(search, list, status, footer);
  root.append(trigger, popup);

  function updateLabel() {
    if (refreshDraftModel(draft, gatewayVersion)) persist();
    const display = modelDisplay(draft, effectiveModel, followLast);
    label.textContent = display.kind === 'follow' && fallbackModel ? '备用 · ' + fallbackModel : display.name;
    trigger.dataset.selection = display.kind;
    const caption = '选择模型，当前：' + (display.kind === 'manual' ? '' : display.prefix + ' · ') + label.textContent;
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
    const automatic = modelDisplay({}, effectiveModel, followLast).prefix + (fallbackModel ? ' · 备用 ' + fallbackModel : '');
    for (const id of ids) {
      const name = id || automatic + (effectiveModel ? ' · ' + effectiveModel : '');
      if (term && !name.toLowerCase().includes(term)) continue;
      const option = action(name, () => {
        choose(id, gatewayVersion);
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
      : !term && !followLast ? '手动选择仅用于本次消息，之后恢复默认模型。'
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
  function configured(config) {
    followLast = config.followLast !== false;
    gatewayVersion = config.version;
    effectiveModel = followLast ? '' : config.defaultModel;
    fallbackModel = followLast ? config.defaultModel : '';
    available = [];
    lastUsedModel = null;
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
      fallbackModel = '';
      lastUsedModel = result.lastUsedModel || null;
      followLast = result.followLast !== false;
      gatewayVersion = result.gatewayVersion;
      available = [...new Set(result.models.filter(id => typeof id === 'string' && id.length))];
    } catch (error) {
      if (signal.aborted || generation !== latestLoad) return;
      catalogueError = error.message || '暂时无法读取模型列表。';
      effectiveModel = '';
      fallbackModel = '';
      lastUsedModel = null;
      available = [];
      // Some gateways support chat but do not expose a model catalogue.
      if (error.status === 503) {
        const config = await api('/admin/ai/gateway', { signal }).catch(() => null);
        if (config && !signal.aborted && generation === latestLoad) configured(config);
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
  function changed(config) {
    close();
    configured(config);
    updateLabel();
    void load();
  }
  return { root, sync, load, changed };
}

export async function renderAiStudio(root, { api, signal, query, replace, onDirty, onLeave, notify }, ownerId) {
  const titles = await api(conversationsPath, { signal });
  if (signal.aborted) return;
  const notifySeriesChange = seriesChanges(signal);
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
  const removed = new Set();
  const changes = typeof BroadcastChannel === 'function' ? new BroadcastChannel('studio.ai.deleted.' + ownerId) : null;
  changes?.addEventListener('message', ({ data }) => {
    if (Number.isSafeInteger(data) && data > 0) forgetConversation(data);
  }, { signal });
  signal.addEventListener('abort', () => changes?.close(), { once: true });
  const persist = () => !detail && draft.receiptId ? keepUnsited(draft) : saveDraft(key(), draft);
  const caption = element('h1', null, 'ai-caption');
  const history = conversationHistory({ signal, icon, iconButton, refresh: refreshTitles,
    openSaved: openConversation, openLocal: openUnsited, remove: deleteConversation });
  const removeCurrent = iconButton('trash', '删除当前对话', () => history.ask(detail), 'ai-delete-current');
  const shell = element('div', null, 'ai-layout');
  const newButton = action('', newConversation, 'ai-new');
  newButton.append(icon('edit'), element('span', '新对话'));
  newButton.setAttribute('aria-label', '新对话');
  newButton.title = '新对话';
  history.menu.setAttribute('aria-label', '最近对话');
  history.menu.title = '最近对话';
  const panel = element('section', null, 'ai-thread');
  panel.setAttribute('aria-label', '对话内容');
  const topbar = element('header', null, 'ai-topbar');
  const topActions = element('div', null, 'ai-topbar-actions');
  topActions.append(history.menu, newButton);
  const models = modelPicker(api, signal, (id, version) => {
    if (operation || draft.pending) return;
    draft.modelOverride = id;
    draft.modelGatewayVersion = version;
    persist(); controls();
  }, persist);
  const gateway = gatewaySettings({ api, signal, icon, iconButton, saved(config) {
    models.changed(config);
    changes?.postMessage('gateway');
    notify('模型设置已保存，' + (config.followLast ? '将跟随上次使用的模型。' : '默认使用 ' + config.defaultModel + '。'));
  } });
  changes?.addEventListener('message', ({ data }) => { if (data === 'gateway') void models.load(); }, { signal });
  const options = element('div', null, 'ai-options');
  options.append(models.root, gateway.button, removeCurrent);
  topbar.append(topActions, caption, options);
  const conversation = element('div', null, 'ai-conversation');
  const welcome = element('div', null, 'ai-welcome');
  const art = element('span', null, 'ai-welcome-art stamp-art');
  art.setAttribute('aria-hidden', 'true');
  art.append(element('i'));
  const greeting = element('div');
  const discover = element('div', null, 'ai-prompt-links');
  for (const { label, href } of promptLinks) {
    const link = element('a', label, 'st-text-link');
    link.href = href;
    discover.append(link);
  }
  greeting.append(element('h2', '今天想聊点什么？'), discover);
  welcome.append(art, greeting);
  const transcript = element('div', null, 'ai-messages');
  transcript.setAttribute('role', 'log');
  transcript.setAttribute('aria-label', '对话记录');
  transcript.setAttribute('aria-live', 'polite');
  conversation.append(welcome, transcript);
  const composeArea = element('div', null, 'ai-compose-area');
  const composer = element('form', null, 'ai-composer');
  composer.setAttribute('aria-label', '写消息');
  const tray = element('div', null, 'ai-images ai-attachments');
  tray.setAttribute('aria-label', '待发送附件');
  const input = element('textarea', null, 'ai-input');
  input.setAttribute('aria-label', '消息');
  const lengthWarning = element('p', null, 'ai-notice st-error');
  lengthWarning.id = 'ai-length-warning';
  lengthWarning.setAttribute('role', 'alert');
  lengthWarning.hidden = true;
  input.setAttribute('aria-errormessage', lengthWarning.id);
  const storageWarning = element('p', '浏览器无法保存完整草稿。刷新或关闭前，请先发送或点击附件名下载原文。', 'ai-notice st-error');
  storageWarning.setAttribute('role', 'status');
  storageWarning.hidden = true;
  input.rows = 1;
  input.placeholder = '发消息，或拖入文件';
  input.setAttribute('enterkeyhint', 'send');
  const suggestions = welcomePrompts(query);
  const promptConflict = '消息框中已有文字，请先处理再选择提示。';
  const restoredDraft = '已保留上次未发送的内容，请核对后再发送。';
  let insertedPrompt = '';
  if (suggestions) {
    const help = element('div', '', 'ai-prompts ai-' + suggestions.topic + '-prompts');
    for (const [tool, label, text] of suggestions.prompts) {
      const choice = action(label, () => {
        if (input.disabled || composing) return;
        // 只有刚填入且从未编辑的提示能被下一条提示替换，恢复的草稿即使同文也保留。
        if (input.value && input.value !== insertedPrompt) {
          notice(promptConflict);
        } else {
          input.value = text;
          applyInput();
          insertedPrompt = text;
          const slot = promptCursor(text);
          input.setSelectionRange(slot, slot);
          notice('');
        }
        input.focus();
      }, 'st-btn');
      choice.dataset.tool = tool;
      choice.title = text;
      help.append(choice);
    }
    const intro = element('div');
    intro.append(element('h2', suggestions.title), help, element('small', suggestions.hint));
    welcome.replaceChildren(art, intro);
  }
  const files = element('input');
  files.type = 'file';
  files.multiple = true;
  files.hidden = true;
  const attach = iconButton('plus', '添加附件', () => files.click(), 'ai-attach');
  attach.title = '选择图片或文件，也可以拖到对话窗口。' + fileLimits;
  const reviews = historicalReviews({ api, signal, icon, notify,
    received(ticket) {
      const review = detail?.reviews?.find(r => r.id === ticket.id);
      if (review) { Object.assign(review, ticket); drawHistory(); controls(); }
    }
  });
  const sendButton = element('button', null, 'ai-send');
  sendButton.type = 'submit';
  sendButton.setAttribute('aria-label', '发送消息');
  sendButton.title = '发送消息';
  sendButton.append(element('span', '发送'), icon('send'));
  composer.append(tray, attach, files, input, sendButton);
  const recovery = element('div', null, 'ai-recovery');
  const dots = element('span', null, 'ai-progress');
  dots.setAttribute('aria-hidden', 'true');
  dots.append(element('i'), element('i'), element('i'));
  const hint = element('span', null, 'ai-pending');
  const retry = action('重试原请求', () => retryCurrent(), 'ai-text-button');
  const revise = action('修改后再发', () => editFailed(currentTask()), 'ai-text-button');
  const recheck = action('刷新任务状态', () => checkTask(), 'ai-text-button');
  recovery.setAttribute('aria-label', '后台任务状态');
  hint.setAttribute('role', 'status');
  recovery.append(dots, hint, retry, revise, recheck);
  const note = feedback();
  note.className = 'ai-notice';
  composeArea.append(composer, lengthWarning, storageWarning, recovery, note);
  panel.append(topbar, conversation, composeArea);
  const dropPrompt = element('div', null, 'ai-drop-prompt');
  dropPrompt.hidden = true;
  dropPrompt.append(icon('file'), element('strong', '松开以添加附件'), element('span', fileLimits));
  shell.append(history.aside, history.scrim, panel, dropPrompt);
  root.replaceChildren(shell, history.dialog, reviews.modal, gateway.dialog);
  onDirty(() => operation === 'upload' || reviews.busy() || gateway.saving());
  onLeave(async () => {
    if (reviews.busy() || gateway.saving()) return false;
    if (operation !== 'upload') return true;
    const version = viewVersion;
    const leave = await ask({
      title: '附件还在上传，确定离开吗？',
      message: '离开会中断剩余上传，已上传的附件会保留在草稿中。',
      confirmLabel: '离开对话', cancelLabel: '留在这里', tone: 'danger', signal
    });
    return leave && !signal.aborted && version === viewVersion && !reviews.busy();
  });

  const busy = () => Boolean(operation || draft.pending || processing(detail?.latestTask) || processing(observed) || missingSelection || posting.has(currentTask()?.requestId));
  const items = () => [...draft.images, ...draft.attachments];
  enableFileDrop(root, {
    signal, locked: busy, highlight: shown => { dropPrompt.hidden = !shown; },
    choose: addFiles, reject: message => notice(message, true)
  });

  function notice(message, error = false) {
    note.classList.toggle('st-error', error);
    note.textContent = message;
    note.hidden = !message;
  }
  function resizeInput() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 168) + 'px';
  }
  window.addEventListener('resize', resizeInput, { signal });
  function focusComposer() {
    if (signal.aborted || input.disabled || !window.matchMedia('(pointer: fine)').matches) return;
    const active = document.activeElement;
    if (active === document.body || active === root.closest('#studio-screen') || active === history.menu)
      input.focus({ preventScroll: true });
  }
  function controls() {
    const locked = busy();
    models.sync(draft, locked);
    newButton.hidden = !detail && !draft.pending && !draft.receiptId && !missingSelection;
    newButton.disabled = operation === 'upload';
    const preventDelete = Boolean(operation || posting.size);
    history.lock(preventDelete);
    removeCurrent.hidden = !detail;
    removeCurrent.disabled = preventDelete || processing(detail?.latestTask) || processing(observed);
    removeCurrent.title = removeCurrent.disabled ? '请等当前任务结束后再删除' : '删除当前对话';
    for (const button of tray.querySelectorAll('button')) button.disabled = locked;
    for (const button of transcript.querySelectorAll('[data-reuse]')) {
      button.disabled = locked || draft[button.dataset.collection].some(item => String(item.id) === button.dataset.reuse);
    }
    for (const block of transcript.querySelectorAll('.ai-historic-task')) {
      for (const button of block.querySelectorAll('button')) button.disabled = locked || posting.has(block.dataset.requestId);
    }
    const unlocked = input.disabled && !locked;
    input.disabled = files.disabled = attach.disabled = locked;
    if (unlocked) focusComposer();
    const stateOfDraft = composerState(draft);
    storageWarning.hidden = !memoryOnly.has(!detail && draft.receiptId ? unsitedKey : key()) || Boolean(draft.pending);
    lengthWarning.hidden = Boolean(draft.pending) || !stateOfDraft.overLimit || composing;
    input.setAttribute('aria-invalid', String(!lengthWarning.hidden));
    sendButton.disabled = locked || !stateOfDraft.canSend;
    const task = currentTask();
    const state = task?.state || (draft.pending ? (posting.has(draft.pending.requestId) ? 'SUBMITTING' : draft.pending.missing ? 'MISSING' : 'VERIFYING') : '');
    recovery.dataset.state = state;
    recovery.hidden = !state || (state === 'DONE' && !pollError);
    dots.hidden = !['SUBMITTING', 'VERIFYING', 'QUEUED', 'RUNNING'].includes(state);
    hint.textContent = taskSummary(state, task?.action || draft.pending?.action, task?.error) + (pollError ? ' ' + pollError : '');
    retry.hidden = revise.hidden = state !== 'FAILED' && state !== 'MISSING';
    retry.disabled = revise.disabled = Boolean(operation || posting.has(task?.requestId || draft.pending?.requestId));
    recheck.hidden = !pollError && state !== 'MISSING';
  }
  function drawList() {
    caption.textContent = detail?.title || '对话';
    caption.title = caption.textContent;
    history.update(titles, unsited(), detail?.id);
  }
  async function deleteConversation(id) {
    try {
      await api(conversationsPath + '/' + encodeURIComponent(id), { method: 'DELETE', signal });
    } catch (error) {
      // A second tab may have deleted it. Verify the list before clearing local drafts.
      if (error.status !== 404) throw error;
      const rows = await api(conversationsPath, { signal });
      if (rows.some(row => row.id === id)) throw new Error('对话仍在服务器上，请刷新页面后重试。');
    }
    if (signal.aborted) return;
    changes?.postMessage(id);
    forgetConversation(id);
    notify('对话已删除', 2200);
  }
  function forgetConversation(id) {
    listVersion++;
    removed.add(id);
    const pending = composerDraft(id).pending;
    if (pending) forgetUnsited(pending.requestId);
    saveDraft(key(id), null);
    const index = titles.findIndex(row => row.id === id);
    if (index >= 0) titles.splice(index, 1);
    if (detail?.id === id) {
      newConversation();
    } else {
      drawList();
      void models.load();
    }
  }
  // 另一台设备删除了对话。只将确定没有提交的内容移到独立的本机草稿；
  // 已受理或结果未知的任务不能被当作一条可以重新发送的新消息。
  function conversationGone(id) {
    const pending = draft.pending;
    const local = (!pending || pending.rejected) && composerState(draft).hasContent
      ? { ...draft, pending: null, receiptId: makeRequestId(), attachments: draft.attachments.filter(a => a.staged || isDraftText(a)) }
      : null;
    const unknown = (pending && !pending.rejected) || processing(observed) || processing(detail?.latestTask);
    forgetConversation(id);
    if (local && composerState(local).hasContent) {
      openUnsited(local);
      notice('原对话已删除，未发送的内容已保留在本机。请核对附件。');
    } else if (unknown) {
      notice('原对话已删除，无法核对任务结果。请先检查文章记录，系统不会自动重发。', true);
    } else notify('对话不存在或已删除');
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
    prepareLongText();
    persist(); drawAttachments(); controls(); notice('');
    if (collection === 'attachments' && item.staged) {
      // A previous send may already have bound the file. Its history copy must stay downloadable.
      try { await discardUpload(api, signal, item.id); }
      catch (error) { if (!signal.aborted && source === draft && ![404, 409].includes(error.status)) notice('已从消息移除，暂未能清理服务器上的临时文件。', true); }
    }
  }
  // 只有真正发送时才将长文交给站点。切换对话、重绘和退出时释放预览链接。
  const textUrls = new Set();
  function clearTextUrls() {
    for (const url of textUrls) URL.revokeObjectURL(url);
    textUrls.clear();
  }
  signal.addEventListener('abort', clearTextUrls, { once: true });
  async function editText(item) {
    if (busy()) return;
    const source = draft;
    const field = element('textarea', null, 'ai-text-editor');
    field.setAttribute('aria-label', '长文内容');
    field.value = item.localText;
    const original = field.value;
    const ok = await ask({ title: item.name, content: field, confirmLabel: '保存修改', signal });
    if (!ok || field.value === original || busy() || draft !== source || !draft.attachments.includes(item)) return;
    try {
      const updated = draftText(field.value, items().filter(x => x !== item), item.name);
      draft.attachments[draft.attachments.indexOf(item)] = updated;
      prepareLongText();
      persist(); drawAttachments(); controls(); notice('');
    } catch (error) { notice(error.message + ' 已保留原附件。', true); }
  }
  function drawAttachments() {
    clearTextUrls();
    tray.replaceChildren();
    input.placeholder = draft.attachments.some(isDraftText) ? '长文已转为 TXT，可继续输入要求' : '发消息，或拖入文件';
    if (draft.pending) return;
    for (const collection of ['images', 'attachments']) {
      for (const item of draft[collection]) {
        const photo = collection === 'images';
        const group = element('div', null, photo ? 'ai-image' : 'ai-file');
        const remove = action('移除', () => removeItem(collection, item), 'ai-text-button');
        remove.setAttribute('aria-label', '移除' + (item.name || '图片 ' + item.id));
        const actions = element('div', null, 'ai-attachment-actions');
        if (photo) actions.append(originalImage(item.id, item.name));
        let localUrl;
        if (isDraftText(item)) {
          localUrl = URL.createObjectURL(textFile(item));
          textUrls.add(localUrl);
          const edit = action('编辑', () => editText(item), 'ai-text-button');
          edit.setAttribute('aria-label', '编辑' + item.name);
          actions.append(edit);
        }
        actions.append(remove);
        group.append(photo ? imagePreview(item.id, item.name) : fileCard(item, localUrl), actions);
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
      else body.innerHTML = renderAssistantMessage(message.content);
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
    if (!mine && !message.articleSlug) {
      const review = detail?.reviews?.find(r => r.requestId === message.requestId);
      if (review) row.append(reviews.card(review));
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
    conversation.scrollTop = empty ? 0 : conversation.scrollHeight;
  }
  function update() {
    if (prepareLongText()) persist();
    input.value = draft.pending ? '' : draft.content;
    drawList(); drawHistory(); drawAttachments(); controls(); resizeInput();
  }
  function newConversation() {
    if (operation === 'upload' && !removed.has(detail?.id)) return;
    resetView();
    const blank = composerDraft(null);
    if (blank.pending) { keepUnsited(blank); saveDraft(key(null), null); }
    detail = null;
    missingSelection = false;
    draft = composerDraft();
    welcome.replaceChildren(art, greeting);
    replace('/admin/ai');
    history.show(false); notice(''); update(); void models.load();
    input.focus({ preventScroll: true });
  }
  async function openConversation(id) {
    if (operation === 'upload') return;
    history.show(false);
    void models.load();
    const version = resetView();
    operation = 'load';
    controls(); notice('正在读取对话…');
    try {
      const result = await api(conversationsPath + '/' + encodeURIComponent(id), { signal });
      if (signal.aborted || version !== viewVersion) return;
      if (removed.has(result.id)) { newConversation(); return; }
      missingSelection = false;
      detail = result;
      draft = composerDraft();
      replace('/admin/ai?conversation=' + encodeURIComponent(id));
      notice(''); restoreReceipt(); update();
    } catch (error) {
      if (!signal.aborted && version === viewVersion) {
        if (error.status === 404) {
          newConversation();
          notify('对话不存在或已删除');
          void refreshTitles();
          return;
        }
        missingSelection = !detail;
        if (detail) restoreReceipt();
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
    const version = viewVersion;
    operation = 'upload'; controls();
    try {
      const head = await fetch('/media/' + encodeURIComponent(id), { method: 'HEAD', credentials: 'same-origin', signal });
      if (signal.aborted || version !== viewVersion) return;
      if (!head.ok) throw new Error('无法读取此图片，请从本机重新选择。');
      const image = { id, name: '图片 ' + id, size: Number(head.headers.get('Content-Length')) || 0 };
      validateFiles([...items(), image]);
      if (!signal.aborted) { draft.images.push(image); persist(); drawAttachments(); notice(''); }
    } catch (error) { if (!signal.aborted && version === viewVersion) notice(error.message, true); }
    finally { if (version === viewVersion) { operation = ''; controls(); } }
  }
  async function addFiles(chosen) {
    if (!chosen.length || busy()) return false;
    const version = viewVersion;
    const source = draft;
    operation = 'upload'; controls();
    let uploaded = 0;
    try {
      // 自动生成的 TXT 已占用一个附件位置，上传时原位替换，不能再次占位。
      validateFiles([...items(), ...chosen.filter(entry => !isDraftText(entry))]);
      for (const entry of chosen) {
        const local = isDraftText(entry);
        const file = local ? textFile(entry) : entry;
        notice('正在上传 ' + file.name + '…');
        const { collection, item } = await uploadFile(api, signal, file);
        if (signal.aborted || version !== viewVersion || source !== draft) return false;
        if (local) {
          const index = draft.attachments.indexOf(entry);
          if (index < 0 || item.size !== file.size || item.mime !== 'text/plain') {
            await discardUpload(api, signal, item.id).catch(() => {});
            throw new Error('服务器无法完整识别这份文本，已保留原文。请检查附件中的特殊字符。');
          }
          draft.attachments[index] = item;
        } else draft[collection].push(item);
        uploaded++;
        persist(); drawAttachments(); controls();
      }
      notice('');
      return true;
    } catch (error) {
      if (!signal.aborted && version === viewVersion && source === draft)
        notice((uploaded ? '已保留前 ' + uploaded + ' 个附件。' : '') + error.message, true);
      return false;
    }
    finally { if (version === viewVersion) { operation = ''; controls(); } }
  }
  files.addEventListener('change', () => {
    const chosen = [...files.files];
    files.value = '';
    void addFiles(chosen);
  });
  function prepareLongText(insertion) {
    if (composing || draft.pending) return false;
    try {
      if (!attachLongMessage(draft, insertion)) return false;
      input.value = draft.content;
      resizeInput();
      return true;
    } catch (error) {
      lengthWarning.textContent = error.message + ' 原文已保留，腾出附件空间后会自动转为 TXT。';
      return false;
    }
  }
  function applyInput(insertion) {
    insertedPrompt = '';
    if (note.textContent === restoredDraft || (!input.value && note.textContent === promptConflict)) notice('');
    draft.content = input.value;
    delete draft.blockedPaste;
    if (prepareLongText(insertion)) { drawAttachments(); notice(''); }
    persist(); controls(); resizeInput();
  }
  input.addEventListener('input', event => {
    const text = event.data;
    const end = input.selectionEnd;
    // 键盘的批量插入和移动端输入也可能不经过 paste 事件。
    const start = text ? end - text.length : -1;
    const insertion = start >= 0 && text.length > 1 && input.value.slice(start, end) === text
      ? { text, remaining: input.value.slice(0, start) + input.value.slice(end) } : undefined;
    applyInput(insertion);
  });
  input.addEventListener('paste', event => {
    if (busy() || composing) return;
    const chosen = Array.from(event.clipboardData?.files || []);
    if (chosen.length) {
      event.preventDefault();
      void addFiles(chosen);
      return;
    }
    const text = event.clipboardData?.getData('text/plain');
    if (!text) return;
    const before = input.value.slice(0, input.selectionStart), after = input.value.slice(input.selectionEnd);
    if ((before + text + after).trim().length <= maxMessageLength) return;
    event.preventDefault();
    input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');
    applyInput({ text, remaining: before + after });
    if (input.value === before + after) input.setSelectionRange(before.length, before.length);
  });
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => {
    composing = false; compositionEnded = performance.now();
    applyInput();
  });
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
    persist(); replace('/admin/ai?receipt=' + encodeURIComponent(draft.receiptId)); history.show(false); notice(''); update();
    if (draft.pending) later(0);
  }
  function clearFinished() {
    if (!draft.pending) return;
    forgetUnsited(draft.pending.requestId);
    draft = blankDraft();
    persist(); void models.load();
  }
  // 失败的原文已在服务器保存，既能重试，也能直接换个说法继续聊。
  function releaseIfRecorded(task) {
    if (!draft.pending) return;
    if (completedRequest(detail, draft.pending)) { clearFinished(); return; }
    if (!matches(task, draft.pending)) return;
    if (task.state === 'DONE' || (task.state === 'FAILED' &&
        detail.messages.some(message => message.role === 'user' && matches(message, task)))) clearFinished();
  }
  function restoreReceipt() {
    releaseIfRecorded(recoverableTask(detail, draft.pending?.requestId));
    observed = recoverableTask(detail, draft.pending?.requestId);
    if (draft.pending || processing(observed)) later(0);
  }
  // A submit may finish after switching conversations or leaving this view. Bind only its own receipt.
  function bindNew(task, source) {
    if (!source?.pending || removed.has(task.conversationId)) return;
    const request = source.pending;
    const saved = composerDraft(task.conversationId);
    if ((!saved.pending && !saved.content?.trim() && !saved.images.length && !saved.attachments.length) || matches(saved.pending, request))
      saveDraft(key(task.conversationId), { ...source, receiptId: undefined });
    if (matches(composerDraft(null).pending, request)) saveDraft(key(null), null);
    forgetUnsited(request.requestId);
  }
  async function paintTask(task, source) {
    if (signal.aborted || operation === 'load' || removed.has(task.conversationId)) return;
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
        if (detail.messages.some(m => m.role === 'assistant' && matches(m, task) &&
          /\[专栏管理\]\(\/admin\/series(?:\?id=[1-9]\d*)?\)/.test(m.content))) notifySeriesChange();
        releaseIfRecorded(task);
        if (!draft.pending) observed = detail.latestTask;
        updateListEntry(detail); update();
      } catch (error) {
        if (!signal.aborted && version === viewVersion && revision === pollVersion) {
          if (error.status === 404) { conversationGone(task.conversationId); return; }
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
      const found = await api(taskPath(id, request.requestId), { signal }).catch(async error => {
        if (error.status !== 404 || !id) throw error;
        // 任务不存在不代表对话已删除。核实对话本身，避免无限重试失效地址。
        try {
          const latest = await api(conversationsPath + '/' + id, { signal });
          if (signal.aborted || viewVersion !== version || revision !== pollVersion) return;
          detail = latest;
          if (!pending) { restoreReceipt(); update(); return; }
        } catch (check) {
          if (check.status !== 404) throw check;
          if (!signal.aborted && viewVersion === version && revision === pollVersion) conversationGone(id);
          return;
        }
        throw error;
      });
      if (!found) return;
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
    if (busy() || composing || !composerState(draft).canSend) return;
    const texts = draft.attachments.filter(isDraftText);
    // 在拿到全部真实附件编号后才创建消息回执。上传失败时仍是可编辑的同一份草稿。
    if (texts.length && !await addFiles(texts)) return;
    if (signal.aborted || busy()) return;
    draft.pending = { requestId: makeRequestId(), action: 'AUTO', afterId: detail?.messages.at(-1)?.id || 0,
      ...modelRequestFields(draft.modelOverride) };
    delete draft.editingTask; observed = null; persist();
    await submitCurrent();
  }
  async function submitCurrent() {
    const source = draft, request = source.pending, id = detail?.id ?? null;
    if (!request || posting.has(request.requestId)) return;
    const firstAttempt = !request.missing;
    delete request.missing;
    delete request.rejected;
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
        if (id && firstAttempt && error.status === 404) { request.rejected = true; persist(); }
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
    const version = viewVersion, source = draft, pending = draft.pending;
    // 确认期间仍可能收到后台任务回执或其他标签页的对话删除通知。
    const sameDraft = () => !signal.aborted && version === viewVersion && source === draft && pending === draft.pending;
    if (pending && (!task || matches(pending, task))) {
      if (!task && pending.action !== 'CHAT') {
        const edit = await ask({
          title: '返回编辑这条消息？',
          message: '暂未查到原任务。请先核对对话和文章记录，修改后再发送会创建新请求。',
          confirmLabel: '返回编辑', cancelLabel: '暂不修改', signal
        });
        if (!edit || !sameDraft() || !pending.missing || currentTask() || posting.has(pending.requestId)) return;
      }
      forgetUnsited(pending.requestId); draft.pending = null;
    } else {
      if (pending) return;
      const original = detail?.messages.find(m => m.role === 'user' && matches(m, task));
      if (!original) { notice('无法读取原消息，请刷新对话后再试。', true); return; }
      if (composerState(draft).hasContent) {
        const replaceDraft = await ask({
          title: '用原消息替换草稿？',
          message: '当前未发送的文字和附件将被替换。原消息会回到输入框，等你编辑后再发送。',
          confirmLabel: '替换草稿', cancelLabel: '保留草稿', tone: 'danger', signal
        });
        if (!replaceDraft || !sameDraft() || busy() || recoverableTask(detail, task.requestId)?.state !== 'FAILED') return;
      }
      operation = 'restore'; controls();
      try {
        const images = await Promise.all((original.mediaIds || []).map(async id => {
          const response = await fetch('/media/' + encodeURIComponent(id), { method: 'HEAD', credentials: 'same-origin', signal });
          if (!response.ok) throw new Error('无法读取原消息的图片。');
          return { id, name: '图片 ' + id, size: Number(response.headers.get('Content-Length')) || 0 };
        }));
        if (!sameDraft()) return;
        draft = { ...blankDraft(), content: original.content || '',
          images, attachments: (original.attachments || []).map(item => ({ ...item, staged: false })) };
      } catch (error) { if (!signal.aborted && version === viewVersion) notice(error.message, true); return; }
      finally { if (version === viewVersion) { operation = ''; controls(); } }
    }
    draft.editingTask = task?.requestId; observed = null; pollError = ''; clearTimeout(timer); pollVersion++;
    persist(); notice('已恢复到输入框，编辑后即可发送。'); update(); input.focus({ preventScroll: true });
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
      }).catch(error => {
        if (error.status !== 404 || signal.aborted || version !== viewVersion || draft.pending || operation) return;
        conversationGone(id);
      });
    }
  }, { signal });
  notice(''); update();
  let selected = query.get('conversation');
  if (selected != null && (!/^[1-9]\d*$/.test(selected) || !Number.isSafeInteger(Number(selected)))) {
    selected = null;
    replace('/admin/ai');
    notify('对话地址无效，已回到新对话');
  }
  const receipt = query.get('receipt'), local = receipt && unsited().find(d => receiptId(d) === receipt);
  if (selected) await openConversation(selected);
  else if (local) { void models.load(); openUnsited(local); }
  else {
    void models.load();
    if (draft.pending) later(0);
    else if (suggestions && composerState(draft).hasContent) notice(restoredDraft);
  }
  focusComposer();
}
