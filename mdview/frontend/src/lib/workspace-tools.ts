export interface Place {
  path: string
  name: string
  line?: number
  anchor?: string
  context?: string
  term?: string
}

export function bookmark(path: string, name: string, source: string, line: number): Place | undefined {
  const rows = source.split(/\r?\n/)
  let i = line - 1
  while (i < rows.length && !rows[i]?.trim()) i++
  if (!rows[i]) return
  return { path, name, line:i+1, anchor:rows[i], context:rows[i+1] || '' }
}

// A missing or ambiguous anchor should never silently select another paragraph.
export function locate(place: Place, source: string) {
  if (!place.anchor) return 0
  const rows = source.split(/\r?\n/)
  const matches: number[] = []
  for (let i=0; i<rows.length; i++) if (rows[i] === place.anchor) matches.push(i)
  if (matches.length === 1) return matches[0]+1
  const exact = matches.filter(i => (rows[i+1] || '') === place.context)
  return exact.length === 1 ? exact[0]+1 : 0
}

export function loadPlaces(): Place[] {
  try {
    const data = JSON.parse(localStorage.getItem('mdview.places') || '[]')
    return data.filter((p: Place) => p && typeof p.path === 'string' && typeof p.name === 'string'
      && (!p.line || typeof p.anchor === 'string'))
  } catch { return [] }
}

// Align unchanged lines in order. Trim shared ends before scanning the middle
// so an insertion at the start of a large document doesn't shift the whole diff.
export function compareLines(before: string, after: string) {
  const a = before.split(/\r?\n/), b = after.split(/\r?\n/)
  let i=0, j=0, endA=a.length, endB=b.length
  while (i<endA && j<endB && a[i]===b[j]) { i++; j++ }
  while (endA>i && endB>j && a[endA-1]===b[endB-1]) { endA--; endB-- }
  const changes: {sign:string; line:number; text:string}[] = []
  let count = 0
  function add(sign:string, index:number, text:string, start=0) {
    if (++count > 300) return
    const excerpt = (start ? '…' : '') + text.slice(start,start+1200) + (text.length>start+1200?'…':'')
    changes.push({sign, line:index+1, text:excerpt})
  }
  while (i<endA || j<endB) {
    if (i<endA && j<endB && a[i]===b[j]) { i++; j++; continue }
    if (j===endB) { add('−',i,a[i++]); continue }
    if (i===endA) { add('+',j,b[j++]); continue }
    // A bounded lookahead avoids a quadratic table on large, unrelated backups.
    let offset=1
    while (offset<=32 && a[i+offset]!==b[j] && b[j+offset]!==a[i]) offset++
    if (a[i+offset]===b[j] && i+offset<endA) add('−',i,a[i++])
    else if (b[j+offset]===a[i] && j+offset<endB) add('+',j,b[j++])
    else {
      let first=0
      while (a[i][first]===b[j][first]) first++
      const start = Math.max(0,first-100)
      add('−',i,a[i++],start)
      add('+',j,b[j++],start)
    }
  }
  return { count, changes }
}
