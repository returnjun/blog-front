import { api } from './api.js';
import { crumb, link, node } from './catalog-elements.js';
import { currentReader, action } from './discussion-ui.js';
import { newId } from './request-id.js';
import { bindPostalCalendar } from './postal-calendar.js';

const path = '/reader/future-letters';
const login = '/reader?next=' + encodeURIComponent('/tools/future-letter');
const labels = { PENDING: '等待投递', SENDING: '投递中', SENT: '已寄出', FAILED: '投递失败' };
const pageSize = 10;
// 敏感草稿只保存在当前标签页的内存，避免浏览器持久化信件正文。
let draft;
if (typeof window !== 'undefined') {
  window.addEventListener('kasukabe:reader-change', () => { draft = null; });
  window.addEventListener('storage', event => { if (event.key === 'kasukabe:reader-change') draft = null; });
}
const two = n => String(n).padStart(2, '0');
const dateLabel = date => new Date(date).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

// datetime-local 使用设备的日历，发送时才转换为带 Z 的绝对时间。
export function inputDate(date) {
  return date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate()) +
    'T' + two(date.getHours()) + ':' + two(date.getMinutes());
}

export function presetDate(now, choice) {
  const date = new Date(now);
  if (choice === 'week') date.setDate(date.getDate() + 7);
  else {
    const day = date.getDate();
    date.setMonth(date.getMonth() + (choice === 'year' ? 12 : 1), 1);
    const end = new Date(date.getFullYear(), date.getMonth() + 1, 0);
    date.setDate(Math.min(day, end.getDate()));
  }
  date.setHours(9, 0, 0, 0);
  return inputDate(date);
}

function deliveryLimit(now) {
  const limit = new Date(now);
  limit.setFullYear(limit.getFullYear() + 10);
  return limit;
}

export function deliveryInstant(value, now) {
  const date = new Date(value);
  if (!Number.isFinite(+date) || inputDate(date) !== value) throw Error('请选择有效的本地日期和时间。');
  if (+date < +now + 60000) throw Error('请至少提前 1 分钟寄信。');
  if (date > deliveryLimit(now)) throw Error('请选择未来 10 年内的时间。');
  return date.toISOString();
}

function openDialog(dialog, title, content, confirm, onConfirm) {
  const heading = node('h2', '', title);
  heading.id = 'future-dialog-title';
  const controls = node('div', 'future-actions');
  const close = action(onConfirm ? '返回' : '收好', () => dialog.close(), 'future-secondary');
  controls.append(close);
  if (onConfirm) controls.append(action(confirm, () => {
    dialog.close();
    onConfirm();
  }, 'primary'));
  dialog.replaceChildren(heading, ...content, controls);
  dialog.showModal();
}

function welcome(container, problem) {
  container.replaceChildren(node('h2', '', '亲爱的未来的我，'),
    node('p', '', '今天许下的心愿，实现了吗？'),
    node('p', '', '挑一个将来的日子，写下此刻想说的话。'));
  if (problem) container.append(node('p', 'future-error', problem));
  container.append(link('登录读者账户写信', login, 'primary'));
}

