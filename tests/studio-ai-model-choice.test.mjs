import test from 'node:test';
import assert from 'node:assert/strict';
import { modelDisplay, modelRequestFields, restoreDraftModel, refreshDraftModel } from '../public/studio-ai-model-choice.js';

test('固定默认模型允许临时覆盖，刷新配置后只清除旧版选择', () => {
  const draft = { content: '继续写', modelOverride: 'once', modelGatewayVersion: 3 };
  assert.equal(refreshDraftModel(draft, 3), false);
  assert.equal(modelDisplay(draft, 'default', false).kind, 'manual');
  assert.equal(refreshDraftModel(draft, 4), true);
  assert.deepEqual(modelDisplay(draft, 'default', false),
    { kind: 'fixed', prefix: '固定默认模型', name: 'default' });
  assert.equal(draft.content, '继续写');
  assert.deepEqual(modelRequestFields(draft.modelOverride), {});
});

test('切换网关不改写已提交的请求，尚未读取设置时保留选择', () => {
  const draft = { modelOverride: 'once' };
  assert.equal(refreshDraftModel(draft, undefined), false);
  draft.pending = { model: 'original' };
  assert.equal(refreshDraftModel(draft, 2), false);
  assert.equal(modelDisplay(draft, 'default', false).name, 'original');
});

test('旧空草稿或仅切了发布模式的草稿不会把旧模型当成偏好', () => {
  for (const saved of [{}, { model: 'old', mode: 'PUBLISH', content: '  ', images: [], attachments: [] }]) {
    const draft = restoreDraftModel(saved);
    assert.equal(draft.modelOverride, '');
    assert.ok(!Object.hasOwn(draft, 'model'));
    assert.deepEqual(modelRequestFields(draft.modelOverride), {});
    assert.equal(modelDisplay(draft, 'current').name, 'current');
  }
});

test('可以继续有文字、图片或文档的旧草稿，手选自动模式也会保留', () => {
  for (const work of [{ content: '几行字' }, { images: [{ id: 9 }] }, { attachments: [{ id: 3 }] }]) {
    const draft = restoreDraftModel({ ...work, model: 'chosen' });
    assert.equal(draft.modelOverride, 'chosen');
    assert.deepEqual(modelRequestFields(draft.modelOverride), { model: 'chosen' });
  }
  const restored = restoreDraftModel({ content: '取消手选', model: 'obsolete', modelOverride: '' });
  assert.equal(restored.modelOverride, '');
});

test('显式选择只覆盖一份草稿，另一个草稿继续跟随服务器', () => {
  const a = restoreDraftModel({}), b = restoreDraftModel({});
  a.modelOverride = 'manual';
  assert.equal(modelDisplay(a, 'recent').kind, 'manual');
  assert.deepEqual(modelDisplay(b, 'recent'), { kind: 'follow', prefix: '跟随上次使用', name: 'recent' });
  assert.deepEqual(modelRequestFields(b.modelOverride), {});
  assert.equal(modelDisplay(b, '').name, '待确认');
});

test('原请求已指定的模型保持不变，原请求没传模型的重试仍省略', () => {
  for (const original of [{ requestId: 'a', model: 'fixed' }, { requestId: 'b' }]) {
    const before = { ...original }, draft = restoreDraftModel({ model: 'stale', content: '继续', pending: original });
    const view = modelDisplay(draft, 'newer-server-choice');
    assert.equal(view.kind, 'pending');
    assert.equal(view.name, original.model || '由服务端确定');
    assert.deepEqual(draft.pending, before);
    assert.deepEqual(modelRequestFields(draft.pending.model), original.model ? { model: 'fixed' } : {});
  }
});
