import assert from 'node:assert/strict';
import test from 'node:test';
import { dayAtSite } from '../public/decision-calendar.js';
import { readStamps, shiftMonth, stampStats, stampType } from '../public/stamp-album.js';

test('旧版只迁入真实记录的那一天，同日的新邮戳优先且只计一次', () => {
  const today = '2026-03-10';
  assert.deepEqual([...readStamps(null, '2026-03-08', today)], [['2026-03-08', 'legacy']]);
  const saved = JSON.stringify({ '2026-03-08': 'snow', '2026-03-10': 'sun' });
  const stamps = readStamps(saved, '2026-03-08', today);
  assert.deepEqual([...stamps], [['2026-03-08', 'snow'], ['2026-03-10', 'sun']]);
  assert.deepEqual(stampStats(stamps, today), { total: 2, streak: 1 });
});

test('跳过损坏、未来、非法日期与未知戳，损坏的新记录不影响原有到访日期', () => {
  const today = '2026-03-10';
  for (const raw of ['{', 'null', '[]', '"snow"', '0']) {
    assert.deepEqual([...readStamps(raw, today, today)], [[today, 'legacy']]);
  }
  const saved = JSON.stringify({
    '2026-02-29': 'snow', '2026-03-11': 'sun', '2026-03-06': 'constructor',
    '2026-03-07': ['sun'], '2026-03-08': 'rain', '2026-03-09': null, '2026-01-01': 'festival'
  });
  const stamps = readStamps(saved, '2026-03-20', today);
  assert.deepEqual([...stamps], [['2026-01-01', 'festival']]);
  assert.deepEqual(stampStats(stamps, today), { total: 1, streak: 0 });
});

test('站点跨年时今日尚未盖戳仍可接续昨日，漏掉一整天才中断', () => {
  const now = new Date('2026-12-31T16:00:00Z');
  const today = dayAtSite(now, 'UTC+08:00');
  assert.equal(today, '2027-01-01');
  const stamps = readStamps('{"2026-12-31":"snow"}', '2026-12-30', today);
  assert.deepEqual(stampStats(stamps, today), { total: 2, streak: 2 });
  stamps.set(today, stampType(today, 'snow'));
  assert.deepEqual(stampStats(stamps, today), { total: 3, streak: 3 });
  assert.deepEqual(stampStats(stamps, '2027-01-03'), { total: 3, streak: 0 });
});

test('跨月保留所选日，月末、闰日和今天限制不越界', () => {
  const today = '2026-04-12';
  assert.equal(shiftMonth('2024-01-31', 1, today), '2024-02-29');
  assert.equal(shiftMonth('2026-03-31', -1, today), '2026-02-28');
  assert.equal(shiftMonth('2026-03-31', 1, today), today);
  assert.equal(shiftMonth('2026-01-01', -1, today), '2025-12-01');
  assert.equal(shiftMonth('1000-01-01', -1, today), '1000-01-01');
});

test('普通日期使用当前外观，节日优先发限定戳，旧戳不随外观切换', () => {
  const date = '2026-04-13';
  assert.equal(stampType(date, 'sun'), 'sun');
  assert.equal(stampType(date, 'snow'), 'snow');
  assert.equal(stampType('2027-01-01', 'sun'), 'festival');
  assert.equal(stampType('2027-01-01', 'snow'), 'festival');
  const saved = JSON.stringify({ [date]: stampType(date, 'sun') });
  assert.equal(readStamps(saved, null, date).get(date), 'sun');
});
