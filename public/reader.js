import { api } from './api.js';
import { action, articleReturnPath, clearDrafts, currentReader, element, feedback, link } from './discussion-ui.js';

const steps = {
  login: { title: '读者登录', submit: '登录', path: 'session', fields: ['email', 'password'] },
  register: { title: '注册读者账号', submit: '发送注册验证码', path: 'registration', fields: ['email'] },
  verify: { title: '验证并完成注册', submit: '完成注册', path: 'verification', fields: ['email', 'code', 'nickname', 'password'] },
  forgot: { title: '找回密码', submit: '发送重置验证码', path: 'password/forgot', fields: ['email'] },
  reset: { title: '重置密码', submit: '保存新密码', path: 'password/reset', fields: ['email', 'code', 'password'] }
};
const labels = { email: '邮箱', nickname: '公开昵称', password: '密码', code: '邮件验证码' };

export async function renderReader(main, { url, signal, navigate }) {
  const paper = element('section', null, 'rd-panel rd-account');
  const next = articleReturnPath(url.searchParams.get('next'), location.origin);
  let email = '';
  main.replaceChildren(paper);
  document.title = '读者账户 · 春日部邮局';

  function account(reader) {
    const note = feedback();
    const logout = action('退出读者账户', async () => {
      logout.disabled = true;
      try {
        await api('/reader/session', { method: 'DELETE', signal });
      } catch (error) {
        if (signal.aborted || error.status !== 401) {
          if (!signal.aborted) note.textContent = error.message;
          return;
        }
      } finally { logout.disabled = false; }
      clearDrafts();
      email = '';
      showForm('login', '已退出读者账户。');
    });
    paper.replaceChildren(element('h1', '读者账户'), element('h2', reader.nickname),
      element('p', reader.email, 'rd-meta'), link(next ? '回到文章' : '浏览文章', next || '/articles'), logout, note);
  }

  function showForm(step, message = '') {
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
      if (key === 'code') { input.spellcheck = false; input.autocapitalize = 'none'; }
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
      if (step === 'verify' || step === 'reset') choice('重新获取验证码', step === 'verify' ? 'register' : 'forgot');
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
      send.disabled = true;
      for (const button of options.querySelectorAll('button')) button.disabled = true;
      note.textContent = '正在提交…';
      try {
        const result = await api('/reader/' + path, { method: 'POST', body, signal });
        if (signal.aborted) return;
        if (step === 'login') {
          if (next) await navigate(next);
          else account(result);
        } else if (step === 'register' || step === 'forgot') {
          showForm(step === 'register' ? 'verify' : 'reset', '请查收邮箱并粘贴验证码。');
        } else {
          showForm('login', step === 'verify' ? '注册成功，可以使用邮箱登录。' : '密码已更新，请重新登录。');
        }
      } catch (error) {
        if (!signal.aborted) note.textContent = error.message;
      } finally {
        send.disabled = false;
        for (const button of options.querySelectorAll('button')) button.disabled = false;
      }
    });
    paper.replaceChildren(heading, form, options);
    if (next) paper.append(link('返回原文', next));
  }

  async function load() {
    paper.replaceChildren(element('p', '正在读取账户…'));
    try {
      const reader = await currentReader(signal);
      if (!signal.aborted) reader ? account(reader) : showForm('login');
    } catch (error) {
      if (!signal.aborted) paper.replaceChildren(element('p', error.message), action('重试', load));
    }
  }
  await load();
}
