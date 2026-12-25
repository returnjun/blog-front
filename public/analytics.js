import { api } from './api.js';
import { newId } from './request-id.js';

const uuidV4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const number = new Intl.NumberFormat('zh-CN');

// 在同一次跨标签写事务内读取和创建共享标识，提交后才允许发送首次访问。
function visitorId() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('blog-analytics', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('identity');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('identity', 'readwrite');
      let id;
      const store = tx.objectStore('identity');
      const read = store.get('visitor');
      read.onsuccess = () => {
        if (uuidV4.test(read.result)) {
          id = read.result;
          return;
        }
        try { id = newId(); store.put(id, 'visitor'); } catch { tx.abort(); }
      };
      tx.oncomplete = () => { db.close(); resolve(id); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  }).catch(() => null); // 第一方存储不可用时仅读取公开快照。
}

/** 仅在公开内容已呈现后调用。退出当前路由时取消请求、计时器和监听。 */
export function trackPublicPage(signal, { slug, articleStats } = {}) {
  if (signal.aborted) return;
  const footer = document.getElementById('site-online');
  const visitors = document.getElementById('home-visitors');
  let needsVisit = Boolean(slug);
  let busy = false;
  let timer;
  function clear() {
    footer.hidden = true;
    if (visitors) visitors.hidden = true;
    if (articleStats) articleStats.hidden = true;
  }
  async function update() {
    clearTimeout(timer);
    if (signal.aborted || document.visibilityState !== 'visible' || busy) return;
    busy = true;
    let retry = true;
    try {
      const id = await visitorId();
      if (signal.aborted || document.visibilityState !== 'visible') return;
      const result = id
        ? await api('/analytics/' + (needsVisit ? 'visit' : 'heartbeat'), {
          method: 'POST', body: { visitorId: id, articleSlug: slug }, signal
        })
        : await api(slug ? '/analytics/articles/' + encodeURIComponent(slug) : '/analytics/site', { signal });
      if (signal.aborted) return;
      if (id) needsVisit = false;
      footer.textContent = '全站在线 ' + number.format(result.siteOnline) + ' 人';
      footer.hidden = false;
      if (visitors) {
        visitors.hidden = !Number.isSafeInteger(result.siteVisitors) || result.siteVisitors < 0;
        if (!visitors.hidden) visitors.querySelector('[data-visitor-total]').textContent = number.format(result.siteVisitors);
      }
      if (articleStats) {
        articleStats.textContent = '阅读 ' + number.format(result.viewCount) + ' 次 · 本文在线 ' + number.format(result.articleOnline) + ' 人';
        articleStats.hidden = false;
      }
    } catch (error) {
      if (signal.aborted) return;
      clear();
      retry = error.status !== 404;
    } finally {
      busy = false;
      if (retry && !signal.aborted && document.visibilityState === 'visible') timer = setTimeout(update, 30_000);
    }
  }
  document.addEventListener('visibilitychange', update, { signal });
  window.addEventListener('pageshow', event => { if (event.persisted) update(); }, { signal });
  signal.addEventListener('abort', () => { clearTimeout(timer); clear(); }, { once: true });
  update();
}
