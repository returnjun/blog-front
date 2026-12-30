import MarkdownIt from './vendor/markdown-it/markdown-it.mjs';

const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false });
const localPath = /^\/media\/[1-9]\d*$/;

/** 使用标准 Markdown 链接保存，其他阅读器也能展示图片或提供视频链接。 */
export function formatMediaMarkdown({ kind, src, alt = '', caption = '' }) {
  if (!['image', 'video'].includes(kind) || !localPath.test(src)) {
    throw new Error('文章媒体需要有效的本地图片或视频地址。');
  }
  const oneLine = value => String(value).replace(/\r\n?|\n/g, ' ');
  const label = oneLine(alt).replace(/[\\[\]_*~`!&<>]/g, '\\$&');
  const title = oneLine(caption).replace(/[\\"&]/g, '\\$&');
  return (kind === 'image' ? '!' : '') + '[' + label + '](' + src + '#' + kind +
    (title ? ' "' + title + '"' : '') + ')';
}

// 只解释顶层独占一段的本地媒体；代码、引用、列表、普通超链接沿用原 Markdown 语义。
function paragraphMedia(tokens, i) {
  const open = tokens[i];
  if (open.type !== 'paragraph_open' || open.level !== 0 || open.map[1] !== open.map[0] + 1) return null;
  const inline = tokens[i + 1];
  if (inline?.type !== 'inline' || !inline.content.includes('](/media/') || tokens[i + 2]?.type !== 'paragraph_close') return null;
  const children = inline.children;
  const first = children[0];
  if (!first) return null;
  const image = children.length === 1 && first.type === 'image';
  if (!image && !(first.type === 'link_open' && children.at(-1).type === 'link_close' &&
      children.slice(1, -1).every(token => token.type === 'text'))) return null;
  const url = first.attrGet(image ? 'src' : 'href');
  const kind = image ? 'image' : 'video';
  const suffix = '#' + kind;
  const marked = url.endsWith(suffix);
  const src = marked ? url.slice(0, -suffix.length) : url;
  if (!localPath.test(src) || (!marked && !image)) return null;
  const alt = markdown.renderer.renderInlineAsText(image ? first.children : children.slice(1, -1), markdown.options, {});
  return { kind, src, alt, caption: marked ? first.attrGet('title') || '' : '', marked };
}

markdown.core.ruler.push('article_media', state => {
  if (state.env.articleMedia === false) return;
  const tokens = [];
  for (let i = 0; i < state.tokens.length; i++) {
    const token = state.tokens[i];
    const media = paragraphMedia(state.tokens, i);
    if (media?.marked) {
      const figure = new state.Token('article_figure', 'figure', 0);
      figure.block = true;
      figure.map = token.map;
      figure.meta = { media };
      tokens.push(figure);
      i += 2;
    } else {
      // 普通历史图片可在编辑器原地显示，访客继续使用标准 Markdown 渲染（含原有 title）。
      if (media) token.meta = { media };
      tokens.push(token);
    }
  }
  state.tokens = tokens;
});

markdown.renderer.rules.article_figure = (tokens, i) => {
  const { kind, src, alt, caption } = tokens[i].meta.media;
  const escape = markdown.utils.escapeHtml;
  const content = kind === 'image'
    ? '<img src="' + src + '" alt="' + escape(alt) + '">'
    : '<video controls playsinline preload="metadata" aria-label="' + escape(alt || '视频') + '" src="' + src +
      '"><a href="' + src + '">打开视频</a></video>';
  return '<figure class="article-media">' + content + (caption ? '<figcaption>' + escape(caption) + '</figcaption>' : '') + '</figure>\n';
};

// 仅在公开阅读时补充缺失的说明，优先使用图片题注，不改写原始 Markdown 和编辑器数据。
markdown.core.ruler.push('reading_image_labels', state => {
  if (!state.env.imageContext) return;
  let index = 0;
  const fallback = () => state.env.imageContext + ' · 配图 ' + index;
  for (const token of state.tokens) {
    if (token.type === 'article_figure' && token.meta.media.kind === 'image') {
      index++;
      const media = token.meta.media;
      if (!media.alt.trim()) media.alt = media.caption || fallback();
    }
    if (token.type !== 'inline') continue;
    for (const image of token.children) {
      if (image.type !== 'image') continue;
      index++;
      if (image.content.trim()) continue;
      const label = new state.Token('text', '', 0);
      label.content = image.attrGet('title') || fallback();
      image.children = [label];
    }
  }
});

export function renderArticleMarkdown(source, withMedia = true, imageContext = '') {
  return markdown.render(source, { articleMedia: withMedia, imageContext });
}

// 作品预览只采用正文真正展示的本站图片，包含包在链接里的截图。
export function firstLocalImage(source) {
  if (!source?.includes('/media/')) return null;
  for (const token of markdown.parse(source, { articleMedia: false })) {
    if (token.type !== 'inline') continue;
    for (const child of token.children) {
      if (child.type !== 'image') continue;
      const src = child.attrGet('src').replace(/#image$/, '');
      if (localPath.test(src)) {
        const alt = markdown.renderer.renderInlineAsText(child.children, markdown.options, {});
        return { src, alt };
      }
    }
  }
  return null;
}

function sourceLineStarts(source) {
  const lineStarts = [0];
  for (const newline of source.matchAll(/\r\n?|\n/g)) lineStarts.push(newline.index + newline[0].length);
  return lineStarts;
}

function lineRange(source, starts, from, to) {
  const start = starts[from] ?? source.length;
  let end = starts[to] ?? source.length;
  while (end > start && /[\r\n]/.test(source[end - 1])) end--;
  return { start, end };
}

/** 在代码、列表等结构中粘贴媒体时，保留原文，把媒体放在可独立成段的位置。 */
export function safeMediaInsertion(source, start, end) {
  const starts = sourceLineStarts(source);
  const blocks = markdown.parse(source, {}).filter(token => token.level === 0 && token.map);
  let position = { start, end };
  function protect(from, to, before = false) {
    const range = lineRange(source, starts, from, to);
    const limit = before ? (starts[to] ?? source.length) : range.end;
    const overlaps = start === end ? start >= range.start && start <= limit : start < limit && end > range.start;
    if (overlaps) {
      const offset = before ? range.start : range.end;
      position = { start: offset, end: offset };
    }
  }
  // 链接定义被 Markdown 解析器吸收，行号在相邻可见块之间，与空白行区别处理。
  function protectDefinitions(from, to) {
    let first;
    for (let i = from; i <= to; i++) {
      if (i < to && source.slice(starts[i], starts[i + 1]).trim()) {
        first ??= i;
      } else if (first !== undefined) {
        protect(first, i);
        first = undefined;
      }
    }
  }
  let nextLine = 0;
  for (const token of blocks) {
    const [from, to] = token.map;
    protectDefinitions(nextLine, from);
    nextLine = to;
    if (token.type === 'paragraph_open' && !token.meta?.media) continue;
    let before = false;
    if (token.type === 'fence') {
      const final = lineRange(source, starts, to - 1, to);
      const closing = /^ {0,3}([`~]+)[ \t]*$/.exec(source.slice(final.start, final.end))?.[1] || '';
      // 未闭合的围栏一直延伸到文末，插在其前才不会把媒体保存成示例代码。
      before = to - from === 1 || closing.length < token.markup.length || [...closing].some(ch => ch !== token.markup[0]);
    }
    protect(from, to, before);
  }
  protectDefinitions(nextLine, starts.length);
  return position;
}

