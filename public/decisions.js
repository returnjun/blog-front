import { api } from './api.js';
import { link, node } from './catalog-elements.js';
import { siteDateFormatter } from './dates.js';
import { trackPublicPage } from './analytics.js';
import { boardPath, dayAtSite, moveDay, validDate, weekDays } from './decision-calendar.js';
import { button, composer, longDate, monthDay, pages, timeline } from './decision-ui.js';
import { entryCard } from './decision-thread.js';

const size = 12;

export async function renderDecisionBoard(main, { url, signal, settings, navigate }) {
  document.title = '做个大决定 · 春日部邮局';
  const today = dayAtSite(Date.now(), settings?.site_timezone);
  const params = url.searchParams;
  const selected = validDate(params.get('date')) ? params.get('date') : null;
  const days = weekDays(selected || (validDate(params.get('from')) ? params.get('from') : today));
  const page = /^[1-9]\d{0,7}$/.test(params.get('page')) ? Number(params.get('page')) : 1;
  const as = params.get('as');
  const mine = params.get('mine') === 'true';
  const state = { date: selected, from: days[0], mine, as };
  const go = changes => navigate(new URL(boardPath({ ...state, ...changes }), location.origin).href);
  const login = (focus, changes = {}) => '/reader?next=' + encodeURIComponent(boardPath({ ...state, page, ...changes, focus }));
  const query = new URLSearchParams({ from: days[0], page, pageSize: size });
  if (selected) query.set('date', selected);
  if (mine) query.set('mine', 'true');
  if (as) query.set('as', as);
  const board = node('div', 'wrap dc-board');
  main.replaceChildren(board);
  let result;
  try {
    board.append(node('p', 'dc-loading', '正在读取决定…'));
    result = await api('/decisions?' + query, { signal });
  } catch (error) {
    if (signal.aborted) return;
    board.replaceChildren(node('p', 'dc-loading', error.message), link('查看全部决定', '/decisions', 'dc-btn'));
    if (error.status === 401) board.append(link('读者登录', login(), 'primary'));
    else board.append(button('重试', () => go({ page })));
    return;
  }
  if (signal.aborted) return;
  const { viewer, total } = result;
  const request = (path, method, body, params = {}) => {
    const search = new URLSearchParams(params);
    if (viewer) search.set('as', viewer.role);
    return api('/decisions' + path + (search.size ? '?' + search : ''), {
      method, body: body ?? undefined, signal, expectedAuthor: viewer?.actorKey
    });
  };
  const ctx = { viewer, today, selected, request, go, login, page, total, size, signal,
    format: siteDateFormatter('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }, settings?.site_timezone) };
  const intro = node('section', 'dc-intro paper-panel');
  const cover = node('header', 'dc-cover');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 600 220');
  svg.setAttribute('class', 'dc-landscape');
  svg.setAttribute('aria-hidden', 'true');
  const art = document.createElementNS(svg.namespaceURI, 'use');
  art.setAttribute('href', '/assets/decision-hill.svg#scene');
  svg.append(art);
  cover.append(svg);
  const actions = node('div', 'dc-actions');
  const write = () => viewer ? composer(board, ctx) : navigate(login('#write'));
  actions.append(button('写下决定', write, 'primary', 'pen'));
  if (viewer) {
    actions.append(node('span', 'dc-current', viewer.nickname));
    if (viewer.switchable) {
      const owner = viewer.role === 'OWNER';
      actions.append(button(owner ? '切换为读者' : '切换为站主', () => go({ as: owner ? 'READER' : 'OWNER' }), 'dc-text'));
    }
  } else actions.append(link('登录 / 注册', login(), 'dc-text'));
  cover.append(node('h1', '', '做个大决定'), node('p', '', '记下拿定主意的那一天，也给别人的决定留句话。'), actions);
  intro.append(cover, timeline({ days, today, selected, counts: new Map(result.days.map(d => [d.date, d.count])),
    pick: date => go({ date }), move: step => go({ date: null, from: moveDay(days[0], step) }) }));
  const filters = node('div', 'dc-filters');
  const tabs = node('div', 'dc-tabs');
  for (const own of [false, true]) {
    const tab = button(own ? '我的决定' : '大家的决定', () => {
      if (own && !viewer) navigate(login('', { mine: true, page: 1 }));
      else go({ mine: own });
    }, 'dc-tab');
    tab.setAttribute('aria-pressed', String(mine === own));
    tabs.append(tab);
  }
  filters.append(tabs);
  if (selected) filters.append(button(longDate(selected) + ' ×', () => go({ date: null }), 'dc-btn dc-clear'));
  filters.append(node('span', 'dc-total', '共 ' + total + ' 条'));
  board.replaceChildren(intro, filters);
  const feed = node('section', 'dc-feed');
  feed.setAttribute('aria-label', mine ? '我的决定' : '大家的决定');
  board.append(feed);
  if (result.items.length) {
    let group;
    let previous;
    for (const item of result.items) {
      if (previous !== item.date) {
        previous = item.date;
        group = node('section', 'dc-group');
        const day = node('h2', 'dc-group-day');
        day.append(node('span', '', item.date.slice(0, 4)), node('strong', '', monthDay(item.date)));
        group.append(day);
        feed.append(group);
      }
      group.append(entryCard(item, ctx));
    }
    board.append(pages(page, total, size, next => go({ page: next })));
  } else {
    const empty = node('div', 'dc-empty paper-panel');
    const text = total ? '这一页暂时没有决定' : selected ? '这一天还没有决定' : mine ? '你还没有写下决定' : '还没有人写下决定';
    const art = node('span', 'dc-envelope');
    art.setAttribute('aria-hidden', 'true');
    empty.append(art, node('h2', '', text));
    if (total || selected) empty.append(button(total ? '回到第一页' : '查看全部日期',
      () => go(total ? { page: 1 } : { date: null, page: 1 }), 'dc-text'));
    else empty.append(node('p', '', '换一台显示器，做一个网站，或是开始一段新的旅程。'));
    feed.append(empty);
  }
  trackPublicPage(signal);
  if (viewer && (url.hash === '#write' || /^#thread-\d+$/.test(url.hash))) {
    history.replaceState(history.state, '', url.pathname + url.search);
    if (url.hash === '#write') write();
    else {
      const thread = document.getElementById(url.hash.slice(1));
      if (thread) {
        const post = thread.closest('.dc-post');
        post.querySelector('.dc-discuss').click();
        post.scrollIntoView({ block: 'center' });
        thread.querySelector('textarea')?.focus({ preventScroll: true });
      }
    }
  }
}
