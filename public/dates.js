export const firstDay = '1000-01-01';
export const lastDay = '9999-12-31';

export function validDate(value) {
  if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(value)) return false;
  const parsed = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

// 日历只对整天做加减，跨夏令时和浏览器时区时仍是同一个日历日。
export function moveDay(value, days) {
  const day = new Date(value + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() + days);
  if (day.getUTCFullYear() < 1000) return firstDay;
  if (day.getUTCFullYear() > 9999) return lastDay;
  return day.toISOString().slice(0, 10);
}

// Spring accepts both region IDs and fixed offsets, including offsets with seconds.
export function siteDateFormatter(locale, options, zone) {
  const offset = /^(?:UTC|GMT|UT)?([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(zone || '');
  if (offset) {
    const seconds = Number(offset[2]) * 3600 + Number(offset[3]) * 60 + Number(offset[4] || 0);
    const shift = seconds * (offset[1] === '-' ? -1000 : 1000);
    const utc = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
    return {
      format: value => utc.format(Number(value) + shift),
      formatToParts: value => utc.formatToParts(Number(value) + shift)
    };
  }
  const timeZone = zone === 'Z' || zone === 'UT' ? 'UTC' : zone;
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone });
  } catch {
    // A browser can have an older time-zone database than the JVM.
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
  }
}
