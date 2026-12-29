import { icon, node } from './catalog-elements.js';
import { firstDay, lastDay, moveDay, validDate } from './dates.js';

const two = number => String(number).padStart(2, '0');
const week = '一二三四五六日';
const weekday = day => (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7;
const shortDate = day => Number(day.slice(5, 7)) + '月' + Number(day.slice(8)) + '日';

// 以自然日翻月，31 日切到短月时停在月末。两端不生成越界年份。
export function shiftMonth(day, delta) {
  const date = new Date(day + 'T00:00:00Z');
  const number = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + delta + 1, 0);
  if (date.getUTCFullYear() < 1000) return firstDay;
  if (date.getUTCFullYear() > 9999) return lastDay;
  date.setUTCDate(Math.min(number, date.getUTCDate()));
  return date.toISOString().slice(0, 10);
}

export function calendarDays(day) {
  const start = day.slice(0, 8) + '01';
  const offset = weekday(start);
  return Array.from({ length: 42 }, (_, i) => {
    const date = moveDay(start, i - offset);
    if ((date === firstDay && i < offset) || (date === lastDay && i > offset + 30)) return null;
    return date;
  });
}

function button(text, action, style, symbol) {
  const control = node('button', style, text);
  control.type = 'button';
  if (symbol) control.append(icon(symbol));
  control.addEventListener('click', action);
  return control;
}

// 输入框仍是表单唯一的值来源。每次打开重新读取快捷预设、恢复的草稿及当前时区。
export function bindPostalCalendar(input, options) {
  if (!window.HTMLDialogElement?.prototype.showModal || !CSS.supports('height: 100dvh') ||
      matchMedia('(forced-colors: active)').matches) return;
  input.classList.add('postal-date');
  input.setAttribute('aria-haspopup', 'dialog');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-keyshortcuts', 'Alt+ArrowDown');
  const open = event => {
    if (event.defaultPrevented || input.readOnly || input.matches(':disabled')) return;
    event.preventDefault();
    if (input.getAttribute('aria-expanded') === 'false') openCalendar(input, options);
  };
  input.addEventListener('click', open);
  input.addEventListener('keydown', event => {
    if (event.key === ' ' || event.key === 'F4' || (event.key === 'ArrowDown' && event.altKey)) open(event);
  });
}

function clockRow(row, value, seconds, zone) {
  row.append(node('span', '', zone));
  const parts = value.split(':');
  const fields = (seconds ? ['时', '分', '秒'] : ['时', '分']).map((unit, i) => {
    if (i) row.append(node('span', 'pc-colon', ':'));
    const select = node('select');
    select.setAttribute('aria-label', unit);
    for (let j = 0; j < (i ? 60 : 24); j++) select.add(new Option(two(j), two(j)));
    select.value = parts[i] || '00';
    row.append(select);
    return select;
  });
  return () => 'T' + fields.map(field => field.value).join(':');
}

