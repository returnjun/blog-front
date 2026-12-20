import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceClock, initialClock, parseClock, remainingMs, todayStats } from '../public/focus-clock.js';

const start = new Date(2026, 4, 31, 9).getTime();
const minute = 60_000;

test('专注按实际截止时间倒计时，暂停、刷新和继续不损失剩余的毫秒', () => {
  const clock = advanceClock(initialClock(), 'start', start);
  assert.equal(clock.deadline, start + 25 * minute);
  const left = 25 * minute - 12_345;
  const paused = advanceClock(clock, 'pause', start + 12_345);
  assert.equal(paused.deadline, 0);
  assert.equal(paused.paused, left);
  const later = start + 60 * minute;
  const restored = parseClock(JSON.stringify(paused));
  assert.equal(remainingMs(restored, later), left);
  const continued = advanceClock(restored, 'start', later);
  assert.equal(continued.deadline, later + left);
  assert.equal(remainingMs(continued, later + 1000), left - 1000);
  assert.equal(remainingMs(continued, later + left + 1), 0);
});

test('修改时长和切换模式只在空闲时生效，重置不计入已完成轮数', () => {
  const durations = { focus: 1, short: 2, long: 90 };
  const customized = advanceClock(initialClock(), durations, start);
  assert.equal(remainingMs(customized, start), minute);
  const active = advanceClock(customized, 'start', start);
  const paused = advanceClock(active, 'pause', start + 12);
  for (const clock of [active, paused]) {
    assert.equal(advanceClock(clock, 'long', start + 24), clock);
    assert.equal(advanceClock(clock, initialClock().durations, start + 24), clock);
    const reset = advanceClock(clock, 'reset', start + 24);
    assert.equal(remainingMs(reset, start + 24), minute);
    assert.equal(reset.stats.count, 0);
    assert.equal(remainingMs(advanceClock(reset, 'long', start + 24), start + 24), 90 * minute);
  }
});

test('自动切换短休和长休，手动开始下一段，多标签重复结算只计一次', () => {
  let clock = initialClock();
  let now = start;
  for (let round = 1; round <= 5; round++) {
    clock = advanceClock(clock, 'start', now);
    now += 25 * minute;
    clock = advanceClock(clock, 'tick', now);
    const rest = round === 4 ? 'long' : 'short';
    assert.equal(clock.mode, rest);
    assert.equal(clock.deadline, 0);
    assert.equal(clock.stats.count, round);
    assert.equal(clock.stats.minutes, 25 * round);
    assert.deepEqual(advanceClock(parseClock(JSON.stringify(clock)), 'tick', now + 500), clock);
    clock = advanceClock(clock, 'start', now);
    now += clock.durations[rest] * minute;
    clock = advanceClock(clock, 'tick', now);
    assert.equal(clock.mode, 'focus');
    assert.equal(clock.stats.count, round);
    assert.equal(clock.stats.minutes, 25 * round);
  }
});

test('休眠、跨月和跨午夜时按完成时间归属，逾期暂停也会先结算', () => {
  const lastNight = new Date(2026, 4, 31, 23, 30).getTime();
  const tomorrow = new Date(2026, 5, 1, 8).getTime();
  const frozen = advanceClock(initialClock(), 'start', lastNight);
  const late = advanceClock(frozen, 'pause', tomorrow);
  assert.equal(todayStats(late, tomorrow).count, 0);
  assert.equal(todayStats(late, lastNight).count, 1);
  const overnight = advanceClock(initialClock(), 'start', lastNight + 10 * minute);
  const completed = advanceClock(overnight, 'tick', tomorrow);
  assert.equal(todayStats(completed, tomorrow).count, 1);
  assert.equal(todayStats(completed, lastNight).count, 0);
});

test('非法时长、异常计时状态和损坏的本地存储不会造成异常倒计时', () => {
  const clock = initialClock();
  for (const values of [null, false, {}, { ...clock, mode: 'silent' }, { ...clock, stats: null },
    { ...clock, paused: -10 }, { ...clock, paused: 91 * minute }, { ...clock, paused: 15, deadline: start }]) {
    assert.deepEqual(parseClock(JSON.stringify(values)), clock);
  }
  assert.deepEqual(parseClock('{'), clock);
  for (const focus of ['15', 0, -1, 1.1, 91, Infinity]) {
    const durations = { ...clock.durations, focus };
    assert.equal(advanceClock(clock, durations, start), clock);
    assert.deepEqual(parseClock(JSON.stringify({ ...clock, durations })), clock);
  }
});
