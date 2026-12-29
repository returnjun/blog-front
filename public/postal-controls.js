// 程序恢复页宽、切换静音及播放进度更新时，浏览器不会触发 input。
export function paintRange(input) {
  const min = Number(input.min);
  const span = Number(input.max || 100) - min;
  const share = span > 0 ? (input.valueAsNumber - min) / span : 0;
  input.style.setProperty('--range-fill', share * 100 + '%');
}
