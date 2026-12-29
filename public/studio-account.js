// 保留原生密码输入与自动填充。显示密码只对本次打开的表单有效。
function addReveal(container, mark) {
  const input = container.querySelector('input');
  const label = input.labels[0].textContent;
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-controls', input.id);
  function reveal(visible) {
    input.type = visible ? 'text' : 'password';
    button.setAttribute('aria-label', (visible ? '隐藏' : '显示') + label);
    button.replaceChildren(mark(visible ? 'eye-off' : 'eye'));
  }
  button.addEventListener('click', () => reveal(input.type === 'password'));
  input.form.addEventListener('reset', () => reveal(false));
  reveal(false);
  container.append(button);
}

export function formWarnings(form) {
  const error = form.querySelector('[role=alert]');
  function clearError() {
    error.textContent = '';
    for (const field of form.querySelectorAll('[aria-invalid]')) {
      field.removeAttribute('aria-invalid');
      field.removeAttribute('aria-errormessage');
    }
  }
  function warn(field, message) {
    error.textContent = message;
    if (!field) return;
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-errormessage', error.id);
    field.focus();
  }
  form.addEventListener('input', clearError);
  form.addEventListener('reset', clearError);
  return { warn, clearError };
}

export function passwordError(newPassword, confirmation, current) {
  const next = newPassword.value;
  if (!next.trim() || Array.from(next).length < 12) return [newPassword, '新密码至少需要 12 个字符，不能全为空格。'];
  if (new TextEncoder().encode(next).length > 72) return [newPassword, '新密码超过 72 字节，请缩短后再试。'];
  if (current === next) return [newPassword, '请使用与当前密码不同的新密码。'];
  if (next !== confirmation.value) return [confirmation, '两次填写的新密码不一致。'];
}

export function setupAccount({ trigger, api, getUser, onChanged, mark, recovery }) {
  const dialog = document.querySelector('#password-dialog');
  const form = dialog.querySelector('form');
  const { currentPassword, newPassword, confirmation } = form.elements;
  const { warn, clearError } = formWarnings(form);
  const submit = form.querySelector('[type=submit]');
  let user;
  let saving = false;
  for (const container of document.querySelectorAll('.st-secret')) addReveal(container, mark);

  function setSaving(value) {
    saving = value;
    for (const node of dialog.querySelectorAll('input, button')) node.disabled = value;
    submit.textContent = value ? '正在修改…' : '确认修改';
    form.setAttribute('aria-busy', String(value));
  }
  trigger.addEventListener('click', () => {
    if (saving || dialog.open) return;
    user = getUser();
    if (!user) return;
    form.elements.accountName.value = user.username;
    dialog.showModal();
    recovery.showSummary(dialog);
  });
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    form.reset();
    user = null;
  });
  for (const close of dialog.querySelectorAll('.dialog-close, .st-actions [type=button]')) {
    close.addEventListener('click', () => dialog.close());
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || !dialog.open || !user) return;
    clearError();
    const current = currentPassword.value;
    const next = newPassword.value;
    if (!current) return warn(currentPassword, '请填写当前密码。');
    const problem = passwordError(newPassword, confirmation, current);
    if (problem) return warn(...problem);
    const owner = user;
    setSaving(true);
    try {
      await api('/admin/password', { method: 'PUT', body: { currentPassword: current, newPassword: next } });
      onChanged(owner);
    } catch (failure) {
      if (!dialog.open) return;
      warn(null, failure.status ? failure.message : '未能确认修改结果，请检查网络并重新登录。');
      currentPassword.value = '';
    } finally {
      setSaving(false);
      if (dialog.open) currentPassword.focus();
    }
  });
}
