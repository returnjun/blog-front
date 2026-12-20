import { icon, link, node } from './catalog-elements.js';
import { dayAtSite, firstDay, moveDay, validDate } from './decision-calendar.js';
import { festivalForDay } from './time-train.js';

const key = 'kasukabe:stamp-album:v1';
const oldKey = 'kasukabe:last-visit-stamp';
const temporary = new Map();
const storageWarning = '本机存储不可用，新邮戳仅保留到刷新页面前。';
const names = { sun: '晴天戳', snow: '雪天戳', legacy: '到访戳', festival: '节日限定戳' };
const symbols = { sun: 'season-sun', snow: 'season-snow', legacy: 'stamp', festival: 'flag' };
const weekday = date => new Date(date + 'T00:00:00Z').getUTCDay();
const monthName = date => date.slice(0, 4) + '年' + Number(date.slice(5, 7)) + '月';
const dayName = date => monthName(date) + Number(date.slice(8)) + '日';

// 旧版只保存最后一次盖戳的日期，无法推断当时的外观或更早的记录。
export function readStamps(raw, previous, today) {
  const stamps = new Map();
  if (validDate(previous) && previous <= today) stamps.set(previous, 'legacy');
  let entries;
  try { entries = JSON.parse(raw); } catch { return stamps; }
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) return stamps;
  for (const [date, type] of Object.entries(entries)) {
    if (validDate(date) && date <= today && typeof type === 'string' && Object.hasOwn(names, type)) {
      stamps.set(date, type);
    }
  }
  return stamps;
}

// 今日尚未盖戳时，昨天结束的连续记录仍可延续。
export function stampStats(stamps, today) {
  let streak = 0;
  let day = stamps.has(today) ? today : moveDay(today, -1);
  while (stamps.has(day)) {
    streak++;
    if (day === firstDay) break;
    day = moveDay(day, -1);
  }
  return { total: stamps.size, streak };
}

export function shiftMonth(date, step, today) {
  const d = new Date(date + 'T00:00:00Z');
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + step + 1, 0));
  if (end.getUTCFullYear() < 1000) return firstDay;
  if (end.getUTCFullYear() > 9999) return today;
  end.setUTCDate(Math.min(d.getUTCDate(), end.getUTCDate()));
  const shifted = end.toISOString().slice(0, 10);
  return shifted > today ? today : shifted;
}

export function stampType(date, season) {
  return festivalForDay(date) ? 'festival' : season === 'snow' ? 'snow' : 'sun';
}

function stampLabel(date, type) {
  if (type === 'festival') return (festivalForDay(date) || '节日') + '限定戳';
  return names[type] || '未盖戳';
}

// 每次落戳前重读本机数据，其他标签页已盖过的邮戳不能因切换外观而改变。
function loadAlbum(today, issue) {
  let stamps;
  let readable = true;
  try { stamps = readStamps(localStorage.getItem(key), localStorage.getItem(oldKey), today); }
  catch { readable = false; stamps = new Map(); }
  for (const [day, type] of temporary) {
    if (stamps.has(day)) temporary.delete(day);
    else if (day <= today) stamps.set(day, type);
  }
  const added = issue && !stamps.has(today);
  if (added) {
    const type = stampType(today, document.documentElement.dataset.season);
    stamps.set(today, type);
    temporary.set(today, type);
    if (readable) {
      try {
        localStorage.setItem(key, JSON.stringify(Object.fromEntries(stamps)));
        for (const day of stamps.keys()) temporary.delete(day);
      } catch { /* 浏览器限制写入时，保留当前标签页内的记录。 */ }
    }
  }
  return { stamps, added, unavailable: !readable || temporary.size > 0 };
}

function button(label, style, symbol) {
  const b = node('button', style, label);
  b.type = 'button';
  if (symbol) b.prepend(icon(symbol));
  return b;
}

function iconButton(label, style, symbol) {
  const b = button('', style, symbol);
  b.setAttribute('aria-label', label);
  b.title = label;
  return b;
}

