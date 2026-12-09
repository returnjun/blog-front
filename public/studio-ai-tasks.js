const base = '/admin/ai';
export const processing = task => task?.state === 'QUEUED' || task?.state === 'RUNNING';
export const submitPath = id => id == null ? base + '/tasks' : base + '/conversations/' + encodeURIComponent(id) + '/tasks';
export const taskPath = (id, requestId) => submitPath(id) + '/' + encodeURIComponent(requestId);
export const matches = (left, right) => Boolean(left?.requestId && left.requestId === right?.requestId);

export function payloadFor(draft) {
  const p = draft.pending;
  const body = { requestId: p.requestId, action: p.action, content: draft.content.trim(),
    articleType: draft.articleType, mediaIds: draft.images.map(i => i.id) };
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
    case 'QUEUED': return '已受理，正在排队。可以切换对话或关闭页面。';
    case 'RUNNING': return (publish ? '正在后台撰写并发布文章。' : '正在后台生成回复。') + '可以离开，稍后在最近对话查看。';
    case 'DONE': return publish ? '文章已发布。' : '回复已完成。';
    case 'FAILED': return (publish ? '发布失败。' : '回复失败。') + (error || '没有收到具体原因。');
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
