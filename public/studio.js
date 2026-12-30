import { api as request } from './api.js';
import { installPostalSelects } from './postal-select.js';
import { setupAccount } from './studio-account.js';
import { setupRecovery } from './studio-recovery.js';
import { articleListUrl, articleShelfTitles, readArticleShelf } from './studio-article-shelves.js';
import { mountActivity } from './studio-activity.js';
import { renderCommentManagement } from './studio-discussion.js';
import { flash } from './studio-feedback.js';

installPostalSelects();
const nav = document.querySelector('#studio-nav');
const screen = document.querySelector('#studio-screen');
const check = document.querySelector('#session-check');
const login = document.querySelector('#signin');
const workspace = document.querySelector('#workspace');
const form = document.querySelector('#sign-in-form');
const authFeedback = document.querySelector('#auth-feedback');
const identity = document.querySelector('#identity');
const signout = document.querySelector('#signout');
const changePassword = document.querySelector('#change-password');
const forgotPassword = document.querySelector('#forgot-password');
const sections = {
  desk: ['工作台', 'home'], ai: ['对话', 'chat'], drafts: [articleShelfTitles.drafts, 'pen'], articles: [articleShelfTitles.finished, 'book'],
  series: ['专栏管理', 'flag'], projects: ['作品展柜', 'case'],
  tools: ['工具口袋', 'grid'], albums: ['相册管理', 'image'], music: ['背景音乐', 'music'],
  about: ['关于我', 'user'],
  comments: ['评论管理', 'mail'], 'friend-links': ['友链管理', 'link'],
  media: ['媒体库', 'mail'], settings: ['站点设置', 'settings']
};
let profile = null;
let authGeneration = 0;
let currentPage;
let leaveGuard;
let dirty;
let locked = true;
let navigating = false;
let restoration;
let displayed = location.pathname + location.search;
let historyIndex = history.state?.studioIndex ?? 0;
history.replaceState({ studioIndex: historyIndex }, '');

