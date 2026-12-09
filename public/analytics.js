import { api } from './api.js';

const uuidV4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const number = new Intl.NumberFormat('zh-CN');

function newId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // 普通 HTTP 上仍可使用 getRandomValues，手工设置 UUID v4 的版本和变体位。
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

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
  let needsVisit = Boolean(slug);
  let busy = false;
  let timer;
  function clear() {
    footer.hidden = true;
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
