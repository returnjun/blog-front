import http from 'node:http';
import path from 'node:path';
import { isIP } from 'node:net';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { servePublic } from './seo.mjs';

const frontendDir = fileURLToPath(new URL('./public/', import.meta.url));
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 5173);
const backend = new URL(process.env.BACKEND_ORIGIN || 'http://127.0.0.1:8091');
if (backend.protocol !== 'http:' || backend.pathname !== '/' || backend.search || backend.hash || backend.username || backend.password) {
  throw new Error('BACKEND_ORIGIN 应为 HTTP 服务地址，例如 http://127.0.0.1:8091');
}

const publicOrigin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN) : null;
if (publicOrigin && (!['http:', 'https:'].includes(publicOrigin.protocol) || publicOrigin.pathname !== '/' ||
    publicOrigin.search || publicOrigin.hash || publicOrigin.username || publicOrigin.password)) {
  throw new Error('PUBLIC_ORIGIN 应为网站对外的完整源地址，例如 https://blog.example.com');
}
const trustedProxy = process.env.TRUSTED_PROXY_IP?.trim() || '';
if (trustedProxy && !isIP(trustedProxy)) throw new Error('TRUSTED_PROXY_IP 应为前置代理连接 Node 的 IP 地址');

const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon',
  '.avif': 'image/avif', '.woff2': 'font/woff2', '.woff': 'font/woff'
};
const publicPage = /^\/(?:articles(?:\/[^/]+)?|projects(?:\/[^/]+)?|tools(?:\/(?:focus|future-letter))?|catalog\/tools\/[^/]+|albums(?:\/[1-9]\d*)?|about|reader|decisions)?\/?$/;
const studioPage = /^\/admin(?:\/(?:index\.html|(?:articles|projects|tools)(?:\/(?:new|[1-9]\d*))?|ai|drafts|series|media|music|albums|about|settings|comments|friend-links))?\/?$/;
const backendPrefix = /^\/(?:api|media)(?:\/|$)/;

function fail(res, status, detail) {
  if (res.destroyed) return;
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { 'Content-Type': 'application/problem+json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ status, detail }));
}

function endToEndHeaders(headers) {
  const clean = { ...headers };
  const connectionFields = (headers.connection || '').toLowerCase().split(',').map(name => name.trim());
  for (const name of ['connection', 'keep-alive', 'proxy-connection', 'proxy-authenticate',
    'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', ...connectionFields]) {
    delete clean[name];
  }
  return clean;
}

function proxy(req, res, pathname) {
  // Connect to the backend while retaining the browser's Host, Origin and HttpOnly session cookie.
  const headers = endToEndHeaders(req.headers);
  for (const name of Object.keys(headers)) {
    if (name === 'forwarded' || name.startsWith('x-forwarded-')) delete headers[name];
  }
  // TLS 在上游终止时，用配置的公网站点源恢复协议，绝不透传请求自带的转发头。
  if (publicOrigin) {
    headers.host = publicOrigin.host;
    headers['x-forwarded-proto'] = publicOrigin.protocol.slice(0, -1);
    headers['x-forwarded-port'] = publicOrigin.port || (publicOrigin.protocol === 'https:' ? '443' : '80');
  }
  const peer = req.socket.remoteAddress?.replace(/^::ffff:(?=\d+\.)/i, '');
  const client = headers['x-real-ip'];
  delete headers['x-real-ip'];
  if (peer) headers['x-forwarded-for'] = peer === trustedProxy && isIP(client || '') ? client : peer;
  const upstream = http.request(backend, { method: req.method, path: req.url, headers }, incoming => {
    const outgoing = endToEndHeaders(incoming.headers);
    if (pathname.startsWith('/api/') && !/^\/api\/v1\/albums\/\d+\/photos\/\d+$/.test(pathname)) {
      outgoing['x-robots-tag'] = 'noindex';
    }
    res.writeHead(incoming.statusCode, outgoing);
    pipeline(incoming, res, () => {});
  });
  const aiMessage = req.method === 'POST' && /^\/api\/v1\/admin\/ai\/conversations\/[1-9]\d*\/messages\/?$/.test(pathname);
  upstream.setTimeout(aiMessage ? 300000 : 30000, () => upstream.destroy(new Error('后端响应超时')));
  upstream.on('error', () => fail(res, 502, '暂时连不上博客服务，请稍后重试。'));
  res.on('close', () => upstream.destroy());
  req.on('error', () => upstream.destroy());
  req.pipe(upstream);
}

async function serve(req, res) {
  if (!req.url.startsWith('/') || req.url.startsWith('//')) return fail(res, 400, '请求路径无效');
  let pathname;
  try {
    pathname = decodeURIComponent(req.url.split('?')[0]);
  } catch {
    return fail(res, 400, '请求路径编码无效');
  }
  if (/[\\:\x00-\x1f]/.test(pathname) || pathname.split('/').some(part => part.startsWith('.'))) {
    return fail(res, 400, '请求路径无效');
  }
  if (publicOrigin && req.headers.host?.toLowerCase() !== publicOrigin.host) {
    return fail(res, 421, '请求域名与站点配置不一致');
  }
  if (backendPrefix.test(pathname)) return proxy(req, res, pathname);
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.setHeader('Allow', 'GET, HEAD');
    return fail(res, 405, '页面只支持读取');
  }
  if (publicPage.test(pathname) || ['/index.html', '/sitemap.xml', '/robots.txt'].includes(pathname)) {
    // 生产域名来自配置，本地预览只识别回环地址。
    const local = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(req.headers.host)
      ? req.headers.host : '127.0.0.1:' + req.socket.localPort;
    return servePublic(req, res, pathname, publicOrigin?.origin || 'http://' + local, backend);
  }
  const resource = studioPage.test(pathname) ? 'studio.html' : pathname;
  if (resource === 'studio.html' || pathname === '/studio.html') res.setHeader('X-Robots-Tag', 'noindex');
  const file = path.join(frontendDir, resource);
  let info;
  try {
    info = await stat(file);
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
  }
  if (!info?.isFile()) return fail(res, 404, '找不到这个页面或文件。');
  res.writeHead(200, {
    'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff'
  });
  if (req.method === 'HEAD') return res.end();
  pipeline(createReadStream(file), res, () => {});
}

const server = http.createServer((req, res) => {
  serve(req, res).catch(() => fail(res, 500, '页面读取失败'));
});
server.on('error', error => {
  console.error('前端未能启动：' + error.message);
  process.exitCode = 1;
});
server.listen(port, host, () => {
  console.log('博客前端 http://' + host + ':' + server.address().port + '/');
});