function composer(form, reader, dialog, submit, signal) {
  const { subject, body, deliverAt } = form.elements;
  const count = form.querySelector('.future-writing small');
  const send = form.querySelector('[type=submit]');
  const message = form.querySelector('.future-message');
  if (draft?.readerId !== reader.id) draft = { readerId: reader.id };
  const saved = draft;
  form.hidden = false;
  form.querySelector('.future-to strong').textContent = reader.email;
  form.querySelector('.future-zone').textContent = '本机时间 · ' + Intl.DateTimeFormat().resolvedOptions().timeZone;
  bindPostalCalendar(deliverAt, {
    title: '投递时间', zone: '本机时间',
    clock() {
      const now = new Date();
      const local = inputDate(now);
      return { now: local, min: local.slice(0, 10), max: inputDate(deliveryLimit(now)).slice(0, 10) };
    }
  });
  const restore = () => {
    subject.value = saved.subject || '';
    body.value = saved.text || '';
    count.textContent = body.value.length + ' / 5000';
    deliverAt.value = saved.date || presetDate(Date.now(), 'month');
    if (saved.pending) message.textContent = '上次封信结果未确认。请先核对信箱，也可按原内容重试。';
  };
  restore();
  function remember() {
    saved.subject = subject.value;
    saved.text = body.value;
    saved.date = deliverAt.value;
    count.textContent = body.value.length + ' / 5000';
    if (!send.disabled) message.textContent = '';
  }
  form.addEventListener('input', remember);
  window.addEventListener('beforeunload', event => {
    if (draft === saved && (saved.subject || saved.text || saved.pending)) {
      event.preventDefault();
      event.returnValue = true;
    }
  }, { signal });
  for (const btn of form.querySelectorAll('[data-when]')) {
    btn.addEventListener('click', () => { deliverAt.value = presetDate(Date.now(), btn.dataset.when); remember(); });
  }
  async function seal(payload) {
    if (send.disabled) return;
    remember();
    saved.pending = payload;
    for (const field of form.elements) field.disabled = true;
    message.classList.remove('future-error');
    message.textContent = '正在交给春日部邮局…';
    try {
      const letter = await submit(payload);
      if (!letter) return;
      Object.assign(saved, { pending: null, subject: '', text: '', date: '' });
      restore();
      message.textContent = '已封好《' + letter.subject + '》，计划于 ' + dateLabel(letter.deliverAt) + ' 投递。';
    } catch (error) {
      if (signal.aborted) return;
      if (error.status && error.status < 500) saved.pending = null;
      message.classList.add('future-error');
      message.textContent = error.status && error.status < 500 ? error.message :
        '未能确认是否封信，请先刷新「我的信箱」。用原内容重试不会重复寄出。';
    } finally {
      for (const field of form.elements) field.disabled = false;
    }
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (send.disabled) return;
    const title = subject.value.trim();
    const text = body.value.trim();
    const pending = saved.pending;
    const same = pending && pending.subject === title && pending.body === text &&
      inputDate(new Date(pending.deliverAt)) === deliverAt.value;
    try {
      if (!title || !text) throw Error('请写下标题和正文，不能只填空格。');
      // 请求结果未知时，沿用同一封信的标识和原定时刻。
      const payload = same ? pending : { requestId: newId(), subject: title, body: text,
        deliverAt: deliveryInstant(deliverAt.value, Date.now()) };
      message.textContent = '';
      openDialog(dialog, '确认投递', [
        node('p', 'future-summary', '《' + title + '》'),
        node('p', '', '将于 ' + dateLabel(payload.deliverAt) + '（本机时间）寄给 ' + reader.email + '。'),
        ...(pending && !same ? [node('p', 'future-error', '前一封信的结果仍未确认，修改后会作为新信投递。')] : []),
        node('p', '', '封好后，投递前可以撤回，到期才能拆信。')
      ], '确认封信', () => seal(payload));
    } catch (error) {
      message.classList.add('future-error');
      message.textContent = error.message;
    }
  });
}