// 旧稿可能只用一个换行隔开文字和图，Markdown 将它们读成同一段。只转换实际解析为
// 独立图片的一行；跨行代码或链接中的相同字样继续留在原文内。
function legacyImagesInParagraph(inline, env) {
  const lines = inline.content.split('\n');
  if (lines.length < 2 || lines.length !== inline.map[1] - inline.map[0]) return [];
  const candidates = new Map();
  for (const [index, line] of lines.entries()) {
    const text = line.trim();
    if (!text.startsWith('![') || !text.includes('](/media/') || !text.endsWith(')')) continue;
    const children = [];
    markdown.inline.parse(text, markdown, env, children);
    const image = children[0];
    if (children.length === 1 && image.type === 'image' && localPath.test(image.attrGet('src'))) candidates.set(index, image);
  }
  if (!candidates.size) return [];

  // 行内 token 没有源码行号。在图片描述中临时加行号，只在编辑态的第二次解析中使用；
  // Markdown 仍负责判断其是否藏在跨行代码、链接或其他结构里，原文和访客 HTML 不变。
  let marker = 'EditorImageLine';
  while (inline.content.includes(marker)) marker += 'X';
  for (const index of candidates.keys()) lines[index] = lines[index].replace('![', '![' + marker + index + ':');
  const children = [];
  markdown.inline.parse(lines.join('\n'), markdown, env, children);
  const projections = [];
  for (const token of children) {
    if (token.type !== 'image' || token.level !== 0 || !token.content.startsWith(marker)) continue;
    const index = Number(token.content.slice(marker.length, token.content.indexOf(':')));
    const image = candidates.get(index);
    if (!image || image.attrGet('src') !== token.attrGet('src')) continue;
    const from = inline.map[0] + index;
    const alt = markdown.renderer.renderInlineAsText(image.children, markdown.options, env);
    projections.push({ map: [from, from + 1], media: { kind: 'image', src: image.attrGet('src'), alt, caption: '', marked: false } });
  }
  return projections;
}

/** 保留原始换行和标记，读取旧稿或从源码切回写作模式不会重写整篇文章。 */
export function splitMediaMarkdown(source) {
  const lineStarts = sourceLineStarts(source);
  const parts = [];
  let offset = 0;
  function append(map, media) {
    const { start, end } = lineRange(source, lineStarts, ...map);
    if (start > offset) parts.push({ kind: 'text', raw: source.slice(offset, start) });
    parts.push({ ...media, raw: source.slice(start, end) });
    offset = end;
  }
  const env = {};
  const tokens = markdown.parse(source, env);
  for (const [i, token] of tokens.entries()) {
    if (token.meta?.media) append(token.map, token.meta.media);
    else if (token.type === 'paragraph_open' && token.level === 0 && token.map[1] > token.map[0] + 1) {
      for (const { map, media } of legacyImagesInParagraph(tokens[i + 1], env)) append(map, media);
    }
  }
  if (offset < source.length || !parts.length) parts.push({ kind: 'text', raw: source.slice(offset) });
  return parts;
}
