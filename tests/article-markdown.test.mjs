import assert from 'node:assert/strict';
import test from 'node:test';
import MarkdownIt from '../public/vendor/markdown-it/markdown-it.mjs';
import { firstLocalImage, formatMediaMarkdown, renderArticleMarkdown, safeMediaInsertion, splitMediaMarkdown } from '../public/article-markdown.js';

const commonMark = new MarkdownIt({ html: false, linkify: false, typographer: false });

test('作品预览只选正文第一张真正显示的本地图片，保留链接内图片的说明', () => {
  const text = [
    '`![示例](/media/11)`', '~~~md\n![代码](/media/12)\n~~~', '[视频](/media/13#video)',
    '[链接](/media/14)', '![外链](https://example.com/media/15)', '![其他资源](/media/16?preview=true)'
  ].join('\n\n');
  assert.equal(firstLocalImage(text), null);
  const source = text + '\n\n[![首页**记录**](/media/31)](/media/31)\n\n![趋势](/media/32)';
  assert.deepEqual(firstLocalImage(source), { src: '/media/31', alt: '首页记录' });
  const image = formatMediaMarkdown({ kind: 'image', src: '/media/28', alt: '阅读器' });
  assert.deepEqual(firstLocalImage(image), { src: '/media/28', alt: '阅读器' });
});

test('图注、描述和换行经过编辑器、Markdown 和访客页后仍对应同一张图', () => {
  const alt = '图 [甲] 的 *原字* &amp; "引号" <符号>';
  const caption = '观察 [左上角] 的 "200" 和反斜杠 \\，<标签> 与 &lt; 保持原样';
  const mark = formatMediaMarkdown({ kind: 'image', src: '/media/41', alt, caption });
  const source = '第一段\r\n\r\n' + mark + '\r\n\r\n下一段\r\n';
  const [first, image, last] = splitMediaMarkdown(source);
  assert.deepEqual([first.raw, last.raw], ['第一段\r\n\r\n', '\r\n\r\n下一段\r\n']);
  assert.deepEqual(image, { raw: mark, kind: 'image', src: '/media/41', alt, caption, marked: true });
  assert.equal([first, image, last].map(part => part.raw).join(''), source);
  const html = renderArticleMarkdown(source);
  assert.ok(html.includes('<img src="/media/41" alt="' + commonMark.utils.escapeHtml(alt) + '">'));
  assert.ok(html.includes('<figcaption>' + commonMark.utils.escapeHtml(caption) + '</figcaption>'));
  assert.ok(html.endsWith('<p>下一段</p>\n'));
});

test('本地视频在正文原地播放，静止加载，回退链接可打开原文件', () => {
  for (const alt of ['', '演示 <窗口> [A]']) {
    const mark = formatMediaMarkdown({ kind: 'video', src: '/media/234', alt, caption: '保存操作' });
    const html = renderArticleMarkdown(mark);
    assert.equal(splitMediaMarkdown(mark)[0].kind, 'video');
    assert.match(html, /<video controls playsinline preload="metadata"[^>]* src="\/media\/234">/);
    assert.ok(html.includes('aria-label="' + commonMark.utils.escapeHtml(alt || '视频') + '"'));
    assert.doesNotMatch(html, /autoplay/);
    assert.ok(html.includes('<a href="/media/234">打开视频</a></video>'));
    assert.ok(html.includes('<figcaption>保存操作</figcaption>'));
    assert.equal(renderArticleMarkdown(mark, false), commonMark.render(mark));
  }
});

test('既有 Markdown 保留标准渲染，行内图、链接、代码、列表和引用不会拆成独立图片', () => {
  const examples = [
    '![封面示意](/media/2 "原来的提示文字")',
    '正文 ![旧图](/media/2) 后面仍有文字',
    '[普通视频链接](/media/42)',
    '~~~markdown\n![文本里的例子](/media/8#image)\n~~~',
    '    [视频示例](/media/5#video)',
    '> ![引用里的图](/media/2#image)',
    '- ![项目里的图](/media/2#image)',
    '![外链](https://example.org/media/3#image)',
    '[外部视频](https://example.org/media/42#video)',
    '![引用图][旧图]\n\n[旧图]: /media/4 "标题"',
    '[链接一](/media/42#video) [链接二](/media/43#video)',
    '<video src="/media/42"></video>'
  ];
  for (const source of examples) {
    assert.equal(renderArticleMarkdown(source), commonMark.render(source), source);
    const parts = splitMediaMarkdown(source);
    assert.equal(parts.map(part => part.raw).join(''), source);
    if (source !== examples[0]) assert.deepEqual(parts, [{ kind: 'text', raw: source }], source);
  }
  const old = splitMediaMarkdown(examples[0])[0];
  assert.equal(old.kind, 'image');
  assert.equal(old.caption, '');
});

