import assert from 'node:assert/strict';
import test from 'node:test';
import { boardPath, dayAtSite, decisionReturnPath, moveDay, validDate, weekDays } from '../public/decision-calendar.js';

test('决定时间轴按站点日历和周一切周，跨年、闰日及日期边界正确', () => {
  const time = new Date('2026-12-31T16:01:00Z');
  assert.equal(dayAtSite(time, 'Asia/Shanghai'), '2027-01-01');
  assert.equal(dayAtSite(time, 'UTC'), '2026-12-31');
  assert.equal(moveDay('2024-03-01', -1), '2024-02-29');
  assert.equal(validDate('2025-02-29'), false);
  assert.equal(validDate('2026-13-01'), false);
  assert.equal(weekDays('2027-01-01')[0], '2026-12-28');
  assert.equal(weekDays('2027-01-01')[6], '2027-01-03');
  assert.equal(new Set(weekDays('9999-12-31')).size, 7);
});

test('登录后只回到本站决定页，保留选中的日期或留言位置', () => {
  const origin = 'http://127.0.0.1:5173';
  for (const bad of ['//another.test/decisions', '/admin', 'javascript:alert(1)', '/articles/test'])
    assert.equal(decisionReturnPath(bad, origin), null);
  assert.equal(boardPath({ date:'2026-02-28', from:'2026-02-01', page:1, focus:'#write' }), '/decisions?date=2026-02-28#write');
  assert.equal(decisionReturnPath('/decisions?mine=true&page=3&as=OWNER&url=xx#thread-9', origin),
    '/decisions?mine=true&page=3#thread-9');
  assert.equal(decisionReturnPath('/decisions?date=2026-99-99#other', origin), '/decisions');
});
