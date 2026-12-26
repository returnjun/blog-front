// 浏览器会容忍缺少主机的斜杠、反斜杠等写法。友链只接受明确的站外 HTTP(S) 地址。
export function isFriendUrl(raw) {
  if (typeof raw !== 'string' || !/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(raw) ||
      /[\s\\\u0000-\u001f\u007f]/u.test(raw)) return false;
  try {
    const url = new URL(raw);
    return Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}
