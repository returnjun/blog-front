import test from 'node:test';
import assert from 'node:assert/strict';
import { historyDate, historyEntries } from '../public/studio-ai-history.js';

test('最近对话按本地日历跨月和跨年分组，缺失日期显示为更早', () => {
  const now = new Date(2026, 0, 1, 0, 1);
  assert.deepEqual(historyDate(now, now), { group: '今天', label: '00:01' });
  assert.deepEqual(historyDate(new Date(2025, 11, 31, 23, 59), now), { group: '昨天', label: '23:59' });
  assert.equal(historyDate(new Date(2025, 11, 26), now).group, '近七天');
  assert.deepEqual(historyDate(new Date(2025, 11, 25), now), { group: '更早', label: '2025/12/25' });
  assert.deepEqual(historyDate(null, now), { group: '更早', label: '' });
});

test('重名对话按各自 ID 操作，本机待确认信息没有服务器删除入口', () => {
  const rows = [{ id: 12, title: 'AI 与写作' }, { id: 5, title: 'AI 与写作' }, { id: 3, title: '北京' }];
  const local = [{ content: 'AI 随记', pending: { requestId: 'a' }, receiptId: 'a' }];
  const entries = historyEntries(rows, local, '  ai ');
  assert.deepEqual(entries.map(item => item.id), [undefined, 12, 5]);
  assert.equal(entries[0].label, '待确认');
  assert.deepEqual(historyEntries(rows, local, '北京').map(item => item.id), [3]);
  assert.equal(historyEntries(rows, local, '无匹配结果').length, 0);
  assert.equal(rows.length, 3);
});
