import { ask } from './studio-feedback.js';

// 复用写作台确认框。保留触发按钮的焦点，只有明确确认后才锁定并提交。
export async function removeAfterConfirm(control, { label, kind, text, signal }, remove) {
  if (signal.aborted || control.disabled || !control.isConnected) return;
  const preview = document.createElement('blockquote');
  preview.className = 'rd-removal-preview';
  preview.dir = 'auto';
  preview.textContent = text;
  const approved = await ask({
    title: label + '这条' + kind + '？',
    message: kind === '决定' ? label + '后，这条决定和相关留言都将不再显示。'
      : label + '后，其他人将看不到这条' + kind + '。',
    content: preview, confirmLabel: label + kind, tone: 'danger',
    icon: kind === '决定' ? 'flag' : 'chat', signal
  });
  // 等待确认时，切页会中止 signal，列表刷新也可能已经替换了原来的条目。
  if (!approved || signal.aborted || control.disabled || !control.isConnected) return;
  control.disabled = true;
  control.setAttribute('aria-busy', 'true');
  control.textContent = label + '中…';
  try { await remove(); }
  finally {
    control.textContent = label;
    control.removeAttribute('aria-busy');
    control.disabled = false;
  }
}
