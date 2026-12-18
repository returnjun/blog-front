import assert from 'node:assert/strict';
import test from 'node:test';
import { articleReturnPath, claimGuestDraft, clearDrafts, readDraft, saveDraft } from '../public/discussion-ui.js';

test('登录后只回到本站文章评论区', () => {
  const origin = 'https://blog.example';
  assert.equal(articleReturnPath('/articles/java-intro?source=home', origin), '/articles/java-intro#comments');
  assert.equal(articleReturnPath('/about', origin), '/about#comments');
  for (const url of ['//outside.example/articles/test', '/admin/', '/reader', '/articles/test/other', 'javascript:void(0)', null]) {
    assert.equal(articleReturnPath(url, origin), null);
  }
});

test('游客登录只交接指定文章的评论，修改、切换账户与提交分别使用各自草稿', () => {
  clearDrafts();
  try {
    saveDraft(10, null, '在登录前写下的评论');
    saveDraft(11, null, '另一篇文章');
    claimGuestDraft('10', 51);
    assert.equal(readDraft(10, null), '');
    assert.equal(readDraft(10, 51), '在登录前写下的评论');
    assert.equal(readDraft(11, 51), '');
    assert.equal(readDraft(11, null), '另一篇文章');
    saveDraft(10, 51, '修改后的内容');
    claimGuestDraft('10', 52);
    assert.equal(readDraft(10, 52), '');
    saveDraft(10, 52, '第二位读者的草稿');
    assert.equal(readDraft(10, 51), '修改后的内容');
    saveDraft(10, 51, '');
    assert.equal(readDraft(10, 51), '');
    assert.equal(readDraft(10, 52), '第二位读者的草稿');
  } finally { clearDrafts(); }
  assert.equal(readDraft(10, 52), '');
  assert.equal(readDraft(11, null), '');
});

test('登录交接不覆盖已有读者评论，未指定文章或账户时不交接', () => {
  clearDrafts();
  try {
    saveDraft(12, 61, '保留原先内容');
    saveDraft(12, null, '还在输入中');
    claimGuestDraft('12', 61);
    claimGuestDraft(null, 62);
    claimGuestDraft('12', null);
    assert.equal(readDraft(12, 61), '保留原先内容');
    assert.equal(readDraft(12, 62), '');
    assert.equal(readDraft(12, null), '还在输入中');
  } finally { clearDrafts(); }
});
