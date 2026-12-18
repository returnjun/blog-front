const base = '/admin/ai';
export const processing = task => task?.state === 'QUEUED' || task?.state === 'RUNNING';
export const submitPath = id => id == null ? base + '/tasks' : base + '/conversations/' + encodeURIComponent(id) + '/tasks';
export const taskPath = (id, requestId) => submitPath(id) + '/' + encodeURIComponent(requestId);
export const matches = (left, right) => Boolean(left?.requestId && left.requestId === right?.requestId);

// 以实际提交的内容计数，和后端 String.length() 一致。避免原生 maxlength 截断消息末尾的要求。
export const maxMessageLength = 12000;
export function composerState({ content, images, attachments }) {
  const length = content.trim().length;
  const hasContent = Boolean(length || images.length || attachments.length);
  const overLimit = length > maxMessageLength;
  return { hasContent, overLimit, canSend: hasContent && !overLimit };
}

export function payloadFor(draft) {
  const p = draft.pending;
  const body = { requestId: p.requestId, action: p.action, content: draft.content.trim(),
    mediaIds: draft.images.map(i => i.id) };
  // Outstanding requests from earlier versions retain the exact action and type in their signature.
  if (p.action !== 'AUTO' && draft.articleType) body.articleType = draft.articleType;
  if (draft.attachments.length) body.attachmentIds = draft.attachments.map(i => i.id);
  if (p.model) body.model = p.model;
  return body;
}

export function taskSummary(state, action, error) {
  const publish = action === 'PUBLISH';
  switch (state) {
    case 'SUBMITTING': return '正在提交，等待服务器确认受理。';
    case 'VERIFYING': return '正在核对是否已受理。不会自动重新提交。';
    case 'MISSING': return '服务器没有查到这次任务。可返回编辑，或核对后重新提交原请求。';
    case 'QUEUED': return '已排队，离开页面后会继续处理。';
    case 'RUNNING': return (publish ? '正在撰写并发布文章。' : '正在处理。') + '可以稍后在最近对话查看。';
    case 'DONE': return publish ? '文章已发布。' : '回复已完成。';
    case 'FAILED': return (publish ? '发布失败。' : '未能完成。') + (error || '没有收到具体原因。');
    default: return '';
  }
}

// Only an exact request key can clear this browser's draft. Similar text can belong to another turn.
export function completedRequest(detail, pending) {
  if (!pending) return false;
  return (detail?.messages || []).some(m => m.role === 'assistant' && matches(m, pending));
}

export function recoverableTask(detail, requestId) {
  if (!requestId) return detail?.latestTask || null;
  if (detail?.latestTask?.requestId === requestId) return detail.latestTask;
  return (detail?.failedTasks || []).find(task => task.requestId === requestId) || null;
}
