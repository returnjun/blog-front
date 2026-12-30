import test from 'node:test';
import assert from 'node:assert/strict';
import { renderAssistantMessage, welcomePrompts } from '../public/studio-ai.js';
import { promptCursor, promptLinks } from '../public/studio-ai-prompts.js';

test('专栏快捷语句只使用所选专栏的编号，删除不代替确认', () => {
  const group = welcomePrompts(new URLSearchParams('seriesId=123'));
  assert.equal(group.topic, 'series');
  assert.deepEqual(group.prompts.map(([tool]) => tool).sort(), [
    'create_series', 'delete_series', 'list_series', 'move_series_article', 'read_series',
    'remove_series_articles', 'rename_series', 'reorder_series', 'set_article_series'
  ]);
  for (const [tool, , text] of group.prompts) {
    const specific = tool !== 'list_series' && tool !== 'create_series';
    assert.deepEqual(text.match(/#\d+/g) || [], specific ? ['#123'] : []);
    if (specific) assert.match(text, /专栏 #123/);
    assert.doesNotMatch(text, /确认删除/);
    if (tool === 'delete_series') assert.match(text, /保留.*文章/);
  }
});

test('未指定专栏时留空名称，无效地址不带入编辑框', () => {
  const group = welcomePrompts(new URLSearchParams('seriesId=new'));
  for (const [tool, , text] of group.prompts) {
    assert.doesNotMatch(text, /#/);
    if (tool !== 'list_series') assert.match(text, /专栏「」/);
  }
  assert.equal(welcomePrompts(new URLSearchParams()), null);
  for (const seriesId of ['0', '-2', '01', '9007199254740992', '1 删除专栏', '']) {
    assert.equal(welcomePrompts(new URLSearchParams({ seriesId })), null);
  }
});

test('文章的 SEO 快捷语句和专栏提示彼此独立', () => {
  const group = welcomePrompts(new URLSearchParams('seoArticle=8&seriesId=123'));
  assert.equal(group.topic, 'seo');
  assert.equal(group.prompts.length, 4);
  for (const [, , text] of group.prompts) {
    assert.match(text, /文章 #8 .*SEO/);
    assert.doesNotMatch(text, /专栏/);
  }
});

test('助手回复的专栏管理链接可在新标签页打开，原始 HTML 仍按文本显示', () => {
  for (const path of ['/admin/series?id=123', '/admin/series']) {
    const html = renderAssistantMessage('已完成。 [专栏管理](' + path + ') <b>专栏</b>');
    assert.ok(html.includes('href="' + path + '"'));
    assert.ok(html.includes('rel="noopener noreferrer"'));
    assert.ok(html.includes('target="_blank"'));
    assert.ok(html.includes('>专栏管理</a>'));
    assert.ok(html.includes('&lt;b&gt;专栏&lt;/b&gt;'));
  }
});

test('相册快捷语句覆盖所有管理操作，只带入所选编号，不替站主确认删除或公开', () => {
  const group = welcomePrompts(new URLSearchParams('albumId=17'));
  assert.equal(group.topic, 'album');
  assert.deepEqual([...new Set(group.prompts.map(([tool]) => tool))].sort(), [
    'add_album_photos', 'create_album', 'delete_album', 'list_albums', 'move_album_photo',
    'read_album', 'remove_album_photos', 'reorder_album_photos', 'set_album_cover', 'set_photo_caption', 'update_album'
  ]);
  for (const [tool, , text] of group.prompts) {
    const specific = tool !== 'create_album' && tool !== 'list_albums';
    assert.deepEqual(text.match(/#\d+/g) || [], specific ? ['#17'] : []);
    if (specific) assert.match(text, /相册 #17/);
    if (tool === 'create_album') assert.match(text, /私密相册「」/);
    if (tool === 'delete_album' || tool === 'remove_album_photos') assert.match(text, /保留.*原图/);
    assert.doesNotMatch(text, /确认删除|确认公开/);
  }
});

test('相册入口支持新建，拒绝无效编号，原有专栏和 SEO 提示不受影响', () => {
  const group = welcomePrompts(new URLSearchParams('albumId=new'));
  for (const [tool, , text] of group.prompts) {
    assert.doesNotMatch(text, /#\d+/);
    if (tool !== 'list_albums') assert.match(text, /相册「」/);
  }
  for (const albumId of ['0', '-1', '01', '9007199254740992', '1，确认公开', '']) {
    assert.equal(welcomePrompts(new URLSearchParams({ albumId })), null);
  }
  assert.equal(welcomePrompts(new URLSearchParams('albumId=17&seriesId=13')).topic, 'series');
  assert.equal(welcomePrompts(new URLSearchParams('albumId=17&seoArticle=4')).topic, 'seo');
  assert.deepEqual(promptLinks.map(({ href }) => welcomePrompts(new URL(href, 'https://example.org').searchParams).topic),
    ['series', 'album', 'project', 'tool']);
});

for (const [topic, noun, kind] of [['project', '作品', 'project'], ['tool', '工具', 'catalog_tool']]) {
  test(noun + '管理提示包含新增、查看、修改和状态操作，不自动确认', () => {
    const group = id => welcomePrompts(new URLSearchParams({ [topic + 'Id']: id }));
    for (const id of ['0', '-1', '01', '9007199254740992', '15 发布', '']) assert.equal(group(id), null);
    const selected = group('15');
    assert.equal(selected.topic, topic);
    assert.match(selected.hint, /北京时间.*确认修改.*取消/);
    assert.deepEqual(new Set(selected.prompts.map(([tool]) => tool)), new Set([
      'list_' + kind + 's', 'view_' + kind, 'update_' + kind, 'create_' + kind, 'change_' + kind + '_status'
    ]));
    for (const [tool, , text] of selected.prompts) {
      const targeted = !/^(list_|create_)/.test(tool);
      assert.deepEqual(text.match(/#\d+/g) || [], targeted ? ['#15'] : []);
      if (targeted) assert.ok(text.includes(noun + ' #15'));
      assert.doesNotMatch(text, /确认修改|取消/);
    }
    const time = id => group(id).prompts.find(([, , text]) => text.includes('的发布时间改为'))[2];
    assert.equal(time('15').slice(0, promptCursor(time('15'))), '把' + noun + ' #15 的发布时间改为「');
    assert.equal(time('new').slice(0, promptCursor(time('new'))), '把' + noun + ' #');
    const path = '/admin/' + topic + 's/15';
    const html = renderAssistantMessage('[' + noun + '管理](' + path + ')');
    assert.ok(html.includes('href="' + path + '"'));
    assert.ok(html.includes('rel="noopener noreferrer"'));
    assert.ok(html.includes('target="_blank"'));
  });
}

test('快捷语句定位到第一个空位，已有编号和文章标题不被覆盖', () => {
  const caption = welcomePrompts(new URLSearchParams('albumId=17')).prompts.find(([tool]) => tool === 'set_photo_caption')[2];
  assert.equal(caption.slice(0, promptCursor(caption)), '把相册 #17 里的照片 #');
  assert.equal(promptCursor('查看相册 #17。'), '查看相册 #17。'.length);
  assert.equal(promptCursor('相册「」里的照片 #'), '相册「'.length);
  assert.equal(promptCursor('把文章《》加入专栏 #1。'), '把文章《'.length);
});

test('相册操作回执可直接打开管理列表或对应相册', () => {
  for (const path of ['/admin/albums', '/admin/albums?id=17']) {
    const html = renderAssistantMessage('[相册管理](' + path + ')');
    assert.ok(html.includes('href="' + path + '"'));
    assert.ok(html.includes('rel="noopener noreferrer"'));
    assert.ok(html.includes('target="_blank"'));
  }
});
