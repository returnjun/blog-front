import { siteDateFormatter } from './dates.js';

export const firstDay = '1000-01-01';
export const lastDay = '9999-12-31';

export function dayAtSite(now, zone) {
  const formatter = siteDateFormatter('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }, zone);
  const parts = Object.fromEntries(formatter.formatToParts(now).map(item => [item.type, item.value]));
  return [parts.year, parts.month, parts.day].join('-');
}

export function validDate(value) {
  if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(value)) return false;
  const parsed = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

// 日历只对整天做加减，跨夏令时和浏览器时区时仍是同一个决定日期。
export function moveDay(value, days) {
  const day = new Date(value + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() + days);
  if (day.getUTCFullYear() < 1000) return firstDay;
  if (day.getUTCFullYear() > 9999) return lastDay;
  return day.toISOString().slice(0, 10);
}

export function weekDays(value) {
  const weekday = new Date(value + 'T00:00:00Z').getUTCDay();
  const start = moveDay(value, -((weekday + 6) % 7));
  const first = start > '9999-12-25' ? '9999-12-25' : start;
  return Array.from({ length: 7 }, (_, i) => moveDay(first, i));
}

export function boardPath({ date, from, mine, page, as, focus } = {}) {
  const params = new URLSearchParams();
  if (validDate(date)) params.set('date', date);
  else if (validDate(from)) params.set('from', from);
  if (mine) params.set('mine', 'true');
  if (/^[1-9]\d{0,7}$/.test(page) && Number(page) > 1) params.set('page', page);
  if (as === 'OWNER' || as === 'READER') params.set('as', as);
  const hash = /^#(write|thread-[1-9]\d*)$/.test(focus) ? focus : '';
  return '/decisions' + (params.size ? '?' + params : '') + hash;
}

export function decisionReturnPath(raw, origin) {
  if (!raw) return null;
  try {
    const url = new URL(raw, origin);
    if (url.origin !== origin || !/^\/decisions\/?$/.test(url.pathname)) return null;
    const query = url.searchParams;
    return boardPath({ date: query.get('date'), from: query.get('from'), page: query.get('page'),
      mine: query.get('mine') === 'true', focus: url.hash });
  } catch { return null; }
}