test('只允许本地媒体地址，图注和视频描述不能插入 HTML', () => {
  for (const src of ['//host/media/3', '/media/10?a=1', 'https://example.org/media/1', '/media/0', '/media/3#anything']) {
    assert.throws(() => formatMediaMarkdown({ kind: 'video', src }), /本地图片或视频地址/);
  }
  const raw = formatMediaMarkdown({ kind: 'video', src: '/media/1', alt: '" <属性>', caption: '<b>文本</b>' });
  const html = renderArticleMarkdown(raw);
  assert.ok(html.includes('aria-label="&quot; &lt;属性&gt;"'));
  assert.ok(html.includes('<figcaption>&lt;b&gt;文本&lt;/b&gt;</figcaption>'));
  assert.equal(renderArticleMarkdown('[远程](//example.org/media/1#video)'), '<p><a href="//example.org/media/1#video">远程</a></p>\n');
});

test('没有正文、多个相邻媒体和不同换行符均可无损往返', () => {
  for (const newline of ['\n', '\r\n', '\r']) {
    const input = ['![a](/media/4)', '', '[b](/media/8#video "片段")', ''].join(newline);
    assert.deepEqual(splitMediaMarkdown(input).map(part => part.kind), ['image', 'text', 'video', 'text']);
    assert.equal(splitMediaMarkdown(input).map(part => part.raw).join(''), input);
  }
  assert.deepEqual(splitMediaMarkdown(''), [{ kind: 'text', raw: '' }]);
});

test('代码、表格、列表、引用、标题与链接定义中插图不会截断已有结构', () => {
  const mark = formatMediaMarkdown({ kind: 'image', src: '/media/8' });
  for (const block of [
    '~~~js\r\nconst key = 4;\r\n~~~',
    '    const key = 4;',
    '| key | other |\n| --- | --- |\n| a | b |',
    '- key\n- other',
    '> key\n> other',
    '### key',
    '[key]: /articles/test\n  "提示"'
  ]) {
    const source = '开始\n\n' + block + '\n\n结束';
    const start = source.indexOf('key');
    const anchor = safeMediaInsertion(source, start, start + 3);
    assert.equal(anchor.start, source.indexOf(block) + block.length, block);
    assert.equal(anchor.start, anchor.end);
    const changed = source.slice(0, anchor.start) + '\n\n' + mark + source.slice(anchor.end);
    assert.equal(splitMediaMarkdown(changed).filter(p => p.kind === 'image').length, 1);
    assert.ok(changed.includes(block));
  }
});

test('普通文字保留光标和选区；未闭合的代码围栏可在保全示例的情况下插图', () => {
  assert.deepEqual(safeMediaInsertion('第一段文字', 2, 4), { start: 2, end: 4 });
  const open = '第一段\n\n~~~java\nconst key = 4;\n';
  for (const point of [open.indexOf('key'), open.length]) {
    assert.deepEqual(safeMediaInsertion(open, point, point), { start: 5, end: 5 });
  }
  const cross = '开始\n\n### aaa\n\n> bbb\n\n结束';
  const after = cross.indexOf('bbb') + 3;
  assert.deepEqual(safeMediaInsertion(cross, 1, after - 1), { start: after, end: after });
});

test('旧稿《在书里留一张能接着读的纸条》式的单换行插图可视化，临近文本和访客 HTML 仍按原文', () => {
  const image = '![一张留着铅笔字迹的窄纸条夹在摊开的书页间](/media/4)';
  const source = '那个卖伞的人就能把注意力领回去。\n' + image + '\n再读时顺着这个问题往下翻。';
  const [before, media, after] = splitMediaMarkdown(source);
  assert.deepEqual(media, { kind: 'image', src: '/media/4', alt: '一张留着铅笔字迹的窄纸条夹在摊开的书页间', caption: '', marked: false, raw: image });
  assert.equal(before.raw + media.raw + after.raw, source);
  assert.equal(before.raw.at(-1), '\n');
  assert.equal(after.raw[0], '\n');
  assert.equal(renderArticleMarkdown(source), commonMark.render(source));
});

test('多行代码、链接中的同形标记和非独占一行的图片不转换；同段其他真实图片仍可视化', () => {
  const fake = '![假](/media/4)';
  const real = '![真](/media/5)';
  for (const middle of [
    '`多行代码\n' + fake + '\n结束`',
    '[跨行链接\n' + fake + '\n末尾](/articles/sample)',
    '**强调内的\n' + fake + '\n文字**',
    fake + ' 与另一张 ' + fake,
    '正文中 ' + fake
  ]) {
    const source = ['开始', middle, real, '后文'].join('\r\n');
    const parts = splitMediaMarkdown(source);
    assert.deepEqual(parts.filter(p => p.kind === 'image').map(p => p.src), ['/media/5'], middle);
    assert.equal(parts.map(p => p.raw).join(''), source);
    assert.equal(renderArticleMarkdown(source), commonMark.render(source));
  }
});
