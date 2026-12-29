// 与服务端一致，按 Unicode 码点计数。保留完整粘贴值，超限时拦截提交。
// 原生 maxlength 会按 UTF-16 码元计数，静默截断含有表情的有效文字。
function textLength(value) {
  let count = 0;
  for (const ch of value.trim()) count++;
  return count;
}

export function bindLengthCounter(control, caption, limit) {
  const counter = document.createElement('small');
  counter.className = 'st-field-count';
  counter.setAttribute('aria-hidden', 'true');
  caption.append(counter);
  function refresh() {
    const count = textLength(control.value);
    counter.textContent = count > limit ? '超出 ' + (count - limit) + ' 字' : count + ' / ' + limit;
    counter.dataset.state = count > limit ? 'over' : count >= limit * .9 ? 'near' : 'normal';
  }
  control.addEventListener('input', refresh);
  refresh();
  return refresh;
}

export function validateLength(control, label, limit) {
  const error = textLength(control.value) > limit ? label + '最多 ' + limit + ' 字，请缩短后再提交。' : '';
  control.setCustomValidity(error);
  control.setAttribute('aria-invalid', String(!!error));
  return error;
}
