import assert from 'node:assert/strict';
import test from 'node:test';
import { elapsedPercent, festivalForDay, trainSchedule } from '../public/time-train.js';

const hour = 3_600_000;

test('跨年时按站点换日，周一发车，不提前显示 100%', () => {
  const boundary = Date.parse('2026-12-31T16:00:00Z');
  const before = trainSchedule(boundary - 1, 'Asia/Shanghai');
  const after = trainSchedule(boundary, 'Asia/Shanghai');
  for (const key of ['year', 'month', 'day']) {
    assert.equal(before[key].end, boundary);
    assert.equal(after[key].start, boundary);
    assert.equal(elapsedPercent(before[key], boundary - 1), '99.9');
    assert.equal(elapsedPercent(after[key], boundary), '0.0');
  }
  assert.deepEqual(after.week, before.week);
  assert.equal(after.week.start, Date.parse('2026-12-28T00:00:00+08:00'));
  assert.equal(elapsedPercent(after.week, boundary), '57.1');
  assert.deepEqual(before.stop, { date: '2027-01-01', days: 1, name: '元旦' });
  assert.deepEqual(after.stop, { date: '2027-01-01', days: 0, name: '元旦' });
});

test('闰年用真实月长和年长，带秒偏移与站点时间一致', () => {
  const now = Date.parse('2024-02-29T03:59:45Z');
  const { year, month, day } = trainSchedule(now, 'UTC+08:00:15');
  assert.equal(year.end - year.start, 366 * 24 * hour);
  assert.equal(month.end - month.start, 29 * 24 * hour);
  assert.equal(day.start, Date.parse('2024-02-28T15:59:45Z'));
  assert.equal(day.end, month.end);
  assert.equal(elapsedPercent(day, now), '50.0');
  assert.equal(elapsedPercent(month, now), '98.2');
});

test('夏令时切换时，日、周按真实长度计算，时钟回拨进度照常前进', () => {
  const short = trainSchedule(Date.parse('2026-03-08T15:00:00Z'), 'America/New_York');
  assert.equal(short.day.end - short.day.start, 23 * hour);
  assert.equal(short.week.end - short.week.start, 167 * hour);
  const first = Date.parse('2026-11-01T01:30:00-04:00');
  const second = Date.parse('2026-11-01T01:30:00-05:00');
  const long = trainSchedule(second, 'America/New_York');
  assert.equal(long.day.end - long.day.start, 25 * hour);
  assert.equal(elapsedPercent(long.day, first), '6.0');
  assert.equal(elapsedPercent(long.day, second), '10.0');
});

test('节日按日历倒数，含当日、跨年、除夕和双节，闰月不重发限定戳', () => {
  assert.equal(festivalForDay('2024-02-09'), '除夕');
  assert.equal(festivalForDay('2025-01-28'), '除夕');
  assert.equal(festivalForDay('2026-02-17'), '春节');
  assert.equal(festivalForDay('2020-10-01'), '国庆节·中秋节');
  assert.equal(festivalForDay('2028-05-28'), '端午节');
  assert.equal(festivalForDay('2028-06-27'), '');
  assert.equal(festivalForDay('2026-02-29'), '');
  assert.equal(festivalForDay('2026-12-25'), '圣诞节');
  const late = Date.parse('2026-09-23T23:59:59+08:00');
  assert.deepEqual(trainSchedule(late, 'UTC+08:00').stop, { date: '2026-09-25', days: 2, name: '中秋节' });
  assert.deepEqual(trainSchedule(late + 1000, 'Asia/Shanghai').stop, { date: '2026-09-25', days: 1, name: '中秋节' });
});
