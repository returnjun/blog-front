// 与服务端一致，按 Unicode 码点计数。保留完整粘贴值，超限时拦截提交。
// 原生 maxlength 会按 UTF-16 码元计数，静默截断含有表情的有效文字。
export function validateLength(control, label, limit) {
  let count = 0;
  for (const ch of control.value.trim()) if (++count > limit) break;
  const error = count > limit ? label + '最多 ' + limit + ' 字，请缩短后再提交。' : '';
  control.setCustomValidity(error);
  control.setAttribute('aria-invalid', String(!!error));
  return error;
}
