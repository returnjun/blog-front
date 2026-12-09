import { api } from './api.js';

export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function action(text, onClick, className = 'rd-button') {
  const button = element('button', text, className);
  button.type = 'button';
  button.addEventListener('click', onClick);
  return button;
}

export function link(text, url) {
  const a = element('a', text, 'rd-link');
  a.href = url;
  return a;
}

export function feedback() {
  const note = element('p', '', 'rd-feedback');
  note.setAttribute('role', 'status');
  return note;
}

export async function currentReader(signal) {
  try { return await api('/reader/session', { signal }); }
  catch (error) {
    if (error.status === 401) return null;
    throw error;
  }
}

// 返回地址只接受本站文章或“关于”页，避免登录链接被用来跳转到站外。
export function articleReturnPath(raw, origin) {
  if (!raw) return null;
  try {
    const target = new URL(raw, origin);
    if (target.origin !== origin || !/^\/(?:articles\/[a-z0-9-]+|about)\/?$/.test(target.pathname)) return null;
    return target.pathname + '#comments';
  } catch { return null; }
}

export const statusNames = {
  PENDING: '待审核', APPROVED: '已公开', REJECTED: '未通过', HIDDEN: '已隐藏', WITHDRAWN: '已撤回'
};

const draftPrefix = 'blog.comment.draft:';
const memoryDrafts = new Map();

export function readDraft(id) {
  const key = draftPrefix + id;
  try { return sessionStorage.getItem(key) ?? memoryDrafts.get(key) ?? ''; }
  catch { return memoryDrafts.get(key) || ''; }
}

export function saveDraft(id, text) {
  const key = draftPrefix + id;
  if (text) memoryDrafts.set(key, text);
  else memoryDrafts.delete(key);
  try {
    if (text) sessionStorage.setItem(key, text);
    else sessionStorage.removeItem(key);
  } catch { /* 当前标签页内存仍可用于切换表单。 */ }
}

export function clearDrafts() {
  memoryDrafts.clear();
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(draftPrefix)) sessionStorage.removeItem(key);
    }
  } catch { /* 浏览器关闭存储时无需处理。 */ }
}

export function commentRow(comment, showStatus = false) {
  const row = element('article', null, 'rd-comment');
  const head = element('header');
  head.append(element('strong', comment.nickname));
  if (showStatus) head.append(element('span', statusNames[comment.status] || comment.status, 'rd-status'));
  const date = new Date(comment.createdAt);
  if (!Number.isNaN(date.getTime())) {
    const time = element('time', date.toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }));
    time.dateTime = comment.createdAt;
    head.append(time);
  }
  // 留言为纯文本，包含标签、代码或链接的正文也按原文显示。
  row.append(head, element('p', comment.body, 'rd-body'));
  return row;
}
