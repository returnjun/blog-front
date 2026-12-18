import test from 'node:test';
import assert from 'node:assert/strict';
import { completedRequest, composerState, payloadFor, processing, recoverableTask, submitPath, taskPath, taskSummary } from '../public/studio-ai-tasks.js';

test('聊天长度按去除首尾空白后的提交内容判断，超长时保留草稿但不能发送', () => {
  const draft = { content: ' \n ', images: [], attachments: [] };
  assert.deepEqual(composerState(draft), { hasContent: false, canSend: false, overLimit: false });
  draft.attachments.push({id: 1});
  assert.equal(composerState(draft).canSend, true);
  draft.content = ' \n ' + '信'.repeat(11998) + '📮  ';
  assert.equal(composerState(draft).canSend, true);
  draft.content += '请不要发布';
  assert.deepEqual(composerState(draft), { hasContent: true, canSend: false, overLimit: true });
  assert.ok(draft.content.endsWith('请不要发布'));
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