function openCalendar(input, { title, clock, zone, jump = false }) {
  const { now, min = input.min.slice(0, 10) || firstDay, max = input.max.slice(0, 10) || lastDay } = clock();
  const today = now.slice(0, 10);
  const timed = input.type === 'datetime-local';
  const clamp = day => day < min ? min : day > max ? max : day;
  const [day, time] = input.value.split('T');
  const chosen = validDate(day) && day === clamp(day) ? day : '';
  let cursor = chosen || clamp(today);

  const dialog = node('dialog', 'postal-calendar');
  dialog.setAttribute('aria-label', title);
  const header = node('div', 'pc-header');
  const titleButton = button('', showMonths, 'pc-heading');
  titleButton.title = '切换年份和月份';
  titleButton.setAttribute('aria-live', 'polite');
  const year = node('input', 'pc-year');
  year.type = 'text';
  year.inputMode = 'numeric';
  year.maxLength = 4;
  year.setAttribute('aria-label', '年份');
  year.hidden = true;
  const previous = button('', () => navigate(-1), 'pc-prev', 'chevron');
  const next = button('', () => navigate(1), 'pc-next', 'chevron');
  const close = button('', () => dialog.close(), 'pc-close', 'close');
  close.setAttribute('aria-label', '关闭日历');
  header.append(titleButton, year, previous, next, close);
  const weekdays = node('div', 'pc-week');
  for (const text of week) weekdays.append(node('span', '', text));
  weekdays.setAttribute('aria-hidden', 'true');
  const grid = node('div', 'pc-grid');
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', '选择日期');
  const months = node('div', 'pc-months');
  months.hidden = true;
  const body = node('div', 'pc-body');
  body.append(weekdays, grid);
  const readTime = timed ? clockRow(body.appendChild(node('div', 'pc-clock')),
    time || now.slice(11), input.step === '1', zone) : () => '';
  const footer = node('div', 'pc-footer');
  const todayButton = button('今天', () => choose(today), 'pc-today');
  todayButton.disabled = today !== clamp(today);
  footer.append(todayButton);
  if (!input.required) footer.append(button('清空', () => commit(''), 'pc-clear'));
  const summary = node('span', 'pc-summary');
  footer.append(summary);
  if (timed) footer.append(button('确定', () => commit(cursor + readTime()), 'pc-done'));
  body.append(footer);
  dialog.append(header, body, months);

  function commit(value) {
    dialog.close();
    if (!input.isConnected || input.readOnly || input.matches(':disabled')) return;
    const original = input.value;
    input.value = value;
    const changed = input.value !== original;
    if (changed) input.dispatchEvent(new Event('input', { bubbles: true }));
    // 未筛选的时间轴默认显示今天，点选它也需要真正应用筛选。
    if (changed || jump) input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function choose(date) {
    if (!timed) return commit(date);
    cursor = date;
    renderDays(true);
  }
  function arrows(before, after, unit) {
    previous.disabled = !before;
    next.disabled = !after;
    previous.setAttribute('aria-label', '上一' + unit);
    next.setAttribute('aria-label', '下一' + unit);
  }
  function renderDays(focus = false) {
    body.hidden = titleButton.hidden = false;
    months.hidden = year.hidden = true;
    const month = cursor.slice(0, 7);
    titleButton.replaceChildren(month.slice(0, 4) + '年' + Number(month.slice(5)) + '月', icon('chevron'));
    arrows(month > min.slice(0, 7), month < max.slice(0, 7), '月');
    // 时间选择需要二次确认，确认按钮始终提交眼前高亮的那一天。
    summary.textContent = shortDate(cursor) + (timed ? '' : ' · 星期' + week[weekday(cursor)]);
    const cells = calendarDays(cursor).map(date => {
      if (!date) return node('span');
      const item = button(Number(date.slice(8)), () => choose(date));
      item.dataset.date = date;
      item.tabIndex = date === cursor ? 0 : -1;
      item.disabled = date !== clamp(date);
      item.setAttribute('aria-label', date.slice(0, 4) + '年' + shortDate(date) + ' 星期' + week[weekday(date)]);
      item.setAttribute('aria-pressed', String(date === (timed ? cursor : chosen)));
      if (date === today) item.setAttribute('aria-current', 'date');
      if (!date.startsWith(month)) item.className = 'pc-other';
      return item;
    });
    grid.replaceChildren(...cells);
    if (focus) grid.querySelector('[tabindex="0"]').focus();
  }
  function showMonths() {
    body.hidden = titleButton.hidden = true;
    months.hidden = year.hidden = false;
    year.value = cursor.slice(0, 4);
    renderMonths();
    if (matchMedia('(pointer: coarse)').matches) months.querySelector('[aria-pressed=true]').focus();
    else {
      year.focus();
      year.select();
    }
  }
  function renderMonths() {
    const y = Number(year.value);
    const valid = /^\d{4}$/.test(year.value) && y >= Number(min.slice(0, 4)) && y <= Number(max.slice(0, 4));
    year.setAttribute('aria-invalid', String(!valid));
    arrows(y > Number(min.slice(0, 4)), y < Number(max.slice(0, 4)), '年');
    months.replaceChildren(...Array.from({ length: 12 }, (_, i) => {
      const key = year.value + '-' + two(i + 1);
      const b = button(i + 1 + '月', () => {
        const delta = (y - Number(cursor.slice(0, 4))) * 12 + i + 1 - Number(cursor.slice(5, 7));
        cursor = clamp(shiftMonth(cursor, delta));
        renderDays(true);
      });
      b.disabled = !valid || key < min.slice(0, 7) || key > max.slice(0, 7);
      b.setAttribute('aria-pressed', String(cursor.startsWith(key)));
      return b;
    }));
  }
  function navigate(delta) {
    if (!year.hidden) {
      const y = Number(year.value) || Number(cursor.slice(0, 4));
      year.value = Math.max(Number(min.slice(0, 4)), Math.min(Number(max.slice(0, 4)), y + delta));
      renderMonths();
    } else {
      cursor = clamp(shiftMonth(cursor, delta));
      renderDays();
    }
  }
  year.addEventListener('input', renderMonths);
  year.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      const same = months.children[Number(cursor.slice(5, 7)) - 1];
      (same.disabled ? months.querySelector(':enabled') : same)?.click();
    }
  });
  grid.addEventListener('keydown', event => {
    const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7,
      Home: -weekday(cursor), End: 6 - weekday(cursor) }[event.key];
    if (offset != null) cursor = clamp(moveDay(cursor, offset));
    else if (event.key === 'PageUp' || event.key === 'PageDown') {
      cursor = clamp(shiftMonth(cursor, (event.key === 'PageDown' ? 1 : -1) * (event.shiftKey ? 12 : 1)));
    } else return;
    event.preventDefault();
    renderDays(true);
  });
  dialog.addEventListener('cancel', event => {
    if (year.hidden) return;
    event.preventDefault();
    renderDays(true);
  });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });

  const parent = input.closest('dialog');
  const dismiss = () => dialog.close();
  const observer = new MutationObserver(() => {
    if (!input.isConnected || input.matches(':disabled, :read-only')) dismiss();
  });
  dialog.addEventListener('close', () => {
    observer.disconnect();
    parent?.removeEventListener('close', dismiss);
    window.removeEventListener('resize', place);
    input.setAttribute('aria-expanded', 'false');
    dialog.remove();
  });
  function place() {
    const r = input.getBoundingClientRect();
    const width = dialog.offsetWidth, height = dialog.offsetHeight;
    const below = innerHeight - r.bottom >= height + 18;
    if (innerWidth < 620 || (!below && r.top < height + 18)) {
      dialog.style.removeProperty('inset');
      return;
    }
    const left = Math.max(10, Math.min(r.right - width, innerWidth - width - 10));
    const top = below ? r.bottom + 8 : r.top - height - 8;
    dialog.style.inset = top + 'px auto auto ' + left + 'px';
  }
  renderDays();
  grid.querySelector('[tabindex="0"]').autofocus = true;
  document.body.append(dialog);
  input.setAttribute('aria-expanded', 'true');
  dialog.showModal();
  place();
  parent?.addEventListener('close', dismiss);
  window.addEventListener('resize', place);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'readonly'] });
}
