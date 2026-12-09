import assert from 'node:assert/strict';
import test from 'node:test';
import { articleReturnPath } from '../public/discussion-ui.js';

test('登录后只回到本站文章评论区', () => {
  const origin = 'https://blog.example';
  assert.equal(articleReturnPath('/articles/java-intro?source=home', origin), '/articles/java-intro#comments');
  assert.equal(articleReturnPath('/about', origin), '/about#comments');
  for (const url of ['//outside.example/articles/test', '/admin/', '/reader', '/articles/test/other', 'javascript:void(0)', null]) {
    assert.equal(articleReturnPath(url, origin), null);
  }
});
