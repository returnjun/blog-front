import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarDays, shiftMonth } from '../public/postal-calendar.js';
import { firstDay, lastDay, validDate } from '../public/dates.js';

test('翻月和改年份在月底、闰日和系统边界保留有效日期', () => {
  assert.equal(shiftMonth('2024-01-31', 1), '2024-02-29');
  assert.equal(shiftMonth('2026-03-31', -1), '2026-02-28');
  assert.equal(shiftMonth('2024-02-29', 12), '2025-02-28');
  assert.equal(shiftMonth('2026-12-31', 1), '2027-01-31');
  assert.equal(shiftMonth('2027-01-10', -13), '2025-12-10');
  assert.equal(shiftMonth(firstDay, -1), firstDay);
  assert.equal(shiftMonth(lastDay, 1), lastDay);
});

test('每月按周一开始排六行，跨年日期连续，边界外留空不重复', () => {
  for (const value of [firstDay, '2024-02-29', '2026-03-01', '2026-12-28', '2027-01-01', lastDay]) {
    const cells = calendarDays(value);
    assert.equal(cells.length, 42);
    const days = cells.filter(Boolean);
    assert.ok(days.every(validDate));
    assert.ok(days.includes(value));
    assert.equal(days.length, new Set(days).size);
    for (const [i, date] of cells.entries()) {
      if (!date) continue;
      assert.equal(new Date(date + 'T00:00Z').getUTCDay(), (i + 1) % 7);
      if (cells[i - 1]) assert.equal(Date.parse(date) - Date.parse(cells[i - 1]), 86400000);
    }
  }
  assert.equal(calendarDays('2026-12-26')[0], '2026-11-30');
  assert.equal(calendarDays('2026-12-26').at(-1), '2027-01-10');
});
