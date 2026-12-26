import assert from 'node:assert/strict';
import test from 'node:test';
import { readingPreferences } from '../public/article-width.js';

test('页宽缺省为舒展，目录按设备选位，损坏的偏好不会破坏排版', () => {
  for (const data of [null, undefined, 'null', 'false', 'bad json', '{}', '{"width":"99","top":1}',
    '{"width":101}', '{"width":-1}', '{"width":2.1}']) {
    assert.deepEqual(readingPreferences(data), { width: 50, top: false });
  }
});

test('标准、满宽和滑杆自选宽度均可与目录位置独立保存', () => {
  for (const width of [0, 17, 50, 86, 100]) {
    for (const top of [true, false]) {
      assert.deepEqual(readingPreferences(JSON.stringify({ width, top })), { width, top });
    }
  }
});
