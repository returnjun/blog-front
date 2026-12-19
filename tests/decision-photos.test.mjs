import assert from 'node:assert/strict';
import test from 'node:test';
import { validatePhotos } from '../public/decision-photos.js';
import { Blob } from 'node:buffer';

const mb = 1024 * 1024;
const file = (type, size) => new Blob([new Uint8Array(size)], { type });

test('决定配图支持 JPG、PNG 和 WebP，限制总数及批量大小', () => {
  const png = file('image/png', 256);
  const jpg = file('image/jpeg', 8 * mb);
  const webp = file('image/webp', 512);
  assert.doesNotThrow(() => validatePhotos([png, jpg, webp, png]));
  assert.doesNotThrow(() => validatePhotos([jpg, jpg]));
  assert.throws(() => validatePhotos([jpg, jpg, png]), /16 MB/);
  assert.throws(() => validatePhotos([png, jpg, webp, png, png]), /4 张/);
});

test('决定配图拒绝空文件、超限单图及不支持的类型', () => {
  assert.throws(() => validatePhotos([file('image/jpeg', 0)]), /不能为空/);
  assert.throws(() => validatePhotos([file('image/png', 8 * mb + 1)]), /8 MB/);
  for (const type of ['image/svg+xml', 'text/html', 'video/mp4']) {
    assert.throws(() => validatePhotos([file(type, 10)]), /JPG/);
  }
});
