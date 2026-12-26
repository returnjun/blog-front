const DAY = 86400000;
const groups = [
  ['全部', ''], ['文章', 'ARTICLE_'], ['作品与工具', 'PROJECT_|TOOL_'],
  ['对话', 'AI_'], ['相册', 'ALBUM_'], ['媒体与音乐', 'MEDIA_|MUSIC_'], ['站点管理', 'COMMENT_|CATEGORY_|SETTING_|FRIEND_LINK_']
];

// Dates from the API are Beijing calendar days. Use UTC only as a date counter so
// the same Monday column appears even when the viewer is in a different timezone.
export function activityGrid(data, filter = '') {
  const first = Date.parse(data.startDate + 'T00:00:00Z');
  const last = Date.parse(data.endDate + 'T00:00:00Z');
  const offset = (new Date(first).getUTCDay() + 6) % 7;
  const columns = Math.ceil((offset + (last - first) / DAY + 1) / 7);
  const byDate = new Map(data.days.map(day => [day.date, day.actions]));
  const cells = [], months = [];
  const prefixes = filter.split('|');
  let total = 0, activeDays = 0;
  for (let time = first; time <= last; time += DAY) {
    const d = new Date(time);
    const date = d.toISOString().slice(0, 10);
    const index = offset + cells.length;
    const col = Math.floor(index / 7);
    const day = d.getUTCDate(), month = d.getUTCMonth() + 1;
    if ((day === 1 || time === first) && col <= columns - 2) {
      if (months.length && col - months.at(-1).col < 3) months.pop();
      months.push({ month, col });
    }
    const actions = (byDate.get(date) || []).filter(a => prefixes.some(prefix => a.code.startsWith(prefix)));
    const count = actions.reduce((sum, action) => sum + action.count, 0);
    const level = !count ? 0 : count === 1 ? 1 : count < 4 ? 2 : count < 8 ? 3 : 4;
    total += count;
    if (count) activeDays++;
    cells.push({ date, month, day, actions, count, level, col, row: index % 7 });
  }
  return { cells, months, columns, total, activeDays };
}

