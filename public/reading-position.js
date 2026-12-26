// The fixed navigation and the optional horizontal outline cover the top of the text.
export function sectionClearance(layout) {
  return layout.dataset.outline === 'top' ? layout.querySelector('.reading-tools').offsetHeight + 16 : 28;
}

function readingLine(body, hidden) {
  const header = hidden ? 0 : document.querySelector('.site-header--adaptive').offsetHeight;
  return header + sectionClearance(body.closest('.reading-layout'));
}

// Siblings in the Markdown flow are ordered vertically. Search only the visible
// block and its rows instead of measuring every paragraph on each slider tick.
function firstAt(elements, line) {
  let low = 0;
  let high = elements.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (elements[mid].getBoundingClientRect().bottom <= line) low = mid + 1;
    else high = mid;
  }
  return low;
}

function rows(block) {
  if (block.matches('table')) return block.rows;
  if (block.matches('ul, ol')) return block.children;
}

// Keep only numbers so the same position can be saved in browser history.
export function captureReadingPosition(body, hidden) {
  if (!body) return null;
  const box = body.getBoundingClientRect();
  const line = readingLine(body, hidden);
  if (box.top > line) return null;
  const index = firstAt(body.children, line);
  const block = body.children[index] || document.getElementById('comments');
  if (!block) return null;
  const items = rows(block);
  const row = items && firstAt(items, line);
  const rect = (items?.[row] || block).getBoundingClientRect();
  const offset = line - rect.top;
  return { index, row, line, width: box.width, offset, height: rect.height };
}

export function readingScrollY(body, saved, hidden) {
  if (!body || !saved) return;
  const line = readingLine(body, hidden);
  if (line === saved.line && body.getBoundingClientRect().width === saved.width) return;
  const block = body.children[saved.index] || document.getElementById('comments');
  if (!block) return;
  const rect = (rows(block)?.[saved.row] || block).getBoundingClientRect();
  // Preserve space before a heading, or relative depth within a long paragraph.
  const offset = saved.offset > 0 && saved.height ? saved.offset * rect.height / saved.height : saved.offset;
  return window.scrollY + rect.top + offset - line;
}
