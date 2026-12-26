// 服务端已读取的首屏公开内容只用一次，站内切页和后台请求照常访问 API。
const initial = typeof document === 'undefined' ? null : document.getElementById('public-snapshot');
const snapshot = initial ? JSON.parse(initial.textContent) : null;
initial?.remove();
const entry = snapshot && location.href;

export async function api(path, { method = 'GET', body, signal, expectedAuthor } = {}) {
  if (snapshot && method === 'GET' && entry === location.href && Object.hasOwn(snapshot, path)) {
    const data = snapshot[path];
    delete snapshot[path];
    return data;
  }
  const headers = { Accept: 'application/json' };
  const multipart = body instanceof FormData;
  if (method !== 'GET' && method !== 'HEAD') headers['X-Blog-Request'] = '1';
  if (expectedAuthor) headers['X-Blog-Expected-Author'] = expectedAuthor;
  if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/v1' + path, {
    method, headers,
    body: body === undefined || multipart ? body : JSON.stringify(body),
    credentials: 'same-origin',
    cache: 'no-store',
    signal
  });
  const result = await response.json().catch(error => {
    if (signal?.aborted) throw error;
    return null;
  });
  if (!response.ok || result?.code !== '0000') {
    const message = result?.info || result?.detail || '接口返回异常（HTTP ' + response.status + '）';
    throw Object.assign(new Error(message), { status: response.status, code: result?.code });
  }
  return result.data;
}
