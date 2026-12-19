import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareLines, shanghaiDate } from '../public/studio-article-diff.js';

test('改动可重建原文和新版，保留空行、重复行、特殊字符', () => {
  for (const [a,b] of [
    ['a\n\nb\n','<a>\n\nc\n'],['',''],['原文',''],['','🐶'],['一\n二\n一\n二','一\n一\n三'],
    ['北京\n雪\n邮局','北京\n风\n邮局'], ['a\n'.repeat(900),'b\n'.repeat(900)]
  ]) {
    const blocks=compareLines(a,b);
    const side=exclude=>blocks.filter(row=>row.kind!==exclude).flatMap(row=>row.lines).join('\n');
    assert.equal(side('added'),a);
    assert.equal(side('removed'),b);
  }
});
test('发布时间按北京时间跨日，不把没有发布日期的草稿当作现在', () => {
  assert.equal(shanghaiDate('2026-07-19T16:00:00Z'),'2026-07-20');
  assert.equal(shanghaiDate('2026-07-19T15:59:59Z'),'2026-07-19');
  assert.equal(shanghaiDate(null),'');
});