function el(tag, cls, label) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (label != null) node.textContent = label;
  return node;
}
function mark(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '/icons.svg#' + name);
  svg.append(use);
  return svg;
}
function link(label, href, cls) {
  const a = el('a', cls, label);
  a.href = href;
  return a;
}
function sectionPath(key) {
  if (key === 'articles' || key === 'drafts') return articleListUrl(key === 'drafts' ? 'drafts' : 'finished');
  return key === 'desk' ? '/admin/' : '/admin/' + key;
}
function notify(message, duration = 3500) {
  flash(message, { duration, tone: 'info', signal: currentPage?.signal });
}
const navToggle = el('button', 'st-desk-menu', '写作台导航');
navToggle.type = 'button';
navToggle.setAttribute('aria-expanded', 'false');
navToggle.setAttribute('aria-controls', nav.id);
navToggle.prepend(mark('grid'));
navToggle.append(mark('chevron'));
nav.before(navToggle);
navToggle.addEventListener('click', () => {
  navToggle.setAttribute('aria-expanded', String(navToggle.getAttribute('aria-expanded') !== 'true'));
});
nav.addEventListener('keydown', event => {
  if (event.key === 'Escape' && navToggle.getAttribute('aria-expanded') === 'true') {
    navToggle.setAttribute('aria-expanded', 'false');
    navToggle.focus();
  }
});
for (const [key, [label, icon]] of Object.entries(sections)) {
  if (key === 'drafts' || key === 'comments') nav.append(el('p', 'st-nav-label', key === 'drafts' ? '内容管理' : '邮局管理'));
  const a = link('', sectionPath(key));
  a.title = label;
  a.setAttribute('aria-label', label);
  a.append(mark(icon), el('span', 'st-nav-text', label));
  a.dataset.section = key;
  nav.append(a);
}
function highlightSection(key) {
  for (const a of nav.querySelectorAll('a')) {
    if (a.dataset.section === key) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

function showLogin(message, tone = 'error') {
  locked = true;
  // 隐藏工作区不会解除原生模态框对登录表单的锁定。关闭后保留编辑中的页面。
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  check.hidden = true;
  workspace.hidden = true;
  identity.hidden = signout.hidden = changePassword.hidden = true;
  login.hidden = false;
  authFeedback.textContent = message || '';
  authFeedback.dataset.tone = tone;
  document.title = '站主登录 · 春日部邮局';
  form.elements.username.focus({ preventScroll: true });
}
async function api(path, options = {}) {
  const generation = authGeneration;
  try {
    return await request(path, options);
  } catch (error) {
    if (error.status === 401 && !locked && generation === authGeneration && !options.signal?.aborted) {
      showLogin('登录已过期。请重新登录以继续编辑。');
    }
    throw error;
  }
}
function showWorkspace(user, resumed = false) {
  const sameUser = profile && profile.id === user.id;
  profile = user;
  authGeneration++;
  locked = false;
  identity.textContent = user.nickname || user.username;
  identity.title = identity.textContent;
  signout.title = '退出 ' + (user.nickname || user.username);
  check.hidden = login.hidden = true;
  workspace.hidden = identity.hidden = signout.hidden = changePassword.hidden = false;
  if (resumed && sameUser && dirty?.() && displayed === location.pathname + location.search) {
    document.title = '继续编辑 · 春日部邮局';
    notify('已重新登录，可以继续保存。');
    return;
  }
  render();
}
async function checkSession() {
  check.replaceChildren(document.createTextNode('正在检查登录状态…'));
  try {
    showWorkspace(await request('/admin/session'));
  } catch (error) {
    if (error.status === 401) return showLogin();
    const retry = el('button', 'st-btn', '重新连接');
    retry.type = 'button';
    retry.addEventListener('click', checkSession);
    check.replaceChildren(el('p', 'st-error', error.message), retry);
  }
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = form.querySelector('button[type=submit]');
  if (submit.disabled) return;
  submit.disabled = forgotPassword.disabled = true;
  authFeedback.textContent = '';
  try {
    const user = await request('/admin/session', { method: 'POST', body: {
      username: form.elements.username.value.trim(), password: form.elements.password.value
    } });
    form.reset();
    showWorkspace(user, true);
  } catch (error) {
    authFeedback.dataset.tone = 'error';
    authFeedback.textContent = error.message;
  } finally { submit.disabled = forgotPassword.disabled = false; }
});
signout.addEventListener('click', async () => {
  if (signout.disabled || !(await mayLeave())) return;
  signout.disabled = true;
  try {
    await request('/admin/session', { method: 'DELETE' });
  } catch (error) {
    if (error.status !== 401) { flash(error.message, { tone: 'error' }); return; }
  } finally { signout.disabled = false; }
  endSession('已退出登录。');
});
function endSession(message) {
  currentPage?.abort();
  leaveGuard = dirty = null;
  profile = null;
  authGeneration++;
  screen.replaceChildren();
  history.replaceState({ studioIndex: historyIndex }, '', '/admin/');
  displayed = '/admin/';
  showLogin(message, 'success');
}

const recovery = setupRecovery({
  api,
  onReset(username) {
    // 登录过期后在这里找回密码，仍保留本地编辑以便同一账号重新登录后继续。
    showLogin('密码已重置，请使用新密码登录写作台。', 'success');
    form.elements.username.value = username;
    form.elements.password.focus({ preventScroll: true });
  }
});
forgotPassword.addEventListener('click', () => {
  const username = form.elements.username.value.trim();
  form.reset();
  form.elements.username.value = username;
  authFeedback.textContent = '';
  recovery.openReset(username);
});

setupAccount({
  trigger: changePassword, api, mark, recovery,
  getUser() {
    if (locked || navigating || signout.disabled) return;
    if (dirty?.()) {
      flash('请先保存当前修改，或等待操作完成后再修改密码。', { tone: 'info' });
      return;
    }
    return profile;
  },
  onChanged(user) {
    if (profile !== user) return;
    endSession('密码已修改，请使用新密码重新登录。');
    form.elements.username.value = user.username;
    form.elements.password.focus({ preventScroll: true });
  }
});

async function mayLeave() {
  if (locked) return !dirty?.();
  return (!leaveGuard || await leaveGuard()) && !locked;
}
function replace(path) {
  history.replaceState({ studioIndex: historyIndex }, '', path);
  displayed = location.pathname + location.search;
}
async function go(path) {
  if (navigating || restoration) return false;
  navigating = true;
  try {
    if (!(await mayLeave())) return false;
    if (displayed !== path) history.pushState({ studioIndex: ++historyIndex }, '', path);
    if (!locked) render();
    return true;
  } finally { navigating = false; }
}
document.addEventListener('click', event => {
  const a = event.target.closest('a[href]');
  if (!a || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || a.target || a.hasAttribute('download')) return;
  const url = new URL(a.href);
  if (url.origin !== location.origin || url.hash) return;
  if (/^\/admin(?:\/|$)/.test(url.pathname)) {
    event.preventDefault();
    go(url.pathname + url.search);
  }
  // Native navigation to the blog uses the same beforeunload protection as a refresh.
});
window.addEventListener('beforeunload', event => {
  if (dirty?.()) { event.preventDefault(); event.returnValue = ''; }
});
window.addEventListener('popstate', async event => {
  const target = event.state?.studioIndex;
  if (restoration && target === historyIndex) { restoration = false; return; }
  if ((!locked || profile) && !(await mayLeave())) {
    if (Number.isInteger(target) && target !== historyIndex) {
      restoration = true;
      history.go(historyIndex - target);
    } else { replace(displayed); }
    return;
  }
  historyIndex = target ?? 0;
  if (!locked) render();
});

function recentPanel(shelf, heading) {
  const panel = el('section', 'st-panel st-recent');
  const header = el('header', 'st-recent-head');
  const all = link(shelf === 'drafts' ? '打开草稿箱' : '查看成稿', articleListUrl(shelf), 'st-text-link');
  const title = el('h2', '', heading);
  title.id = 'recent-' + shelf;
  panel.setAttribute('aria-labelledby', title.id);
  all.append(mark('chevron'));
  header.append(title, all);
  const list = el('div', 'st-recent-list', '正在读取…');
  panel.append(header, list);
  return { panel, list };
}
function fillRecent(list, items, shelf) {
  list.replaceChildren();
  if (!items.length) {
    list.append(el('p', 'st-empty', shelf === 'drafts' ? '草稿箱是空的。' : '还没有已成稿文章。'));
    return;
  }
  for (const item of items.slice(0, 5)) {
    const row = link('', '/admin/articles/' + item.id, 'st-recent-row');
    let state = '继续写';
    if (shelf === 'finished') {
      state = item.status === 'OFFLINE' ? '已下线' : item.visibility === 'PRIVATE' ? '已私密定稿' : '已发布';
    }
    row.append(el('span', 'st-recent-name', item.title || (shelf === 'drafts' ? '未命名草稿' : '未命名文章')), el('span', 'st-status', state));
    list.append(row);
  }
}
async function dashboard(root, signal) {
  root.classList.add('st-dashboard');
  const hero = el('header', 'st-desk-hero');
  const text = el('div', 'st-desk-copy');
  const write = link('写一篇文章', '/admin/articles/new', 'st-btn st-primary');
  write.prepend(mark('pen'));
  const chat = link('聊聊想法', '/admin/ai', 'st-btn');
  chat.prepend(mark('chat'));
  const actions = el('div', 'st-actions');
  actions.append(write, chat);
  const today = el('time', 'st-desk-date', new Intl.DateTimeFormat('zh-CN', {
    month: 'long', day: 'numeric', weekday: 'long'
  }).format(new Date()));
  today.prepend(mark('stamp'));
  text.append(today, el('h1', '', '邮局工作台'), actions);
  hero.append(text);
  const cards = el('nav', 'st-counts');
  cards.setAttribute('aria-label', '内容概览');
  const recent = el('div', 'st-recent-panels');
  const draftPanel = recentPanel('drafts', '最近编辑的草稿');
  const finishedPanel = recentPanel('finished', '最近编辑的成稿');
  const writing = el('div', 'st-writing-column');
  const activity = el('section', 'st-panel st-activity');
  activity.setAttribute('aria-label', '创作足迹');
  writing.append(draftPanel.panel, activity);
  recent.append(writing, finishedPanel.panel);
  root.replaceChildren(hero, cards, recent);
  const totals = {};
  for (const section of ['drafts', 'articles', 'projects', 'tools']) {
    const [label] = sections[section];
    const a = link('', sectionPath(section), 'st-count st-count-' + section);
    const art = el('span', 'st-count-stamp');
    art.setAttribute('aria-hidden', 'true');
    if (section === 'drafts') art.append(mark('pen'));
    const copy = el('span', 'st-count-copy');
    const number = el('strong', '', '…');
    copy.append(el('span', '', label), number);
    a.append(art, copy);
    cards.append(a);
    totals[section] = number;
  }
  async function loadArticles() {
    try {
      const [drafts, finished] = await Promise.all([
        readArticleShelf(api, signal, 'drafts', 1, 5),
        readArticleShelf(api, signal, 'finished', 1, 5)
      ]);
      if (signal.aborted) return;
      totals.drafts.textContent = String(drafts.total);
      totals.articles.textContent = String(finished.total);
      fillRecent(draftPanel.list, drafts.items, 'drafts');
      fillRecent(finishedPanel.list, finished.items, 'finished');
    } catch (error) {
      if (signal.aborted) return;
      for (const count of [totals.drafts, totals.articles]) {
        count.textContent = '暂不可读';
        count.classList.add('st-count-error');
      }
      for (const { list } of [draftPanel, finishedPanel]) list.replaceChildren(el('p', 'st-error', error.message));
    }
  }
  async function loadCount(section) {
    try {
      const { total } = await api('/admin/' + section + '?inTrash=false&page=1&size=1', { signal });
      if (!signal.aborted) totals[section].textContent = String(total);
    } catch {
      if (!signal.aborted) {
        totals[section].textContent = '暂不可读';
        totals[section].classList.add('st-count-error');
      }
    }
  }
  await Promise.all([loadArticles(), loadCount('projects'), loadCount('tools'),
    mountActivity(activity, { api, signal, el, mark })]);
}

async function render() {
  navToggle.setAttribute('aria-expanded', 'false');
  currentPage?.abort();
  currentPage = new AbortController();
  const { signal } = currentPage;
  leaveGuard = dirty = null;
  displayed = location.pathname + location.search;
  const [, , raw, id] = location.pathname.split('/');
  const route = !raw || raw === 'index.html' ? 'desk' : raw;
  const section = route === 'drafts' ? 'articles' : route;
  const query = new URLSearchParams(location.search);
  let articleShelf = null;
  let name = sections[route]?.[0] || '写作台';
  if (section === 'articles') {
    articleShelf = route === 'drafts' || id === 'new' ? 'drafts' : query.get('inTrash') === 'true' ? 'trash' : 'finished';
    if (id) name = id === 'new' ? '新建草稿' : '编辑文章';
    else name = articleShelfTitles[articleShelf];
  }
  document.title = name + ' · 春日部邮局';
  // A shared article editor URL only identifies its shelf once the record arrives.
  highlightSection(section === 'articles' && id ? (id === 'new' ? 'drafts' : null) : route);
  const view = el('div', 'st-view');
  screen.replaceChildren(view);
  view.append(el('p', 'st-panel', '正在读取…'));
  screen.focus({ preventScroll: true });
  window.scrollTo(0, 0);
  const ctx = {
    section, id: id || null, query, articleShelf, signal, api, go, notify,
    isSessionLocked: () => locked,
    openRecoveryEmail: recovery.openBinding,
    setArticleShelf: shelf => {
      if (signal.aborted) return;
      highlightSection(shelf === 'drafts' ? 'drafts' : 'articles');
      const label = articleShelfTitles[shelf];
      document.title = label + ' · 春日部邮局';
    },
    replace: path => { if (!signal.aborted) replace(path); },
    onLeave: fn => { if (!signal.aborted) leaveGuard = fn; },
    onDirty: fn => { if (!signal.aborted) dirty = fn; }
  };
  try {
    if (section === 'desk') await dashboard(view, signal);
    else if (section === 'ai') {
      const { renderAiStudio } = await import('./studio-ai.js');
      if (!signal.aborted) await renderAiStudio(view, ctx, profile.id);
    } else if (section === 'about') {
      const { renderContent } = await import('./studio-content.js');
      if (!signal.aborted) await renderContent(view, { ...ctx, section: 'articles', id: 'about' });
    } else if (section === 'series') {
      const { renderSeriesStudio } = await import('./studio-series.js');
      if (!signal.aborted) await renderSeriesStudio(view, ctx);
    } else if (section === 'albums') {
      const { renderAlbumStudio } = await import('./studio-albums.js');
      if (!signal.aborted) await renderAlbumStudio(view, ctx);
    } else if (section === 'music') {
      const { renderMusicStudio } = await import('./studio-music.js');
      if (!signal.aborted) await renderMusicStudio(view, ctx);
    } else if (section === 'comments') {
      await renderCommentManagement(view, ctx);
    } else if (['articles', 'projects', 'tools'].includes(section)) {
      const { renderContent } = await import('./studio-content.js');
      if (!signal.aborted) await renderContent(view, ctx);
    } else {
      const { renderManagement } = await import('./studio-management.js');
      if (!signal.aborted) await renderManagement(view, ctx);
    }
  } catch (error) {
    if (signal.aborted) return;
    const box = el('section', 'st-panel');
    const retry = el('button', 'st-btn', '重新读取');
    retry.addEventListener('click', () => go(displayed));
    box.append(el('h1', '', name), el('p', 'st-error', error.message), retry);
    view.replaceChildren(box);
  }
}
checkSession();
