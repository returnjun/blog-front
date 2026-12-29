import { icon, node } from './catalog-elements.js';
import { firstDay, lastDay, validDate } from './decision-calendar.js';
import { photoPicker } from './decision-photos.js';
import { bindPostalCalendar } from './postal-calendar.js';

export const monthDay = value => Number(value.slice(5, 7)) + '月' + Number(value.slice(8)) + '日';
export const longDate = value => value.slice(0, 4) + '年' + monthDay(value);
export function mark(tag, style, text, symbol) {
  const el = node(tag, style, text);
  if (symbol) el.prepend(icon(symbol));
  return el;
}
export function button(text, action, style = 'dc-btn', symbol) {
  const control = mark('button', style, text, symbol);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
}
export function notice() {
  const status = node('p', 'dc-status');
  status.setAttribute('role', 'status');
  return status;
}
function dateInput(value, label, today, jump = false) {
  const date = node('input', 'dc-date-input');
  date.type = 'date';
  date.value = value;
  date.min = firstDay;
  date.max = lastDay;
  date.required = true;
  date.setAttribute('aria-label', label);
  bindPostalCalendar(date, { title: label, clock: () => ({ now: today }), jump });
  return date;
}
export function pages(page, total, limit, go) {
  const nav = node('nav', 'dc-pages');
  nav.setAttribute('aria-label', '分页');
  if (total <= limit) return nav;
  const count = Math.ceil(total / limit);
  const back = button('上一页', () => go(page - 1));
  const next = button('下一页', () => go(page + 1));
  back.disabled = page <= 1;
  next.disabled = page >= count;
  nav.append(back, node('span', '', page + ' / ' + count), next);
  return nav;
}

export function timeline({ days, today, selected, counts, pick, move }) {
  const area = node('section', 'dc-timeline');
  area.setAttribute('aria-label', '决定时间轴');
  const heading = node('div', 'dc-time-head');
  const label = days[0].slice(0, 4) + ' 年 ' + Number(days[0].slice(5, 7)) + ' 月';
  const last = days[6];
  const extra = days[0].slice(0, 7) === last.slice(0, 7) ? '' : ' — ' +
    (days[0].slice(0, 4) === last.slice(0, 4) ? '' : last.slice(0, 4) + ' 年 ') + Number(last.slice(5, 7)) + ' 月';
  const title = mark('h2', '', label + extra, 'calendar');
  const jump = dateInput(selected || (days.includes(today) ? today : days[0]), '跳转日期', today, true);
  jump.addEventListener('change', () => { if (validDate(jump.value)) pick(jump.value); });
  heading.append(title, jump, button('今天', () => pick(today), 'dc-btn dc-today'));
  const row = node('div', 'dc-week');
  const arrow = (label, offset) => {
    const control = button('', () => move(offset), 'dc-week-arrow', 'chevron');
    control.title = label;
    control.setAttribute('aria-label', label);
    control.disabled = offset < 0 ? days[0] === firstDay : last === lastDay;
    return control;
  };
  row.append(arrow('上一周', -7));
  for (const date of days) {
    const count = counts.get(date) || 0;
    const current = date === today;
    const day = button('', () => pick(date === selected ? null : date), 'dc-day');
    const name = '周' + '日一二三四五六'[new Date(date + 'T00:00:00Z').getUTCDay()];
    day.dataset.date = date;
    day.setAttribute('aria-pressed', String(selected === date));
    day.setAttribute('aria-label', longDate(date) + ' ' + name + '，' + count + ' 条决定');
    if (current) day.setAttribute('aria-current', 'date');
    const stamp = node('time', '', Number(date.slice(8)));
    stamp.dateTime = date;
    day.append(node('span', '', current ? '今天' : name), stamp,
      node('small', count ? 'dc-day-count' : '', count ? count + ' 条' : ''));
    row.append(day);
  }
  row.append(arrow('下一周', 7));
  area.append(heading, row);
  return area;
}

export function composer(board, { viewer, selected, today, signal, request, go }) {
  const dialog = node('dialog', 'dc-compose');
  dialog.setAttribute('aria-labelledby', 'dc-new-title');
  const head = node('header', 'dialog-head');
  const title = mark('h2', '', '写下决定', 'flag');
  title.id = 'dc-new-title';
  const cancel = button('', () => dialog.close(), 'dialog-close', 'close');
  cancel.setAttribute('aria-label', '关闭');
  head.append(title, cancel);
  const form = node('form', 'dc-form');
  const field = (label, input) => {
    const wrap = node('label', '', label);
    wrap.append(input);
    form.append(wrap);
  };
  const date = dateInput(selected || today, '决定日期', today);
  field('决定日期', date);
  const what = node('input');
  what.autofocus = true;
  what.required = true;
  what.maxLength = 80;
  what.placeholder = '比如，给自己的网站买一个域名';
  field('我决定', what);
  const why = node('textarea');
  why.maxLength = 1000;
  why.rows = 3;
  why.placeholder = '为什么是这一天？';
  field('想多说几句（选填）', why);
  const status = notice();
  const actions = node('div', 'dc-compose-actions');
  const submit = mark('button', 'primary', '发布决定', 'plane');
  submit.type = 'submit';
  const publishBody = photoPicker(dialog, form, submit, signal);
  actions.append(node('span', '', '以「' + viewer.nickname + '」的身份公开发布'), submit);
  form.append(status, actions);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    if (!what.value.trim()) { what.focus(); status.textContent = '请先写下一句话。'; return; }
    // 上传期间锁定本次提交的全部内容，恢复时保留原先已禁用的控件（例如图片已选满）。
    const controls = [cancel, ...form.elements].filter(control => !control.disabled);
    for (const control of controls) control.disabled = true;
    status.textContent = '正在发布…';
    try {
      const body = publishBody({ date: date.value, title: what.value, detail: why.value });
      const created = await request('', 'POST', body);
      if (signal.aborted) return;
      dialog.close();
      go({ date: created.date, page: 1 });
    } catch (error) {
      if (!signal.aborted) status.textContent = error.message;
    } finally {
      for (const control of controls) control.disabled = false;
    }
  });
  dialog.addEventListener('cancel', e => { if (submit.disabled) e.preventDefault(); });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.append(head, form);
  board.append(dialog);
  dialog.showModal();
}
