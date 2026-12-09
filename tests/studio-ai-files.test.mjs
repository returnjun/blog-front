import test from 'node:test';
import assert from 'node:assert/strict';
import { isChatImage, validateFiles, fileSize, downloadPath } from '../public/studio-ai-files.js';

// FormData creates a genuine File on older Node releases without a global File constructor.
function file(name, bytes, type = '') {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type }), name);
  return form.get('file');
}

const MiB = 1024 * 1024;
test('四项混合的暂存元数据与本机文件可用满 12 MiB，再多一字节会被拒绝', () => {
  const sent = { id: 18, name: '既有图片', size: 2 * MiB };
  const text = file('手稿.md', 104), photo = file('邮筒.png', 3 * MiB, 'image/png');
  const remaining = 7 * MiB - text.size;
  assert.doesNotThrow(() => validateFiles([sent, text, photo, file('原件.bin', remaining)]));
  assert.throws(() => validateFiles([sent, text, photo, file('原件.bin', remaining + 1)]), /12 MiB/);
  assert.throws(() => validateFiles([file('整本手稿.pdf', 12 * MiB + 1)]), /12 MiB/);
});
test('五个小文件与零字节的文件在上传前可被识别', () => {
  assert.throws(() => validateFiles(Array.from({ length: 5 }, (_, i) => file(i + '.txt', 1))), /4 个/);
  assert.throws(() => validateFiles([file('有内容.txt', 1), file('空文件.csv', 0)]), /空文件.csv/);
});
test('原有四类图片沿用图片管线，包括文件管理器未提供 MIME 的情况', () => {
  for (const [suffix, type] of [['JPEG', 'image/jpeg'], ['png', 'image/png'], ['webp', 'image/webp'], ['gif', 'image/gif']]) {
    assert.equal(isChatImage(file('照片.' + suffix, 3, type)), true);
    assert.equal(isChatImage(file('照片.' + suffix, 3)), true);
    assert.equal(isChatImage(file('照片.' + suffix, 3, 'application/octet-stream')), true);
  }
  assert.equal(isChatImage(file('没有扩展名', 1, 'image/png')), true);
});
test('普通文件及其他图片格式作为私有文件保留，操作系统 MIME 不明也可选择', () => {
  for (const [name, type] of [['记录.txt', 'text/plain'], ['笔记.md', ''], ['简报.pdf', 'application/pdf'],
    ['图.svg', 'image/svg+xml'], ['假期.avif', 'image/avif'], ['剪影.mp4', 'video/mp4'],
    ['项目.zip', 'application/zip'], ['无扩展名', 'application/octet-stream'], ['照片.png.txt', '']]) {
    const item = file(name, 8, type);
    assert.equal(isChatImage(item), false, name);
    assert.doesNotThrow(() => validateFiles([item]));
  }
});
test('文件下载保留在站主端，文件大小与实际字节对应', () => {
  assert.equal(downloadPath(15), '/api/v1/admin/ai/attachments/15/download');
  assert.equal(fileSize(512), '512 B');
  assert.equal(fileSize(1536), '1.5 KiB');
  assert.equal(fileSize(12 * MiB), '12 MiB');
});
