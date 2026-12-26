import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { get } from 'node:http';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// 启动真实前端代理，后端必须是正在运行的本机 Java 服务。
const backend = process.env.BACKEND_ORIGIN || 'http://127.0.0.1:8091';
assert.match(backend, /^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/);
const origin = 'https://blog.example.test:8443';
const service = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: '0', PUBLIC_ORIGIN: origin, BACKEND_ORIGIN: backend },
  stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true
});
try {
  const [line] = await once(createInterface({ input: service.stdout }), 'line');
  const url = new URL('/api/v1/admin/session', line.match(/http:\/\/127\.0\.0\.1:\d+/)[0]);
  const check = (from, host = new URL(origin).host) => new Promise((resolve, reject) => {
    const headers = { host, origin: from, 'x-forwarded-proto': 'http', 'x-forwarded-host': 'unrelated.invalid' };
    get(url, { headers, timeout: 5000 }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject).on('timeout', function () { this.destroy(new Error('接口超时')); });
  });
  assert.equal(await check(origin), 401, '同源匿名请求应抵达登录检查');
  assert.equal(await check('http://blog.example.test:8443'), 403);
  assert.equal(await check('https://blog.example.test'), 403);
  assert.equal(await check('https://unrelated.invalid'), 403);
  assert.equal(await check(origin, 'unrelated.invalid'), 421);
  console.log('已核对同源会话、协议、端口、来源域与 Host');
} finally {
  service.kill();
}
