import assert from 'node:assert/strict';
import test from 'node:test';
import { deliveryInstant, inputDate, presetDate } from '../public/future-letter.js';
import { pageUrl } from '../public/catalog-elements.js';

test('按本地时间选未来日，月底和闰年落到目标月份最后一天', () => {
  assert.equal(presetDate(new Date(2028, 0, 31), 'month'), '2028-02-29T09:00');
  assert.equal(presetDate(new Date(2028, 1, 29), 'year'), '2029-02-28T09:00');
  assert.equal(presetDate(new Date(2026, 11, 26), 'week'), '2027-01-02T09:00');
});

test('投递时间要求有效的本地分钟，明确转为 UTC 并校验上下限', () => {
  const now = new Date(2026, 11, 31, 23, 59);
  const next = new Date(2027, 0, 1, 0, 0);
  assert.equal(inputDate(next), '2027-01-01T00:00');
  assert.equal(deliveryInstant(inputDate(next), now), next.toISOString());
  assert.throws(() => deliveryInstant(inputDate(next), +now + 1), /至少/);
  assert.throws(() => deliveryInstant('2037-01-01T00:00', now), /10 年/);
  for (const invalid of ['', '2027-02-29T09:00', '2026-12-31', '2028-05-12T01:12Z']) {
    assert.throws(() => deliveryInstant(invalid, now), /有效/);
  }
});

test('按集邮册投递日翻页与切换类型均保留日期，清除日期时保留其他条件', () => {
  const args = new URLSearchParams('publishedDate=2026-12-12&tag=Java&page=3');
  assert.equal(pageUrl('articles', args, { page: 4 }), '/articles?tag=Java&publishedDate=2026-12-12&page=4');
  assert.equal(pageUrl('articles', args, { type: 'TECH' }), '/articles?type=TECH&tag=Java&publishedDate=2026-12-12');
  assert.equal(pageUrl('articles', args, { publishedDate: '' }), '/articles?tag=Java');
  assert.equal(pageUrl('tools', args), '/tools');
});
