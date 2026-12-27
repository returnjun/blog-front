import test from 'node:test';
import assert from 'node:assert/strict';
import { attachLongMessage, completedRequest, composerState, payloadFor, processing, recoverableTask, submitPath, taskPath, taskSummary } from '../public/studio-ai-tasks.js';

test('消息恰好达到 12000 时继续作为正文，超过后旧草稿原文转为 TXT 且可以发送', () => {
  const draft = { content: ' \n ', images: [], attachments: [] };
  assert.deepEqual(composerState(draft), { hasContent: false, canSend: false, overLimit: false });
  draft.attachments.push({ id: 1, size: 8, name: '参考.txt' });
  assert.equal(composerState(draft).canSend, true);
  draft.content = ' \n ' + '信'.repeat(11998) + '📮  ';
  assert.equal(attachLongMessage(draft), false);
  assert.equal(composerState(draft).canSend, true);
  draft.content += '请不要发布';
  const original = draft.content;
  assert.equal(attachLongMessage(draft), true);
  assert.deepEqual(composerState(draft), { hasContent: true, canSend: true, overLimit: false });
  assert.equal(draft.content, '');
  const restored = JSON.parse(JSON.stringify(draft));
  assert.equal(restored.attachments[1].localText, original);
  assert.equal(restored.attachments[1].size, Buffer.byteLength(original));
  assert.equal(attachLongMessage(restored), false);
  assert.throws(() => payloadFor(restored), /尚未上传/);
});

test('粘贴资料时保留已有要求，多份同名长文有独立名称，上传前不改变原有附件', () => {
  const draft = { content: '', images: [], attachments: [{id: 7, name: '长文.txt', size: 10}] };
  const remaining = '请概括。';
  for (const text of ['a'.repeat(12000), '唐'.repeat(12001)]) {
    draft.content = text + remaining;
    assert(attachLongMessage(draft, { text, remaining }));
    assert.equal(draft.content, remaining);
    assert.equal(draft.attachments.at(-1).localText, text);
  }
  assert.deepEqual(draft.attachments.map(f => f.name), ['长文.txt', '长文-2.txt', '长文-3.txt']);
});

test('图片与文件合计满四个时保留原文，腾出位置后只转换粘贴的长文', () => {
  const text = '信'.repeat(12001);
  const remaining = '帮我总结';
  const draft = { content: text + remaining, images: [1,2,3,4].map(id => ({id, size: 1})), attachments: [] };
  assert.throws(() => attachLongMessage(draft, {text, remaining}), /4 个附件/);
  assert.equal(draft.content, text + remaining);
  assert.equal(draft.attachments.length, 0);
  assert.equal(composerState(draft).canSend, false);
  draft.images.pop();
  assert(attachLongMessage(draft));
  assert.equal(draft.content, remaining);
  assert.equal(draft.attachments[0].localText, text);
});

test('UTF-8 合计按实际字节判断 12 MiB，正在回执核对的旧请求不能自动改写', () => {
  const content = '📮'.repeat(7000);
  const other = {id: 23, size: 12 * 1024 * 1024 - Buffer.byteLength(content) + 1};
  const draft = { content, images: [], attachments: [other], pending: { requestId: 'outstanding' } };
  assert.equal(attachLongMessage(draft), false);
  draft.pending = null;
  assert.throws(() => attachLongMessage(draft), /12 MiB/);
  assert.equal(draft.content, content);
  other.size--;
  assert(attachLongMessage(draft));
  assert.equal(draft.attachments[1].size, Buffer.byteLength(content));
});

test('首条消息直接受理，支持按其原始键只读查询，不需要空会话', () => {
  assert.equal(submitPath(null), '/admin/ai/tasks');
  assert.equal(taskPath(null, 'a/b'), '/admin/ai/tasks/a%2Fb');
  assert.equal(submitPath(3), '/admin/ai/conversations/3/tasks');
  assert.equal(taskPath(3, 'one'), '/admin/ai/conversations/3/tasks/one');
});
test('重新提交未受理请求保留键、操作、图片和文件顺序，自动模型仍省略', () => {
  const draft = { content: '  稿件  ', articleType: 'TECH', images: [{id: 5}], attachments: [{id: 11},{id: 2}], pending: { requestId: 'r', action: 'PUBLISH' } };
  const body = payloadFor(draft); assert.equal(body.content, '稿件'); assert.equal(body.action, 'PUBLISH');
  assert.deepEqual(body.mediaIds, [5]); assert.deepEqual(body.attachmentIds, [11,2]); assert.equal(body.requestId, 'r'); assert.ok(!Object.hasOwn(body, 'model'));
  draft.pending.model = 'chosen'; assert.equal(payloadFor(draft).model, 'chosen');
});
test('只有同一请求的助手回复能解锁草稿；相似文字或只有用户消息不算完成', () => {
  const pending = { requestId: 'original' }, detail = { messages: [{ role: 'user', requestId: 'original', content: '同文' }, { role: 'assistant', requestId: 'other', content: '同文' }] };
  assert.equal(completedRequest(detail, pending), false);
  detail.messages.push({ role: 'assistant', requestId: 'original' });
  assert.equal(completedRequest(detail, pending), true); assert.equal(completedRequest(detail, null), false);
});
test('较晚的成功不遮蔽历史失败，也不会被错配给旧草稿', () => {
  const previous = { requestId: 'a', state: 'FAILED' }, recent = { requestId: 'b', state: 'DONE' };
  const detail = { latestTask: recent, failedTasks: [previous] };
  assert.equal(recoverableTask(detail, 'a'), previous); assert.equal(recoverableTask(detail, 'b'), recent);
  assert.equal(recoverableTask(detail), recent); assert.equal(recoverableTask(detail, 'unknown'), null);
});
test('区分提交、受理、生成、成功、失败及结果未知', () => {
  assert.match(taskSummary('SUBMITTING', 'PUBLISH'), /等待服务器确认/);
  for (const state of ['QUEUED','RUNNING']) { assert.equal(processing({state}),true); assert.ok(taskSummary(state,'CHAT')); }
  assert.match(taskSummary('DONE','PUBLISH'), /文章已发布/); assert.match(taskSummary('FAILED','CHAT','原始原因'), /原始原因/);
  assert.match(taskSummary('VERIFYING','PUBLISH'), /不会自动/); assert.match(taskSummary('MISSING','CHAT'), /没有查到/);
  assert.equal(processing({state:'FAILED'}),false); assert.equal(processing(null),false);
});
