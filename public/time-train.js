import { icon, node } from './catalog-elements.js';
import { siteDateFormatter } from './dates.js';
import { validDate } from './decision-calendar.js';

const dayMs = 86_400_000;
const solarFestivals = {
  '01-01': '元旦', '02-14': '情人节', '03-08': '妇女节', '03-12': '植树节',
  '05-01': '劳动节', '05-04': '青年节', '06-01': '儿童节', '09-10': '教师节',
  '10-01': '国庆节', '12-24': '平安夜', '12-25': '圣诞节'
};
const lunarFestivals = {
  '1-1': '春节', '1-15': '元宵节', '5-5': '端午节', '7-7': '七夕',
  '8-15': '中秋节', '9-9': '重阳节', '12-8': '腊八节'
};
const lunarCalendar = new Intl.DateTimeFormat('en-u-ca-chinese', {
  timeZone: 'UTC', month: 'numeric', day: 'numeric'
});
const hasLunarCalendar = lunarCalendar.resolvedOptions().calendar === 'chinese';

function lunarDay(time) {
  const parts = lunarCalendar.formatToParts(time);
  // 保留闰月标记，避免把闰五月初五等日期重复算作节日。
  return parts.find(p => p.type === 'month').value + '-' + parts.find(p => p.type === 'day').value;
}

export function festivalForDay(isoDay) {
  if (!validDate(isoDay)) return '';
  const solar = solarFestivals[isoDay.slice(5)];
  if (!hasLunarCalendar) return solar || '';
  const day = Date.parse(isoDay);
  const date = lunarDay(day);
  const eve = (date === '12-29' || date === '12-30') && lunarDay(day + dayMs) === '1-1';
  return [solar, eve ? '除夕' : lunarFestivals[date]].filter(Boolean).join('·');
}

function nextStop(today) {
  for (let days = 0; days <= 366; days++) {
    const date = new Date(today + days * dayMs).toISOString().slice(0, 10);
    const name = festivalForDay(date);
    if (name) return { date, days, name };
  }
}

// 用 UTC 表示日历上的年月日，仅在换日时求出站点各段旅程的真实起止时刻。
// 这样夏令时切换时，短日和长日都能平稳走完，重复的整点不会让火车倒退。
export function trainSchedule(now, zone) {
  const calendar = siteDateFormatter('en-CA', { year: 'numeric', month: 'numeric', day: 'numeric' }, zone);
  function dayAt(time) {
    const parts = Object.fromEntries(calendar.formatToParts(time).map(p => [p.type, +p.value]));
    return Date.UTC(parts.year, parts.month - 1, parts.day);
  }
  function startOfDay(date) {
    // 站点时区也可设置含秒的固定偏移。找到进入该日期的第一秒。
    let left = (date - dayMs) / 1000;
    let right = (date + dayMs) / 1000;
    while (right - left > 1) {
      const mid = Math.floor((left + right) / 2);
      if (dayAt(mid * 1000) < date) left = mid;
      else right = mid;
    }
    return right * 1000;
  }
  const today = dayAt(now);
  const date = new Date(today);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const monday = today - (date.getUTCDay() + 6) % 7 * dayMs;
  const period = (from, to) => ({ start: startOfDay(from), end: startOfDay(to) });
  return {
    year: period(Date.UTC(year, 0, 1), Date.UTC(year + 1, 0, 1)),
    month: period(Date.UTC(year, month, 1), Date.UTC(year, month + 1, 1)),
    week: period(monday, monday + 7 * dayMs),
    day: period(today, today + dayMs),
    stop: nextStop(today)
  };
}

export function elapsedPercent({ start, end }, now) {
  return (Math.floor((now - start) * 1000 / (end - start)) / 10).toFixed(1);
}

function journey(label) {
  const row = node('div', 'train-journey');
  const rail = node('span', 'train-rail');
  const value = node('strong');
  row.setAttribute('role', 'progressbar');
  row.setAttribute('aria-label', label + '已过');
  const engine = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  engine.setAttribute('viewBox', '0 0 80 48');
  engine.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(engine.namespaceURI, 'use');
  use.setAttribute('href', '/assets/time-train.svg#engine');
  engine.append(use);
  rail.append(engine);
  row.append(node('span', '', label), rail, value);
  return row;
}

function showStop(ticket, stop) {
  const station = node('div');
  const date = node('time', '', Number(stop.date.slice(5, 7)) + '月' + Number(stop.date.slice(8)) + '日');
  date.dateTime = stop.date;
  const line = node('span', '', stop.days ? '下一站' : '今日到站');
  line.append(date);
  station.append(line, node('strong', '', stop.name));
  const remaining = node('div', 'train-countdown');
  if (stop.days) remaining.append('还有 ', node('b', '', stop.days), ' 天');
  else remaining.append('节日快乐！');
  ticket.replaceChildren(station, remaining);
}

export function mountTimeTrain(container, config, signal) {
  if (signal.aborted) return;
  const zone = config?.site_timezone;
  const clock = siteDateFormatter('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, zone);
  const header = node('header', 'panel-head');
  const title = node('div', 'panel-title');
  const mark = node('span', 'section-icon');
  mark.append(icon('train'));
  title.append(mark, node('h2', '', '春日部时间列车'));
  const time = node('time');
  time.title = zone ? '站点时间 · ' + zone : '本地时间';
  header.append(title, time);
  const lines = node('div', 'train-lines');
  const rows = { year: journey('今年'), month: journey('本月'), week: journey('本周'), day: journey('今天') };
  lines.append(...Object.values(rows));
  const ticket = node('div', 'train-ticket');
  container.replaceChildren(header, lines, ticket);
  let schedule, timer;
  function update() {
    clearTimeout(timer);
    const now = Date.now();
    if (!schedule || now < schedule.day.start || now >= schedule.day.end) {
      schedule = trainSchedule(now, zone);
      showStop(ticket, schedule.stop);
    }
    time.textContent = clock.format(now);
    for (const [key, row] of Object.entries(rows)) {
      const progress = elapsedPercent(schedule[key], now);
      row.setAttribute('aria-valuenow', progress);
      row.style.setProperty('--progress', progress + '%');
      row.lastElementChild.textContent = progress + '%';
    }
    if (!document.hidden) timer = setTimeout(update, 60_000 - (now - schedule.day.start) % 60_000);
  }
  document.addEventListener('visibilitychange', update, { signal });
  window.addEventListener('pageshow', update, { signal });
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  update();
}
