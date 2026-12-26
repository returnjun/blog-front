import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneryAt } from '../public/ambient-clock.js';

test('邮局按访客本地月份轮换四季，雪天单独选择冬景', () => {
  const months = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer',
    'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'];
  for (const [month, cycle] of months.entries()) {
    const date = new Date(2026, month, 1);
    const sunny = sceneryAt(date, 'sun');
    const snowy = sceneryAt(date, 'snow');
    assert.equal(sunny.cycle, cycle);
    assert.equal(sunny.weather, 'sun');
    assert.equal(snowy.cycle, 'winter');
    assert.equal(snowy.weather, 'snow');
  }
  assert.equal(sceneryAt(new Date(2024, 1, 29, 23, 59), 'sun').cycle, 'winter');
});

test('同一冬日切换晴雪时，保留当前时段，晴天不继承降雪', () => {
  for (const month of [0, 1, 11]) {
    for (const hour of [0, 6, 12, 18, 23]) {
      const date = new Date(2026, month, 15, hour);
      const snow = sceneryAt(date, 'snow');
      const sun = sceneryAt(date, 'sun');
      assert.equal(sun.weather, 'sun');
      assert.deepEqual(snow, { ...sun, weather: 'snow' });
    }
  }
});

test('晨昏渐变连续穿过白天、暮色与夜色，跨天仍然是夜晚', () => {
  for (const [hour, minute, light, night, twilight] of [
    [0, 0, 'night', 1, 0], [4, 59, 'night', 1, 0], [5, 0, 'dawn', 1, 1],
    [5, 30, 'dawn', .5, 1], [6, 0, 'dawn', 0, 1], [6, 30, 'dawn', 0, .5],
    [7, 0, 'day', 0, 0], [16, 59, 'day', 0, 0], [17, 0, 'dusk', 0, 0],
    [17, 30, 'dusk', 0, .5], [18, 0, 'dusk', 0, 1], [18, 30, 'dusk', .5, 1],
    [19, 0, 'night', 1, 0], [23, 59, 'night', 1, 0]
  ]) {
    assert.deepEqual(sceneryAt(new Date(2026, 6, 12, hour, minute), 'sun'),
      { cycle: 'summer', weather: 'sun', light, night, twilight });
  }
});