export async function renderFutureLetter(main, signal) {
  document.title = '未来的一封信 · 春日部邮局';
  main.replaceChildren(document.querySelector('#future-letter-template').content.cloneNode(true));
  const root = main.querySelector('.future-page');
  const intro = root.querySelector('.future-welcome');
  const dialog = root.querySelector('dialog');
  dialog.addEventListener('close', () => { if (!dialog.open) dialog.replaceChildren(); });
  const form = root.querySelector('form');
  const box = root.querySelector('.future-box');
  const list = root.querySelector('.future-list');
  const refresh = root.querySelector('.future-refresh');
  root.prepend(crumb('未来的一封信', 'tools'));
  let reader;
  try { reader = await currentReader(signal); }
  catch (error) {
    if (!signal.aborted) intro.replaceChildren(node('p', 'future-error', error.message),
      action('重新打开信箱', () => renderFutureLetter(main, signal), 'primary'));
    return;
  }
  if (signal.aborted) return;
  if (!reader) { draft = null; return welcome(intro); }

  let page = 1;
  let generation = 0;
  let timer;
  let expired = false;
  const inactive = () => signal.aborted || expired;
  intro.hidden = true;
  box.hidden = false;
  const clear = () => {
    clearTimeout(timer);
    generation++;
    if (dialog.open) dialog.close();
    dialog.replaceChildren();
    list.replaceChildren();
    form.reset();
    form.remove();
    box.remove();
  };
  signal.addEventListener('abort', clear, { once: true });
  function reLogin() {
    if (inactive()) return;
    expired = true;
    draft = null;
    clear();
    intro.hidden = false;
    welcome(intro, '读者身份已变化，请重新登录后打开信箱。');
  }

  async function checkReader() {
    const current = await currentReader(signal);
    if (!inactive() && current?.id !== reader.id) reLogin();
    return !inactive();
  }
  async function request(suffix, options) {
    try { return await api(path + suffix, { signal, expectedAuthor: 'READER:' + reader.id, ...options }); }
    catch (error) {
      if (error.status === 401) reLogin();
      if (error.status === 409) await checkReader();
      throw error;
    }
  }
  async function change(letter, withdraw, btn, note) {
    btn.disabled = true;
    note.textContent = withdraw ? '正在撤回…' : '正在拆信…';
    try {
      if (!await checkReader()) return;
      const result = await request('/' + letter.id, { method: withdraw ? 'DELETE' : 'GET' });
      if (inactive()) return;
      if (withdraw) {
        await load(page);
      } else if (!dialog.open) {
        openDialog(dialog, result.subject, [
          node('p', 'future-written', '写于 ' + dateLabel(result.createdAt)),
          node('p', 'future-body', result.body)
        ]);
      }
      note.textContent = '';
    } catch (error) {
      if (!inactive()) note.textContent = error.message;
    } finally { btn.disabled = false; }
  }
  function row(letter) {
    const card = node('article');
    const meta = node('div', 'future-meta');
    const status = node('span', 'future-state', labels[letter.status] || '状态待确认');
    status.dataset.state = letter.status;
    meta.append(status, node('time', '', dateLabel(letter.deliverAt)));
    card.append(node('h3', '', letter.subject), meta);
    const feedback = node('small', 'future-error');
    feedback.setAttribute('role', 'status');
    const due = +new Date(letter.deliverAt) <= Date.now() || letter.status === 'SENT';
    if (due || letter.status === 'PENDING') {
      const btn = action(due ? '拆信' : '撤回', () => {
        if (due) change(letter, false, btn, feedback);
        else openDialog(dialog, '撤回这封信？', [
          node('p', '', '《' + letter.subject + '》将不再投递，撤回后无法恢复。')
        ], '确认撤回', () => change(letter, true, btn, feedback));
      }, 'future-text');
      card.append(btn);
    }
    card.append(feedback);
    return card;
  }
  async function load(number) {
    const version = ++generation;
    clearTimeout(timer);
    refresh.disabled = true;
    if (!list.childElementCount) list.textContent = '正在收信…';
    try {
      const { items, total } = await request('?page=' + number + '&pageSize=' + pageSize);
      if (inactive() || generation !== version) return;
      const last = Math.max(1, Math.ceil(total / pageSize));
      if (number > last) return load(last);
      page = number;
      list.replaceChildren(...items.map(row));
      if (!items.length) list.append(node('p', 'future-empty', '封好第一封信，它就会出现在这里。'));
      if (last > 1) {
        const nav = node('nav', 'future-pager');
        if (page > 1) nav.append(action('上一页', () => load(page - 1), 'future-text'));
        nav.append(node('span', '', page + ' / ' + last));
        if (page < last) nav.append(action('下一页', () => load(page + 1), 'future-text'));
        list.append(nav);
      }
      const delays = items.filter(item => ['PENDING', 'SENDING'].includes(item.status))
        .map(item => +new Date(item.deliverAt) - Date.now());
      if (delays.length) {
        const left = Math.min(...delays);
        timer = setTimeout(() => {
          if (!document.hidden && !inactive()) load(page);
        }, left <= 0 ? 15000 : Math.min(left + 500, 2147483647));
      }
    } catch (error) {
      if (!inactive() && version === generation) list.replaceChildren(node('p', 'future-error', error.message));
    } finally {
      if (generation === version) refresh.disabled = false;
    }
  }
  composer(form, reader, dialog, async payload => {
    if (!await checkReader()) return;
    const result = await request('', { method: 'POST', body: payload });
    if (inactive()) return;
    load(1);
    return result;
  }, signal);
  async function sync() {
    if (document.hidden || inactive()) return;
    try { if (await checkReader()) await load(page); }
    catch (error) { if (!inactive()) list.textContent = error.message; }
  }
  refresh.addEventListener('click', sync);
  window.addEventListener('storage', event => {
    if (event.key === 'kasukabe:reader-change') reLogin();
  }, { signal });
  document.addEventListener('visibilitychange', sync, { signal });
  window.addEventListener('pageshow', event => { if (event.persisted) sync(); }, { signal });
  await load(page);
}