function picture(type) {
  const face = node('span', 'stamp-picture');
  if (type) face.dataset.stamp = type;
  face.append(icon(symbols[type] || 'mail'));
  return face;
}

function albumDialog() {
  const dialog = node('dialog', 'stamp-album');
  const header = node('header', 'stamp-heading');
  const heading = node('div');
  const title = node('h2', '', '春日部集邮册');
  title.id = 'stamp-album-title';
  dialog.setAttribute('aria-labelledby', title.id);
  const stats = node('div', 'stamp-stats');
  const close = iconButton('关闭集邮册', 'stamp-close', 'close');
  close.addEventListener('click', () => dialog.close());
  heading.append(title, stats);
  header.append(picture('legacy'), heading, close);
  const nav = node('div', 'stamp-nav');
  const prev = iconButton('上个月', 'stamp-prev', 'chevron');
  const next = iconButton('下个月', 'stamp-next', 'chevron');
  const current = button('今天', 'stamp-today');
  const month = node('strong');
  month.setAttribute('aria-live', 'polite');
  nav.append(prev, month, next, current);
  const grid = node('div', 'stamp-days');
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', '选择日期，方向键切换日期');
  const detail = node('div', 'stamp-entry');
  const info = node('div', 'stamp-info');
  info.setAttribute('role', 'status');
  const articles = link('查看当日文章', '', 'stamp-letters');
  articles.append(icon('arrow'));
  detail.append(picture(), info, articles);
  const collect = button('盖个到访戳', 'stamp-collect', 'stamp');
  const note = node('p', 'stamp-note');
  dialog.append(header, nav, grid, detail, collect, note);
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  return { dialog, stats, prev, next, current, month, grid, detail, info, articles, collect, note };
}

