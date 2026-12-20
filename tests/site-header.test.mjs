import test from 'node:test';
import assert from 'node:assert/strict';
import { scrollHeader } from '../public/site-header.js';

function trace(positions, height = 78) {
  let state = { hidden: false, pivot: 0 };
  return positions.map(y => {
    state = scrollHeader(state, y, height);
    return state.hidden;
  });
}

test('导航完全滚出原位后才开始累积收起距离，快滚和慢滚一致', () => {
  assert.deepEqual(trace([78, 79, 90, 113, 114]), [false, false, false, false, true]);
  assert.deepEqual(trace([114]), [true]);
  assert.deepEqual(trace([114, 130, 131], 95), [false, false, true]);
});

test('以最近的转向位置累计距离，忽略触控板小幅抖动', () => {
  assert.deepEqual(trace([280, 272, 277, 275, 267, 266, 280, 279, 301, 302]),
    [true, true, true, true, true, false, false, false, false, true]);
});

test('回到页首强制展开，下一次滚动重新计算', () => {
  assert.deepEqual(trace([1000, 0, 77, 107, 114]), [true, false, false, false, true]);
  assert.deepEqual(scrollHeader({ hidden: true, pivot: 99 }, 94, 95), { hidden: false, pivot: 94 });
});
