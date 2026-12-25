import { api } from './api.js';
import { decisionReturnPath } from './decision-calendar.js';
import { action, articleReturnPath, claimGuestDraft, clearDrafts, currentReader, element, feedback, link } from './discussion-ui.js';

const steps = {
  login: { title: '读者登录', submit: '登录', path: 'session', fields: ['email', 'password'] },
  register: { title: '注册读者账号', submit: '发送注册验证码', path: 'registration', fields: ['email'] },
  verify: { title: '验证并完成注册', submit: '完成注册', path: 'verification', fields: ['email', 'code', 'nickname', 'password'] },
  forgot: { title: '找回密码', submit: '发送重置验证码', path: 'password/forgot', fields: ['email'] },
  reset: { title: '重置密码', submit: '保存新密码', path: 'password/reset', fields: ['email', 'code', 'password'] }
};
const labels = { email: '邮箱', nickname: '公开昵称', password: '密码', code: '邮件验证码' };

function readerChanged() {
  window.dispatchEvent(new Event('kasukabe:reader-change'));
  // 跨标签只通知身份有变，不在本机保存读者资料。
  try { localStorage.setItem('kasukabe:reader-change', String(Date.now())); } catch { /* 恢复焦点时也会核对。 */ }
}

export async function renderReader(main, { url, signal, navigate }) {
  const paper = element('section', null, 'rd-panel rd-account');
  const target = url.searchParams.get('next');
  const board = decisionReturnPath(target, location.origin);
  const letter = target === '/tools/future-letter';
  const next = letter ? target : board || articleReturnPath(target, location.origin);
  const back = letter ? '回到未来的一封信' : board ? '回到做个大决定' : '回到文章';
  let email = '';
  let displayedReader;
  let revision = 0;
  let canRefresh = () => true;
  main.replaceChildren(paper);
  document.title = '读者账户 · 春日部邮局';

  function account(reader) {
    const note = feedback();
    if (displayedReader && displayedReader !== reader.id) note.textContent = '读者账号已切换。';
    displayedReader = reader.id;
    email = '';
    const logout = action('退出读者账户', async () => {
      logout.disabled = true;
      revision++;
      try {
        await api('/reader/session', { method: 'DELETE', expectedAuthor: 'READER:' + reader.id, signal });
      } catch (error) {
        if (error.status === 409 && !signal.aborted) return load();
        if (signal.aborted || error.status !== 401) {
          if (!signal.aborted) note.textContent = error.message;
          return;
        }
      } finally { logout.disabled = false; }
      clearDrafts();
      readerChanged();
      email = '';
      showForm('login', '已退出读者账户。');
    });
    canRefresh = () => !logout.disabled;
    paper.replaceChildren(element('h1', '读者账户'), element('h2', reader.nickname),
      element('p', reader.email, 'rd-meta'), link(next ? back : '浏览文章', next || '/articles'),
      ...(letter ? [] : [link('我的未来信', '/tools/future-letter')]), logout, note);
  }

  function showForm(step, message = '') {
    displayedReader = null;
    const { title, path, submit: caption, fields } = steps[step];
    const heading = element('h1', title);
    const form = element('form', null, 'rd-form');
    const note = feedback();
    note.textContent = message;
    const controls = {};
    for (const key of fields) {
      const input = element('input');
      input.name = key;
      input.type = key === 'email' ? 'email' : key === 'password' ? 'password' : 'text';
      input.autocomplete = { email: 'email', nickname: 'nickname', code: 'one-time-code',
        password: step === 'login' ? 'current-password' : 'new-password' }[key];
      input.required = true;
      if (key === 'email') input.value = email;
      if (key === 'nickname') input.maxLength = 50;
      if (key === 'code') {
        // 文本输入保留首位的零，同时让手机显示数字键盘。
        input.inputMode = 'numeric';
        input.pattern = '[0-9]{6}';
        input.maxLength = 6;
        input.placeholder = '6 位数字';
        input.title = '请输入邮件中的 6 位数字验证码';
        input.spellcheck = false;
        input.addEventListener('paste', event => {
          const value = event.clipboardData?.getData('text')?.trim();
          if (/^[0-9]{6}$/.test(value)) {
            event.preventDefault();
            input.value = value;
          }
        });
      }
      const field = element('label', key === 'password' && step !== 'login' ? '新密码（至少 8 个字符）' : labels[key]);
      field.append(input);
      controls[key] = input;
      form.append(field);
    }
    const send = element('button', caption, 'rd-button rd-primary');
    send.type = 'submit';
    form.append(send, note);
    const options = element('nav', null, 'rd-actions');
    options.setAttribute('aria-label', '账户操作');
    const choice = (text, mode) => options.append(action(text, () => {
      email = controls.email.value.trim();
      showForm(mode);
    }, 'rd-text-button'));
    if (step === 'login') { choice('注册账号', 'register'); choice('忘记密码', 'forgot'); }
    else {
      choice('返回登录', 'login');
      if (step === 'register' || step === 'forgot') choice('已收到验证码', step === 'register' ? 'verify' : 'reset');
      if (controls.code) {
        const hint = element('p', '验证码 15 分钟内有效。没收到？请查找「春日部邮局」，也看看垃圾邮件。', 'rd-meta');
        form.insertBefore(hint, controls.code.parentElement.nextSibling);
        const resend = action('重新发送验证码', async () => {
          if (!controls.email.reportValidity() || send.disabled) return;
          email = controls.email.value.trim();
          const mode = step === 'verify' ? 'register' : 'forgot';
          busy(true);
          note.textContent = '正在重新发送…';
          try {
            await api('/reader/' + steps[mode].path, { method: 'POST', body: { email }, signal });
            if (signal.aborted) return;
            controls.code.value = '';
            note.textContent = '已提交重发请求，请使用最新一封邮件中的验证码。';
            controls.code.focus();
          } catch (error) {
            if (!signal.aborted) note.textContent = error.message;
          } finally { busy(false); }
        }, 'rd-text-button');
        options.append(resend);
      }
    }
    // 其他标签页的会话变化不能打断注册、重置密码或覆盖正在填写的登录表单。
    canRefresh = () => step === 'login' && !send.disabled && !controls.email.value && !controls.password.value;
    function busy(value) {
      if (value) revision++;
      send.disabled = value;
      controls.email.readOnly = value;
      for (const button of options.querySelectorAll('button')) button.disabled = value;
    }
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (send.disabled) return;
      const body = Object.fromEntries(Object.entries(controls).map(([key, input]) =>
        [key, key === 'password' ? input.value : input.value.trim()]));
      email = body.email;
      if (body.password && step !== 'login' && ([...body.password].length < 8 || new TextEncoder().encode(body.password).length > 72)) {
        note.textContent = '密码至少需要 8 个字符，UTF-8 编码后最多为 72 字节。';
        return;
      }
      busy(true);
      note.textContent = '正在提交…';
      try {
        const result = await api('/reader/' + path, { method: 'POST', body, signal });
        if (signal.aborted) return;
        if (step === 'login') {
          readerChanged();
          if (next && !board && !letter) claimGuestDraft(url.searchParams.get('commentDraft'), result.id);
          if (next) await navigate(next);
          else account(result);
        } else if (step === 'register' || step === 'forgot') {
          showForm(step === 'register' ? 'verify' : 'reset', step === 'register'
            ? '如果该邮箱可以注册，请查收验证码。已注册的读者可返回登录。'
            : '如果该邮箱可以重设密码，请查收验证码。');
        } else {
          showForm('login', step === 'verify' ? '注册成功，可以使用邮箱登录。' : '密码已更新，请重新登录。');
        }
      } catch (error) {
        if (!signal.aborted) note.textContent = error.message;
      } finally {
        busy(false);
      }
    });
    paper.replaceChildren(heading, form, options);
    if (controls.code && email) controls.code.focus();
    if (next) paper.append(link(letter ? back : board ? '返回做个大决定' : '返回原文', board ? board.split('#')[0] : next));
  }

  async function load(refresh = false) {
    if (refresh && !canRefresh()) return;
    const request = ++revision;
    const stale = () => signal.aborted || request !== revision || (refresh && !canRefresh());
    if (!refresh) paper.replaceChildren(element('p', '正在读取账户…'));
    try {
      const reader = await currentReader(signal);
      if (stale() || (refresh && displayedReader === (reader?.id ?? null))) return;
      if (reader) account(reader);
      else showForm('login', displayedReader ? '登录已失效或已在其他标签页退出。' : '');
    } catch (error) {
      if (stale()) return;
      displayedReader = undefined;
      paper.replaceChildren(element('p', error.message), action('重试', () => load()));
    }
  }
  window.addEventListener('storage', event => {
    if (event.key === 'kasukabe:reader-change') load(true);
  }, { signal });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) load(true);
  }, { signal });
  window.addEventListener('pageshow', event => {
    if (event.persisted) load(true);
  }, { signal });
  await load();
}
