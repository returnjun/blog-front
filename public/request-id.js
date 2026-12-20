export function newId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // 普通 HTTP 上仍可使用 getRandomValues，手工设置 UUID v4 的版本和变体位。
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
