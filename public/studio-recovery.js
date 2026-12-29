import { flash } from './studio-feedback.js';
import { formWarnings, passwordError } from './studio-account.js';

const bindPath = '/admin/recovery-email';
const resetPath = '/admin/password-recovery';

export function setupRecovery({ api, onReset }) {
  const dialog = document.querySelector('#recovery-dialog');
  const find = id => dialog.querySelector('#recovery-' + id);
  const form = find('form');
  const { warn, clearError } = formWarnings(form);
  const title = find('title').querySelector('span');
  const note = find('note');
  const request = find('request');
  const verify = find('verify');
  const steps = dialog.querySelectorAll('.st-recovery-steps li');
  const account = find('account');
  const email = find('email');
  const current = find('current');
  const code = find('code');
  const next = find('new');
  const confirm = find('confirm');
  const resend = find('resend');
  const submit = find('submit');
  const back = find('back');
  const close = dialog.querySelector('.dialog-close');
  const manage = document.querySelector('#manage-recovery-email');
  let binding, busy, controller, timer;
  // 弹窗关闭后仅保留本页的重发时间。账号、邮箱、验证码和密码均不写入存储。
  const cooldowns = new Map();
  const activePath = () => binding ? bindPath : resetPath;
  const coolingTime = () => Math.max(0, Math.ceil(((cooldowns.get(activePath()) || 0) - Date.now()) / 1000));

  async function showSummary(parent) {
    const summary = document.querySelector('#recovery-email-summary');
    const reading = new AbortController();
    parent.addEventListener('close', () => {
      reading.abort();
      if (!parent.open) {
        summary.textContent = '';
        manage.textContent = '管理邮箱';
      }
    }, { once: true });
    summary.textContent = '正在读取…';
    manage.textContent = '管理邮箱';
    try {
      const status = await api(bindPath, { signal: reading.signal });
      if (reading.signal.aborted) return;
      summary.textContent = status.bound ? '已绑定 ' + status.maskedEmail : '尚未绑定，忘记密码时将无法通过邮件找回。';
      manage.textContent = status.bound ? '更换邮箱' : '绑定邮箱';
    } catch {
      if (!reading.signal.aborted) summary.textContent = '暂时无法读取邮箱状态。';
    }
  }

  function updateResend() {
    const seconds = coolingTime();
    resend.disabled = busy || seconds > 0;
    resend.textContent = seconds ? seconds + ' 秒后重发' : '重新发送';
    if (binding && !request.hidden && !busy) {
      submit.disabled = seconds > 0;
      submit.textContent = seconds ? seconds + ' 秒后重发' : '发送验证码';
    }
    if (!seconds) clearInterval(timer);
  }

  function setBusy(value) {
    busy = value;
    form.setAttribute('aria-busy', String(value));
    request.disabled = value || request.hidden;
    verify.disabled = value || verify.hidden;
    close.disabled = back.disabled = submit.disabled = value;
    submit.textContent = value ? '请稍候…' : !request.hidden ? '发送验证码' : binding ? '确认绑定' : '重置密码';
    updateResend();
  }

  function showStep(second, existing = false) {
    clearError();
    request.hidden = second;
    verify.hidden = !second;
    for (const [i, step] of steps.entries()) {
      if (i === Number(second)) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    }
    back.textContent = second ? '上一步' : '取消';
    setBusy(false);
    clearInterval(timer);
    if (coolingTime()) timer = setInterval(updateResend, 1000);
    if (second) {
      current.value = '';
      if (binding) note.textContent = (existing ? '请填写发送至 ' + email.value + ' 的验证码。' :
        '验证码已发送至 ' + email.value + '。') + '确认绑定前，原有设置保持不变。';
      else note.textContent = (existing ? '请填写已绑定邮箱中最新的找回验证码。' :
        '若账号与已绑定邮箱匹配，验证码将发送至该邮箱。') + '重置后所有设备的写作台均需重新登录。';
    }
    if (dialog.open) (second ? code : binding || account.value ? email : account).focus();
  }

  function open(bind, username = '') {
    if (dialog.open) return;
    binding = bind;
    controller?.abort();
    controller = new AbortController();
    form.reset();
    account.value = username;
    title.textContent = bind ? '绑定找回邮箱' : '找回密码';
    find('email-label').textContent = bind ? '找回邮箱' : '已绑定的找回邮箱';
    for (const field of [account, current, next, confirm]) {
      const hidden = field === current ? !bind : bind;
      field.disabled = field.closest('.st-field').hidden = hidden;
    }
    note.textContent = bind ? '请先验证当前密码，再用邮件验证码确认邮箱。' :
      '请填写写作台账号和提前绑定的找回邮箱。读者注册邮箱不会自动绑定。';
    showStep(false);
    dialog.showModal();
    (bind || username ? email : account).focus();
  }

  async function openBinding() {
    open(true);
    const { signal } = controller;
    try {
      const status = await api(bindPath, { signal });
      if (signal.aborted || request.hidden || busy) return;
      if (status.bound) {
        title.textContent = '更换找回邮箱';
        find('email-label').textContent = '新邮箱';
        note.textContent = '当前已绑定 ' + status.maskedEmail + '。新邮箱验证成功前，原邮箱仍然有效。';
      }
    } catch (error) {
      if (!signal.aborted && !request.hidden && !busy) warn(null, error.message);
    }
  }

  function goBack() {
    code.value = '';
    note.textContent = binding ? '请输入当前密码重新发送验证码。新邮箱验证成功前，原有设置保持不变。'
      : '请核对写作台账号和已绑定的找回邮箱。';
    showStep(false);
    if (binding) current.focus();
  }

  function checkAddress() {
    account.value = account.value.trim();
    email.value = email.value.trim();
    if (!binding && !account.value) return warn(account, '请填写写作台账号。');
    if (!email.value || !email.validity.valid) return warn(email, '请填写有效的邮箱地址。');
    return true;
  }

  async function send() {
    if (!checkAddress()) return;
    if (binding && !current.value) return warn(current, '请填写当前写作台密码。');
    const path = activePath();
    const body = binding ? { email: email.value, currentPassword: current.value } : { username: account.value, email: email.value };
    setBusy(true);
    const { signal } = controller;
    try {
      await api(path + '/code', { method: 'POST', body, signal });
      if (signal.aborted || !dialog.open) return;
      cooldowns.set(path, Date.now() + 60000);
      code.value = '';
      showStep(true);
    } catch (error) {
      if (signal.aborted || !dialog.open) return;
      setBusy(false);
      current.value = '';
      warn(null, error.status ? error.message : '暂时无法确认发送结果，请检查网络后重试。');
      if (binding) current.focus();
    }
  }

  async function finish() {
    if (!/^[0-9]{6}$/.test(code.value)) return warn(code, '请填写邮件中的 6 位数字验证码。');
    if (!binding) {
      const problem = passwordError(next, confirm);
      if (problem) return warn(...problem);
    }
    const username = account.value;
    const body = { email: email.value, code: code.value };
    if (!binding) Object.assign(body, { username, newPassword: next.value });
    const { signal } = controller;
    setBusy(true);
    try {
      const status = await api(activePath(), { method: binding ? 'PUT' : 'POST', body, signal });
      if (signal.aborted || !dialog.open) return;
      cooldowns.delete(activePath());
      dialog.close();
      if (binding) flash('找回邮箱已绑定', { detail: status.maskedEmail });
      else onReset(username);
    } catch (error) {
      if (signal.aborted || !dialog.open) return;
      setBusy(false);
      warn(null, error.status ? error.message : '无法确认操作结果，请检查网络后重新核实。');
      code.focus();
      code.select();
    }
  }

  manage.addEventListener('click', () => {
    manage.closest('dialog').close();
    openBinding();
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    controller.abort();
    clearInterval(timer);
    form.reset();
    note.textContent = '';
  });
  back.addEventListener('click', () => verify.hidden ? dialog.close() : goBack());
  code.addEventListener('paste', event => {
    const digits = event.clipboardData?.getData('text').trim();
    if (!/^[0-9]{6}$/.test(digits)) return;
    event.preventDefault();
    code.value = digits;
    clearError();
  });
  find('existing').addEventListener('click', () => {
    clearError();
    if (checkAddress()) showStep(true, true);
  });
  resend.addEventListener('click', () => {
    if (busy || coolingTime()) return;
    clearError();
    if (binding) goBack();
    else send();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (busy || submit.disabled || !dialog.open) return;
    clearError();
    if (verify.hidden) send();
    else finish();
  });
  return { openBinding, openReset: username => open(false, username), showSummary };
}