export function mountStampAlbum(card, config, signal) {
  if (signal.aborted) return;
  const time = card.querySelector('time');
  const week = card.querySelector('.daily-week');
  const seal = card.querySelector('.seal');
  const press = card.querySelector('.stamp-button');
  const feedback = card.querySelector('.stamp-feedback');
  const open = button('集邮册', 'stamp-open', 'book');
  open.setAttribute('aria-haspopup', 'dialog');
  card.querySelector('.panel-head').append(open);
  const album = albumDialog();
  const { dialog, grid, collect, prev, next, current } = album;
  card.append(dialog);
  const siteDay = () => dayAtSite(Date.now(), config?.site_timezone);
  let today, selected, stamps, unavailable;

  function drawMonth(month) {
    const start = month + '-01';
    prev.disabled = start === firstDay;
    next.disabled = month === today.slice(0, 7);
    album.month.textContent = monthName(start);
    grid.dataset.month = month;
    const days = document.createDocumentFragment();
    for (const name of '一二三四五六日') days.append(node('span', '', name));
    for (let n = 1; n <= 31; n++) {
      const day = month + '-' + String(n).padStart(2, '0');
      if (n > 28 && !validDate(day)) break;
      const cell = button(n);
      cell.dataset.day = day;
      if (n === 1) cell.style.gridColumnStart = 1 + (weekday(start) + 6) % 7;
      const type = stamps.get(day);
      if (type) {
        cell.dataset.stamp = type;
        cell.append(icon(symbols[type]));
      }
      cell.disabled = day > today;
      cell.tabIndex = -1;
      if (day === today) cell.setAttribute('aria-current', 'date');
      cell.setAttribute('aria-pressed', 'false');
      cell.title = dayName(day) + (cell.disabled ? '' : ' · ' + stampLabel(day, type));
      cell.setAttribute('aria-label', cell.title);
      days.append(cell);
    }
    grid.replaceChildren(days);
  }

  function showDate(date, focus = false) {
    selected = date > today ? today : date;
    const month = selected.slice(0, 7);
    if (grid.dataset.month !== month) drawMonth(month);
    const previous = grid.querySelector('[aria-pressed=true]');
    if (previous) {
      previous.tabIndex = -1;
      previous.setAttribute('aria-pressed', 'false');
    }
    const chosen = grid.querySelector('[data-day="' + selected + '"]');
    chosen.tabIndex = 0;
    chosen.setAttribute('aria-pressed', 'true');
    const type = stamps.get(selected);
    const canStamp = selected === today && !type;
    const label = canStamp
      ? '今日可领' + stampLabel(today, stampType(today, document.documentElement.dataset.season))
      : stampLabel(selected, type);
    album.info.replaceChildren(node('strong', '', dayName(selected)), node('span', '', label));
    album.articles.href = '/articles?publishedDate=' + selected;
    album.detail.firstElementChild.replaceWith(picture(type));
    collect.hidden = !canStamp;
    if (focus) chosen.focus();
  }

  function refresh(action) {
    const now = siteDay();
    if (today !== now) {
      if (!selected || selected === today) selected = now;
      feedback.textContent = '';
      today = now;
    }
    const state = loadAlbum(today, action === 'stamp');
    stamps = state.stamps;
    unavailable = state.unavailable;
    const type = stamps.get(today);
    time.dateTime = today;
    time.textContent = today.replaceAll('-', '.');
    const label = type ? stampLabel(today, type) : festivalForDay(today);
    week.textContent = '星期' + '日一二三四五六'[weekday(today)] + (label ? ' · ' + label : '');
    card.classList.toggle('stamped', !!type);
    press.disabled = !!type;
    press.querySelector('span').textContent = type ? '今日已盖戳' : label ? '盖个节日限定戳' : '盖个到访戳';
    if (type) seal.dataset.stamp = type;
    else delete seal.dataset.stamp;
    seal.querySelector('b').replaceChildren(type && type !== 'legacy' ? icon(symbols[type]) : '〒');
    const { total, streak } = stampStats(stamps, today);
    album.stats.replaceChildren('连续 ', node('b', '', streak), ' 天 · 累计 ', node('b', '', total), ' 天');
    album.note.textContent = unavailable ? storageWarning : '邮戳只保存在本机浏览器，清除网站数据会清空记录。';
    delete grid.dataset.month;
    if (dialog.open) showDate(selected, grid.contains(document.activeElement) || (type && document.activeElement === collect));
    if (!type) feedback.textContent = '';
    if (state.added) {
      card.classList.remove('stamping');
      requestAnimationFrame(() => { if (!signal.aborted) card.classList.add('stamping'); });
      feedback.textContent = unavailable ? storageWarning : label + '已收入集邮册。';
    }
  }

  press.addEventListener('click', () => refresh('stamp'), { signal });
  collect.addEventListener('click', () => refresh('stamp'));
  open.addEventListener('click', () => {
    refresh();
    showDate(today);
    dialog.showModal();
  });
  prev.addEventListener('click', () => showDate(shiftMonth(selected, -1, today)));
  next.addEventListener('click', () => showDate(shiftMonth(selected, 1, today)));
  current.addEventListener('click', () => showDate(today, true));
  grid.addEventListener('click', event => {
    const cell = event.target.closest('button');
    if (cell && !cell.disabled) showDate(cell.dataset.day, true);
  });
  grid.addEventListener('keydown', event => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (!step) return;
    event.preventDefault();
    showDate(moveDay(selected, step), true);
  });
  window.addEventListener('focus', refresh, { signal });
  window.addEventListener('pageshow', refresh, { signal });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); }, { signal });
  window.addEventListener('storage', event => {
    if (event.key === null || event.key === key || event.key === oldKey || event.key === 'kasukabe:season') refresh();
  }, { signal });
  const timer = setInterval(() => { if (!document.hidden && today !== siteDay()) refresh(); }, 15000);
  signal.addEventListener('abort', () => {
    clearInterval(timer);
    if (dialog.open) dialog.close();
    dialog.remove();
    open.remove();
  }, { once: true });
  refresh();
}
