import { draftText, isDraftText } from './studio-ai-files.js';

const base = '/admin/ai';
export const processing = task => task?.state === 'QUEUED' || task?.state === 'RUNNING';
export const submitPath = id => id == null ? base + '/tasks' : base + '/conversations/' + encodeURIComponent(id) + '/tasks';
export const taskPath = (id, requestId) => submitPath(id) + '/' + encodeURIComponent(requestId);
export const matches = (left, right) => Boolean(left?.requestId && left.requestId === right?.requestId);

// 以实际提交的内容计数，和后端 String.length() 一致。避免原生 maxlength 截断消息末尾的要求。
export const maxMessageLength = 12000;

// 粘贴大段资料时留下选区外的提问。逐字输入越界、拖入长文或恢复旧草稿时则保留完整正文。
export function attachLongMessage(draft, insertion = draft.blockedPaste) {
  if (draft.pending || draft.content.trim().length <= maxMessageLength) return false;
  const separate = insertion && insertion.text.length > insertion.remaining.length &&
    insertion.remaining.trim().length <= maxMessageLength;
  const text = separate ? insertion.text : draft.content;
  const items = [...draft.images, ...draft.attachments];
  let item;
  try {
    item = draftText(text, items);
  } catch (error) {
    // 附件满时先保留选区外的提问，腾出位置后仍只转换粘贴的部分。
    if (separate) draft.blockedPaste = insertion;
    throw error;
  }
  // 附件校验成功之前不改动原文，容量不足时可以直接移除其它附件后重试。
  draft.attachments.push(item);
  draft.content = separate ? insertion.remaining : '';
  delete draft.blockedPaste;
  return true;
}

export function composerState({ content, images, attachments }) {
  const length = content.trim().length;
  const hasContent = Boolean(length || images.length || attachments.length);
  const overLimit = length > maxMessageLength;
  return { hasContent, overLimit, canSend: hasContent && !overLimit };
}

export function payloadFor(draft) {
  if (draft.attachments.some(isDraftText)) throw new Error('长文尚未上传，已保留草稿。');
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
