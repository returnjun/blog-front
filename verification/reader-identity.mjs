import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// 会创建两个读者及真实决定和留言，仅允许指向本地隔离实例及其 SMTP 收件箱。
const { BLOG_PREVIEW_URL, BLOG_QA_LOCAL_SMTP, BLOG_QA_PYTHON, BLOG_CHROME_EXECUTABLE,
  BLOG_PLAYWRIGHT_MODULE, QA_OUT } = process.env;
const base = 'http://127.0.0.1:15173';
assert.equal(BLOG_PREVIEW_URL?.replace(/\/$/, ''), base, '请设置 BLOG_PREVIEW_URL 指向本地验收实例');
assert.equal(BLOG_QA_LOCAL_SMTP, '1', '确认 SMTP 已接入本地测试收件箱后设置 BLOG_QA_LOCAL_SMTP=1');
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const { chromium } = createRequire(import.meta.url)(BLOG_PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ headless: true, executablePath: BLOG_CHROME_EXECUTABLE });
const runId = Date.now();
const date = '2026-11-07';
const article = 'qa-reading-tech';
const mine = '/reader/articles/' + article + '/comments';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const errors = [];
const reports = [];

try {
  const context = await browser.newContext({ baseURL: base, locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
    viewport: { width: 1366, height: 990 } });
  context.setDefaultTimeout(15000);
  const [account, board, reading, drafts] = await Promise.all([context.newPage(), context.newPage(), context.newPage(), context.newPage()]);
  for (const page of [account, board, reading, drafts]) page.on('pageerror', error => errors.push(error.message));
  async function evidence(page, name) {
    if (QA_OUT) await page.screenshot({ animations: 'disabled', path: join(QA_OUT, 'identity-' + name + '.png') });
  }
  async function api(path, data) {
    const url = '/api/v1' + path;
    const response = data ? await context.request.post(url, {
      headers: { 'X-Blog-Request': '1' }, data, maxRedirects: 0
    }) : await context.request.get(url, { maxRedirects: 0 });
    assert.equal(response.status(), 200, url + ' HTTP ' + response.status());
    const result = await response.json();
    assert.equal(result.code, '0000', result.info);
    return result.data;
  }
  async function register(index, nickname) {
    const email = 'photo-' + runId + index + '@example.test';
    const password = randomUUID();
    await api('/reader/registration', { email });
    const code = execFileSync(BLOG_QA_PYTHON || 'python', [join(root, 'verification/read-local-code.py'), email], { encoding: 'utf8' }).trim();
    assert.match(code, /^\d{6}$/);
    await api('/reader/verification', { email, code, nickname, password });
    return { email, nickname, password };
  }
  async function login(user, switchAccount = false) {
    await account.bringToFront();
    if (switchAccount) await button(account, '退出读者账户').click();
    else await account.goto('/reader');
    await account.locator('input[name=email]').fill(user.email);
    await account.locator('input[name=password]').fill(user.password);
    await button(account, '登录').click();
    await account.getByRole('heading', { name: user.nickname, exact: true }).waitFor();
    const profile = await api('/reader/session');
    assert.equal(profile.email, user.email);
    return profile.id;
  }
  async function submit(page, path, control, status) {
    await page.bringToFront();
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1' + path),
      control.click()
    ]);
    const result = await response.json();
    assert.equal(response.status(), status, result.info);
    assert.equal(await response.request().headerValue('x-blog-expected-author'), 'READER:' + originalId);
    assert.equal(result.code, status === 409 ? '0409' : '0000');
    if (status === 409) assert.match(result.info, /发言账号已切换/);
    reports.push({ path, status: response.status(), code: result.code, id: result.data?.id });
    return result.data;
  }

  const first = await register(1, '山茶读者');
  const second = await register(2, '云朵读者');
  // 从游客留言入口登录，验证首次输入、回跳后的编辑和刷新。账号页仍用于切换身份。
  const articlePath = '/articles/' + article + '#comments';
  const comments = reading.locator('#comments');
  const field = comments.locator('textarea');
  const guestDraft = '游客写下的评论 ' + runId;
  await reading.goto(articlePath);
  await field.fill(guestDraft);
  await reading.reload();
  assert.equal(await field.inputValue(), guestDraft);
  await button(comments, '登录后进行评论').click();
  await reading.locator('input[name=email]').fill(first.email);
  await reading.locator('input[name=password]').fill(first.password);
  await button(reading, '登录').click();
  await comments.getByText('以 ' + first.nickname + ' 的身份留言', { exact: true }).waitFor();
  assert.equal(new URL(reading.url()).hash, '#comments');
  assert.equal(await field.inputValue(), guestDraft);
  await evidence(reading, 'guest-to-reader');
  await account.goto('/reader');
  await account.getByRole('heading', { name: first.nickname, exact: true }).waitFor();
  const profile = await api('/reader/session');
  assert.equal(profile.email, first.email);
  const originalId = profile.id;
  const params = 'date=' + date + '&mine=true&as=READER';
  const title = '给书桌添一盏阅读灯 ' + runId;
  const detail = '先把型号和照片保存下来。';
  const draft = '留在原标签页的文章评论 ' + runId;
  await board.goto('/decisions?' + params);
  await button(board, '写下决定').click();
  const dialog = board.locator('.dc-compose[open]');
  await dialog.getByLabel('我决定').fill(title);
  await dialog.locator('textarea').fill(detail);
  await dialog.locator('input[type=file]').setInputFiles(join(root, 'public/assets/stamps.webp'));
  await dialog.locator('.dc-thumb').waitFor();
  // 在实际提交事件中采集表单状态，不拦截网络，也不依赖请求耗时。
  await dialog.locator('form').evaluate(form => {
    window.qaLocked = new Promise(resolve => form.addEventListener('submit', () => {
      resolve([...form.elements].every(control => control.disabled));
    }, { once: true }));
  });
  await field.fill(draft);
  await reading.reload();
  await comments.getByText('以 ' + first.nickname + ' 的身份留言', { exact: true }).waitFor();
  assert.equal(await field.inputValue(), draft);
  // 单独的标签页验证重新读取后也不会把原读者的草稿留给另一位读者。
  const isolated = drafts.locator('#comments textarea');
  const firstText = '第一位读者的未完成留言 ' + runId;
  const secondText = '第二位读者的未完成留言 ' + runId;
  await drafts.goto(articlePath);
  assert.equal(await isolated.inputValue(), '');
  await isolated.fill(firstText);
  const otherId = await login(second, true);
  assert.notEqual(originalId, otherId);
  await drafts.reload();
  await drafts.getByText('以 ' + second.nickname + ' 的身份留言', { exact: true }).waitFor();
  assert.equal(await isolated.inputValue(), '');
  await isolated.fill(secondText);
  await drafts.reload();
  assert.equal(await isolated.inputValue(), secondText);

  await submit(board, '/decisions', button(dialog, '发布决定'), 409);
  await dialog.getByText(/发言账号已切换/).waitFor();
  assert.equal(await board.evaluate(() => window.qaLocked), true);
  assert.equal(await dialog.getByLabel('我决定').inputValue(), title);
  assert.equal(await dialog.getByLabel('决定日期').inputValue(), date);
  assert.equal(await dialog.locator('textarea').inputValue(), detail);
  assert.equal(await dialog.locator('.dc-thumb').count(), 1);
  assert.ok(await dialog.getByLabel('我决定').isEditable());
  await evidence(board, 'decision-conflict');
  await submit(reading, mine, button(comments, '提交审核'), 409);
  await comments.getByText(/发言账号已切换/).waitFor();
  assert.equal(await field.inputValue(), draft);
  await evidence(reading, 'article-conflict');
  assert.equal((await api('/decisions?' + params)).total, 0);
  assert.equal((await api(mine)).total, 0);

  assert.equal(await login(first, true), originalId);
  await drafts.reload();
  await drafts.getByText('以 ' + first.nickname + ' 的身份留言', { exact: true }).waitFor();
  assert.equal(await isolated.inputValue(), firstText);
  await evidence(drafts, 'restored-draft');
  const pending = await submit(reading, mine, button(comments, '提交审核'), 200);
  assert.equal(pending.status, 'PENDING');
  assert.equal(pending.body, draft);
  await comments.locator('.rd-comment').filter({ hasText: draft }).waitFor();
  assert.equal((await api(mine)).items[0].id, pending.id);
  await reading.reload();
  assert.equal(await field.inputValue(), '');
  console.log('评论草稿已验证游客登录交接、刷新保留、跨账号/标签页隔离和提交清空');
  const created = await submit(board, '/decisions', button(dialog, '发布决定'), 200);
  assert.equal(created.title, title);
  assert.equal(created.detail, detail);
  assert.equal(created.images.length, 1);
  assert.equal(created.author.nickname, first.nickname);
  await board.getByRole('heading', { name: title, exact: true }).waitFor();
  await board.goto('/decisions?' + params + '&page=2');
  await button(board, '回到第一页').click();
  const post = board.locator('.dc-post').filter({ hasText: title });
  await post.waitFor();
  const query = new URL(board.url()).searchParams;
  assert.equal(query.get('date'), date);
  assert.equal(query.get('mine'), 'true');
  assert.equal(query.get('as'), 'READER');
  assert.equal(query.get('page') ?? '1', '1');
  assert.equal(await board.locator('.dc-day[aria-pressed=true]').getAttribute('data-date'), date);
  const reply = '阅读灯到了，晚上看书正合适。';
  await post.locator('.dc-discuss').click();
  await post.locator('.dc-first').waitFor();
  await post.getByLabel('留言内容').fill(reply);
  const thread = '/decisions/' + created.id + '/comments';
  const message = await submit(board, thread, button(post, '发送留言'), 200);
  await post.locator('.dc-message').filter({ hasText: reply }).waitFor();
  assert.equal((await api(thread)).items[0].id, message.id);
  assert.equal(message.author.nickname, first.nickname);
  await evidence(board, 'decision-message');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ originalId, otherId, reports, filteredPage: board.url(), errors }));
} finally {
  await browser.close();
}