export function mountActivity(panel, { api, signal, el, mark }) {
  const header = el('header', 'st-activity-head');
  const heading = el('h2', '', '创作足迹');
  heading.prepend(mark('stamp'));
  const picker = (label, values) => {
    const select = el('select');
    select.setAttribute('aria-label', label);
    for (const [text, value] of values) select.add(new Option(text, value));
    return select;
  };
  const category = picker('操作类型', groups);
  const period = picker('记录年份', [['近一年', '']]);
  header.append(heading, category, period);
  const content = el('div', 'st-activity-body', '正在读取足迹…');
  panel.append(header, content);
  let data;
  category.addEventListener('change', () => { if (data) draw(); });
  period.addEventListener('change', load);

  async function load() {
    panel.setAttribute('aria-busy', 'true');
    period.disabled = category.disabled = true;
    try {
      const result = await api('/admin/activity' + (period.value ? '?year=' + period.value : ''), { signal });
      if (signal.aborted) return;
      if (!data) {
        for (let y = Number(result.today.slice(0, 4)); y >= result.firstYear; y--) {
          period.add(new Option(y + ' 年', y));
        }
      }
      data = result;
      draw();
    } catch (error) {
      if (signal.aborted) return;
      const retry = el('button', 'st-btn', '重试');
      retry.type = 'button';
      retry.onclick = load;
      content.replaceChildren(el('span', 'st-error', '暂时无法读取创作记录。'), retry);
    } finally {
      panel.removeAttribute('aria-busy');
      period.disabled = false;
      category.disabled = !data;
    }
  }

  function draw() {
    const { cells, months, columns, total, activeDays } = activityGrid(data, category.value);
    const heatmap = el('div', 'st-heatmap');
    const scale = el('div', 'st-heat-weekdays');
    for (const [n, weekday] of ['一','三','五','日'].entries()) {
      const label = el('span', '', weekday);
      label.style.gridRow = 2 * n + 2;
      scale.append(label);
    }
    const viewport = el('div', 'st-heat-viewport');
    const grid = el('div', 'st-heat-grid');
    grid.style.setProperty('--weeks', Math.max(3, columns));
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', '每日操作次数，方向键选择日期，回车查看明细');
    for (const m of months) {
      const label = el('span', 'st-heat-month', m.month + '月');
      label.style.gridColumn = (m.col + 1) + ' / span 2';
      grid.append(label);
    }
    const footer = el('div', 'st-activity-foot');
    const summary = el('button', 'st-heat-total');
    summary.type = 'button';
    summary.disabled = !total;
    summary.setAttribute('aria-expanded', 'false');
    const legend = el('span', 'st-heat-legend', '少');
    legend.title = '每天 0、1、2–3、4–7、8 次以上';
    for (let i = 0; i < 5; i++) {
      const mark = el('i');
      mark.dataset.level = i;
      legend.append(mark);
    }
    legend.append('多');
    footer.append(summary, legend);
    const detail = el('div', 'st-heat-detail');
    detail.hidden = true;
    detail.setAttribute('aria-live', 'polite');
    const active = cells.filter(c => c.count);
    const buttons = [];
    let chosen = null;
    let tab = active.at(-1) ?? cells.at(-1);
    function focus(cell) {
      buttons[tab.index].tabIndex = -1;
      tab = cell;
      buttons[tab.index].tabIndex = 0;
    }
    function describe(cell) {
      return cell.month + '月' + cell.day + '日 · ' + (cell.count ? cell.count + ' 次操作' : '没有记录');
    }
    function preview(cell) {
      if (cell || chosen) summary.textContent = describe(cell || chosen);
      else summary.replaceChildren(el('strong', '', String(total)), ' 次操作 · ', el('strong', '', String(activeDays)), ' 天有记录');
      summary.title = chosen ? '收起当天明细' : total ? '查看最近一次记录' : '这段时间没有记录';
    }
    function select(cell) {
      if (chosen) buttons[chosen.index].setAttribute('aria-pressed', 'false');
      chosen = chosen === cell ? null : cell;
      detail.hidden = !chosen;
      summary.setAttribute('aria-expanded', String(!!chosen));
      preview();
      if (!chosen) return;
      const current = buttons[chosen.index];
      current.setAttribute('aria-pressed', 'true');
      focus(chosen);
      current.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const head = el('div', 'st-heat-detail-head');
      head.append(el('strong', '', chosen.date + ' · ' + chosen.count + ' 次'));
      const nav = (label, target, text) => {
        const button = el('button', '', text);
        button.type = 'button';
        button.setAttribute('aria-label', label);
        button.disabled = !target;
        button.onclick = () => {
          select(target);
          if (!target) return;
          (detail.querySelector('[aria-label="' + label + '"]:enabled') || buttons[target.index]).focus({ preventScroll: true });
        };
        head.append(button);
      };
      nav('上一个有记录的日期', active.findLast(d => d.date < chosen.date), '‹');
      nav('下一个有记录的日期', active.find(d => d.date > chosen.date), '›');
      const close = el('button', '', '×');
      close.type = 'button';
      close.setAttribute('aria-label', '收起操作明细');
      close.onclick = () => { select(chosen); current.focus({ preventScroll: true }); };
      head.append(close);
      const list = el('ul', 'st-activity-items');
      for (const action of chosen.actions) {
        const item = el('li', '', action.label);
        item.append(el('b', '', action.count + ' 次'));
        list.append(item);
      }
      detail.replaceChildren(head, list);
      if (!chosen.count) detail.append(el('span', '', '这一天没有符合条件的记录。'));
      if (chosen.actions.some(a => a.code === 'ARTICLE_DATE')) {
        detail.append(el('small', '', '标注发布取自旧文章的发布日期，可能与实际操作日不同。'));
      }
    }
    for (const [index, cell] of cells.entries()) {
      cell.index = index;
      const b = el('button', 'st-heat-cell');
      b.type = 'button';
      b.tabIndex = cell === tab ? 0 : -1;
      b.style.gridColumn = cell.col + 1;
      b.style.gridRow = cell.row + 2;
      b.dataset.level = cell.level;
      b.dataset.date = cell.date;
      b.setAttribute('aria-label', cell.date + '，' + cell.count + ' 次操作');
      b.setAttribute('aria-pressed', 'false');
      if (cell.date === data.today) b.setAttribute('aria-current', 'date');
      b.onpointerenter = () => preview(cell);
      b.onfocus = () => { focus(cell); preview(cell); };
      b.onblur = () => preview();
      b.onclick = () => select(cell);
      b.onkeydown = event => {
        const next = { ArrowLeft: index - 7, ArrowRight: index + 7, ArrowUp: index - 1, ArrowDown: index + 1,
          Home: 0, End: cells.length - 1 }[event.key];
        if (next == null) return;
        event.preventDefault();
        buttons[next]?.focus();
      };
      buttons.push(b);
      grid.append(b);
    }
    grid.onpointerleave = () => preview();
    summary.onclick = () => select(chosen || active.at(-1));
    content.onkeydown = e => {
      if (e.key === 'Escape' && chosen) {
        const current = buttons[chosen.index];
        select(chosen);
        current.focus({ preventScroll: true });
      }
    };
    preview();
    viewport.append(grid);
    heatmap.append(scale, viewport);
    content.replaceChildren(heatmap, footer, detail);
  }
  return load();
}
