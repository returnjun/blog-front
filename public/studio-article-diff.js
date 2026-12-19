// Compare lines without parsing untrusted Markdown or allocating an unbounded edit matrix.
export function compareLines(previous, proposed) {
  const lines = text => text ? text.split('\n') : [];
  const a = lines(previous), b = lines(proposed);
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA-1] === b[endB-1]) { endA--; endB--; }
  const changes = [];
  function append(kind, line) {
    if (changes.at(-1)?.kind === kind) changes.at(-1).lines.push(line);
    else changes.push({ kind, lines: [line] });
  }
  for (let i = 0; i < start; i++) append('same', a[i]);
  let i = start, j = start;
  const width = endB-start+1, cells = (endA-start+1)*width;
  if (cells <= 350000 && i < endA && j < endB) {
    const table = new Uint32Array(cells);
    const at = (x, y) => (x-start)*width+y-start;
    for (let x=endA-1; x>=start; x--) for (let y=endB-1; y>=start; y--) {
      table[at(x,y)] = a[x] === b[y] ? 1 + table[at(x+1,y+1)] : Math.max(table[at(x+1,y)], table[at(x,y+1)]);
    }
    while (i < endA && j < endB) {
      if (a[i] === b[j]) { append('same', a[i++]); j++; }
      else if (table[at(i+1,j)] >= table[at(i,j+1)]) append('removed', a[i++]);
      else append('added', b[j++]);
    }
  }
  while (i < endA) append('removed', a[i++]);
  while (j < endB) append('added', b[j++]);
  for (let n = endA; n < a.length; n++) append('same', a[n]);
  return changes;
}

export function shanghaiDate(instant) {
  if (!instant) return '';
  const date = new Date(instant);
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
