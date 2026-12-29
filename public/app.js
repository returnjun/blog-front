import { api } from './api.js';
import { installPostalSelects } from './postal-select.js';
import { applyPageHead, articleMetadata } from './seo-meta.js';
import { articleTypes, formatFor, inboxPath } from './catalog-elements.js';
import { trackPublicPage } from './analytics.js';
import { mountFocusIndicator, renderFocusClock } from './focus-clock.js';
import { mountTimeTrain } from './time-train.js';
import { mountStampAlbum } from './stamp-album.js';
import { mountSiteHeader } from './site-header.js';
import { mountPostalRail } from './postal-rail.js';
import { mountHomeActions } from './home-actions.js';
import { mountSkyWindow } from './ambient-sky.js';
import { captureReadingPosition, readingScrollY } from './reading-position.js';

installPostalSelects();
const main = document.querySelector('#main');
const header = mountSiteHeader(document.querySelector('.site-header--adaptive'));
const dialog = document.querySelector('#search-dialog');
const searchInput = document.querySelector('#search-keyword');
const routePattern = /^\/(?:articles(?:\/[^/]+)?|projects(?:\/[^/]+)?|tools(?:\/(?:focus|future-letter))?|catalog\/tools\/[^/]+|albums(?:\/[1-9]\d*)?|about|reader|decisions)?\/?$/;
let currentPage;
let settingsRequest;
let displayedRoute;

function settings() {
  settingsRequest ??= api('/settings').catch(() => {
    settingsRequest = null;
    return null;
  });
  return settingsRequest;
}

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '/icons.svg#' + name);
  svg.append(use);
  return svg;
}

function letterRow(item, formatter, latest) {
  const row = element('a', 'letter-row');
  row.href = '/articles/' + encodeURIComponent(item.slug);
  if (item.coverMediaId) {
    const img = element('img', 'cover');
    img.src = '/media/' + encodeURIComponent(item.coverMediaId);
    img.alt = articleMetadata(item).coverAlt;
    img.loading = 'lazy';
    img.addEventListener('error', () => img.remove(), { once: true });
    row.append(img);
  }
  const info = element('div', 'letter-info');
  const date = new Date(item.publishedAt);
  const meta = element('span', 'letter-meta');
  if (latest) meta.append(element('span', 'letter-latest', '最新'));
  if (articleTypes[item.articleType]) meta.append(element('span', 'letter-type', articleTypes[item.articleType]));
  if (item.publishedAt && Number.isFinite(date.valueOf())) {
    const time = element('time', null, formatter.format(date));
    time.dateTime = date.toISOString();
    meta.append(time);
  }
  info.append(meta, element('h3', null, item.title));
  if (item.summary) info.append(element('p', null, item.summary));
  row.append(info, icon('arrow'));
  return row;
}

function inboxMessage(list, title, message, retry) {
  const state = element('div', 'inbox-state');
  const text = element('div');
  text.append(element('b', null, title), element('p', null, message));
  state.append(icon('mail'), text);
  if (retry) {
    const button = element('button', 'retry', '重试');
    button.type = 'button';
    button.addEventListener('click', retry);
    state.append(button);
  }
  list.replaceChildren(state);
}

function showInbox(config, pageSignal) {
  const inbox = main.querySelector('.inbox');
  const list = inbox.querySelector('.letter-list');
  const tabs = [...inbox.querySelectorAll('.mail-tabs button')];
  const errorBox = inbox.querySelector('.inbox-error');
  const formatter = formatFor(config);
  let request;
  let loaded = false;
  pageSignal.addEventListener('abort', () => request?.abort(), { once: true });
  async function load(type, keyboard = false) {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    errorBox.replaceChildren();
    list.setAttribute('aria-busy', 'true');
    if (!loaded) list.textContent = '正在收取来信…';
    try {
      const { items } = await api(inboxPath(type), { signal });
      if (signal.aborted) return;
      if (items.length) list.replaceChildren(...items.map((item, index) => letterRow(item, formatter, index === 0)));
      else inboxMessage(list, type ? '这个信格暂时是空的' : '信箱里还没有公开来信', type ? '换一个栏目看看吧。' : '文章发布后，会按时间出现在这里。');
      for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.type === type));
      history.replaceState({ ...history.state, inboxType: type }, '');
      loaded = true;
      if (keyboard && document.activeElement === document.body) inbox.querySelector('[aria-pressed="true"]').focus();
    } catch (error) {
      if (signal.aborted) return;
      const target = loaded ? errorBox : list;
      inboxMessage(target, '暂时收不到来信', error.message, event => load(type, event.detail === 0));
      if (keyboard && document.activeElement === document.body) target.querySelector('.retry').focus();
    } finally {
      if (!signal.aborted) list.setAttribute('aria-busy', 'false');
    }
  }
  for (const tab of tabs) tab.addEventListener('click', () => load(tab.dataset.type));
  const savedType = history.state?.inboxType;
  return load(tabs.some(tab => tab.dataset.type === savedType) ? savedType : '');
}

function renderPage() {
  currentPage?.abort();
  const page = new AbortController();
  currentPage = page;
  return renderRoute(page.signal).catch(() => {
    if (page.signal.aborted) return;
    // 路由已开始挂载时也要释放监听器。整页重载可重新获取浏览器记住的失败模块。
    page.abort();
    applyPageHead(null, null, 503);
    const view = element('div', 'wrap cat-page');
    const status = element('section', 'cat-status');
    status.setAttribute('role', 'alert');
    const retry = element('button', 'cat-button', '重新加载');
    retry.type = 'button';
    retry.onclick = () => location.reload();
    status.append(element('h1', '', '页面未能加载'), retry);
    view.append(status);
    main.replaceChildren(view);
  });
}

