import test from 'node:test';
import assert from 'node:assert/strict';
import { articleMetadata, articlePath, pageHead, scriptJson, seoSiteName } from '../public/seo-meta.js';
import { toolDestination } from '../public/pocket.js';

const address = route => new URL(route, 'https://blog.example.test');

test('工具列表与首页仅对两个准确的应用入口直达，改网址标识不影响直达，其他入口先看详情', () => {
  for (const [entryUrl, name] of [['/tools/focus', 'pocket-focus'], ['/tools/future-letter', 'pocket-future']]) {
    const route = toolDestination({ entryUrl, slug: 'renamed' });
    assert.equal(route.path, entryUrl);
    assert.equal(route.className, name);
    assert.match(route.picture.src, /^\/assets\/pocket-.+\.svg$/);
  }
  for (const entryUrl of ['/tools/focus/', '/tools/focus?mode=work', '/tools/other', 'https://example.com/tools/focus', null]) {
    const route = toolDestination({ entryUrl, slug: 'focus' });
    assert.equal(route.path, '/catalog/tools/focus');
    assert.equal(route.picture, null);
  }
});

test('自动摘要优先使用手写摘要，回退到去除代码块和图片的正文，截断不破坏 Unicode', () => {
  const bodyMarkdown = '# 标题\n~~~java\nreturn 42;\n~~~\n![图](photo.jpg)\n读[原文](/about)。';
  assert.equal(articleMetadata({ bodyMarkdown, summary: ' **我的摘要** ' }).description, '我的摘要');
  assert.equal(articleMetadata({ bodyMarkdown }).description, '标题 读原文。');
  assert.equal(articleMetadata({ bodyMarkdown: '📮'.repeat(151) }).description, '📮'.repeat(149) + '…');
  assert.equal(seoSiteName({ site_name: '我的个人网站' }), '春日部邮局');
  assert.equal(seoSiteName({ site_name: ' 山间邮局 ' }), '山间邮局');
});

test('只保留真实分页，忽略跟踪参数，筛选、错误和账户页不能收录', () => {
  const page = pageHead(address('/articles/?page=2&utm_source=abc'));
  assert.equal(page.noIndex, false);
  assert.match(page.html, /rel="canonical" href="https:\/\/blog\.example\.test\/articles\?page=2"/);
  for (const path of ['/articles?tag=java', '/articles?keyword=a', '/reader', '/tools/future-letter']) {
    assert.equal(pageHead(address(path)).noIndex, true);
  }
  for (const status of [404, 503]) {
    const failed = pageHead(address('/articles/missing'), {}, undefined, status);
    assert.equal(failed.noIndex, true);
    assert.doesNotMatch(failed.html, /canonical|BlogPosting/);
  }
});

test('关于页只有一个地址且不声明为文章', () => {
  assert.equal(articlePath('about'), '/about');
  const { html } = pageHead(address('/articles/about'), {}, { articleType: 'PAGE', title: '关于我', slug: 'about' });
  assert.match(html, /rel="canonical" href="https:\/\/blog\.example\.test\/about"/);
  assert.doesNotMatch(html, /BlogPosting/);
});

test('自定义文案只影响搜索展示，JSON 与 HTML 各自转义并保留原文标题', () => {
  const title = '正文</script><b>“你好”</b>';
  const seo = { title: '短标题 & 示例', description: '引用 "文字" <标签>', coverAlt: '落日', noIndex: true };
  const { html, noIndex } = pageHead(address('/articles/post?ref=home'), {}, {
    title, articleType: 'TECH', slug: 'post', seo, coverMediaId: 35
  });
  assert.equal(noIndex, true);
  assert.match(html, /短标题 &amp; 示例/);
  assert.match(html, /引用 &quot;文字&quot; &lt;标签&gt;/);
  assert.match(html, /property="og:image:alt" content="落日"/);
  assert.doesNotMatch(html, /<b>|ref=home/);
  const data = JSON.parse(html.match(/type="application\/ld\+json">(.+?)<\/script>/)[1]);
  assert.equal(data.headline, title);
  assert.equal(data.description, seo.description);
  assert.deepEqual(data.image, ['https://blog.example.test/media/35']);
  assert.equal(JSON.parse(scriptJson(title)), title);
});