async function renderRoute(signal) {
  const url = new URL(location.href);
  const firstRender = displayedRoute === undefined;
  displayedRoute = url.pathname + url.search;
  window.dispatchEvent(new Event('kasukabe:route'));
  const section = url.pathname === '/index.html' ? '' : url.pathname.split('/')[1] || '';
  const navPath = url.pathname.replace(/\/$/, '') === '/articles/about' ? '/about' : '/' + (section === 'catalog' ? 'tools' : section);
  for (const link of document.querySelectorAll('.site-nav a, .visitor-actions .reader-account')) {
    if (link.getAttribute('href') === navPath) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (!section) {
    main.replaceChildren(document.querySelector('#home-template').content.cloneNode(true));
    mountHomeActions(main.querySelector('.home'), signal);
    mountSkyWindow(main.querySelector('.sky-open'), main.querySelector('.sky-window'));
    main.querySelector('.home-pocket').append(document.querySelector('#pocket-template').content.cloneNode(true));
    const { mountPublicActivity, mountAlbumPreview, mountFriendLinks } = await import('./postcards.js');
    if (signal.aborted) return;
    mountPublicActivity(main.querySelector('.public-activity'), signal);
    mountAlbumPreview(main.querySelector('.home-albums'), signal);
    mountFriendLinks(main.querySelector('.friend-body'), signal);
    const card = main.querySelector('.weather-card');
    import('./weather-card.js').then(({ mountWeatherCard }) => {
      if (!signal.aborted) mountWeatherCard(card, { signal });
    }).catch(() => {
      if (!signal.aborted) card.textContent = '天气卡暂时无法加载，请刷新页面重试。';
    });
  } else if (!firstRender || !main.firstElementChild) {
    main.replaceChildren(element('p', 'wrap loading-page', '正在打开页面…'));
  }
  const config = await settings();
  if (signal.aborted) return;
  if (!firstRender) applyPageHead(config);
  if (!section) {
    trackPublicPage(signal);
    mountStampAlbum(main.querySelector('.daily'), config, signal);
    mountTimeTrain(main.querySelector('.time-train'), config, signal);
    await showInbox(config, signal);
  } else if (/^\/tools\/focus\/?$/.test(url.pathname)) {
    renderFocusClock(main, signal);
    trackPublicPage(signal);
  } else if (/^\/tools\/future-letter\/?$/.test(url.pathname)) {
    const { renderFutureLetter } = await import('./future-letter.js');
    if (!signal.aborted) await renderFutureLetter(main, signal);
  } else if (section === 'albums') {
    const { renderAlbums } = await import('./albums.js');
    if (!signal.aborted) await renderAlbums(main, { url, signal, settings: config });
  } else if (section === 'decisions') {
    const { renderDecisionBoard } = await import('./decisions.js');
    if (!signal.aborted) await renderDecisionBoard(main, { url, signal, settings: config, navigate });
  } else if (section === 'reader') {
    const { renderReader } = await import('./reader.js');
    if (!signal.aborted) await renderReader(main, { url, signal, navigate });
  } else {
    const { renderCatalog } = await import('./catalog.js');
    if (!signal.aborted) await renderCatalog(main, { url, settings: config, signal, navigate });
  }
}

async function navigate(href, push = true) {
  if (dialog.open) dialog.close();
  const destination = new URL(href, location.href).href;
  if (push && destination !== location.href) {
    const reading = captureReadingPosition(main.querySelector('.reading-layout .cat-markdown'), header.hidden);
    history.replaceState({ ...history.state, scrollY: window.scrollY, navHidden: header.hidden, reading }, '');
    history.pushState(null, '', destination);
  }
  const saved = push ? null : history.state;
  const page = renderPage();
  const signal = currentPage.signal;
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
  header.restore();
  await page;
  if (saved?.scrollY && !signal.aborted) {
    const y = readingScrollY(main.querySelector('.reading-layout .cat-markdown'), saved.reading, saved.navHidden);
    window.scrollTo(0, y ?? saved.scrollY);
    header.restore(saved.navHidden);
  }
}

document.addEventListener('click', event => {
  const link = event.target.closest('a[href]');
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target || link.hasAttribute('download')) return;
  const url = new URL(link.href);
  if (url.origin !== location.origin || !routePattern.test(url.pathname)) return;
  if (url.hash && url.pathname + url.search === displayedRoute) return;
  event.preventDefault();
  navigate(url.href);
});
window.addEventListener('popstate', () => {
  if (location.pathname + location.search !== displayedRoute) navigate(location.href, false);
});

function openSearch() {
  searchInput.value = new URLSearchParams(location.search).get('keyword') || '';
  dialog.showModal();
  searchInput.focus();
  searchInput.select();
}
document.querySelector('.search-trigger').addEventListener('click', openSearch);
document.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
});
document.addEventListener('keydown', event => {
  if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !document.querySelector('dialog[open]') && !event.target.closest('input,textarea,select,[contenteditable]')) {
    event.preventDefault();
    openSearch();
  }
});
document.querySelector('#site-search').addEventListener('submit', event => {
  event.preventDefault();
  const url = new URL('/articles', location.origin);
  if (searchInput.value.trim()) url.searchParams.set('keyword', searchInput.value.trim());
  navigate(url.href);
});
mountFocusIndicator(document.querySelector('#focus-indicator'));
mountPostalRail(document.querySelector('.postal-rail'), main);
renderPage();
