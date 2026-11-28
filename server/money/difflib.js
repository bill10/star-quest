// The two pieces of Python's difflib that Finnamon's name matching uses: SequenceMatcher's ratio() and
// get_close_matches(). A port of CPython's Lib/difflib.py (no junk function; autojunk only matters for a sequence of 200
// or more items, and every string matched here is a name), so a suggestion ("did you mean …") is the one Finnamon gives.

// The longest matching block of a[alo:ahi] and b[blo:bhi]: [i, j, size], the earliest such block on ties, as CPython
function longestMatch(a, b, b2j, alo, ahi, blo, bhi) {
  let besti = alo, bestj = blo, bestsize = 0;
  let j2len = new Map();
  for (let i = alo; i < ahi; i++) {
    const next = new Map();
    for (const j of b2j.get(a[i]) ?? []) {
      if (j < blo) continue;
      if (j >= bhi) break;
      const k = (j2len.get(j - 1) ?? 0) + 1;
      next.set(j, k);
      if (k > bestsize) { besti = i - k + 1; bestj = j - k + 1; bestsize = k; }
    }
    j2len = next;
  }
  return [besti, bestj, bestsize];
}

function matchingCount(a, b) {
  const b2j = new Map();
  for (let j = 0; j < b.length; j++) { if (!b2j.has(b[j])) b2j.set(b[j], []); b2j.get(b[j]).push(j); }
  const queue = [[0, a.length, 0, b.length]];
  let total = 0;
  while (queue.length) {
    const [alo, ahi, blo, bhi] = queue.pop();
    const [i, j, k] = longestMatch(a, b, b2j, alo, ahi, blo, bhi);
    if (!k) continue;
    total += k;
    if (alo < i && blo < j) queue.push([alo, i, blo, j]);
    if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
  }
  return total;
}

// SequenceMatcher(None, a, b).ratio()
export function ratio(a, b) {
  const t = a.length + b.length;
  return t ? (2 * matchingCount([...a], [...b])) / t : 1;
}

function quickRatio(a, b) {
  const avail = new Map();
  for (const c of b) avail.set(c, (avail.get(c) ?? 0) + 1);
  let m = 0;
  for (const c of a) { const n = avail.get(c) ?? 0; if (n > 0) { m++; avail.set(c, n - 1); } }
  const t = a.length + b.length;
  return t ? (2 * m) / t : 1;
}
const realQuickRatio = (a, b) => { const t = a.length + b.length; return t ? (2 * Math.min(a.length, b.length)) / t : 1; };

// get_close_matches(word, possibilities, n, cutoff): the best n, best first; ties go to the larger string, as Python's
// heapq.nlargest over (score, x) has it
export function closeMatches(word, possibilities, n = 3, cutoff = 0.6) {
  const w = [...word], out = [];
  for (const x of possibilities) {
    const xs = [...x];
    if (realQuickRatio(xs, w) >= cutoff && quickRatio(xs, w) >= cutoff) {
      const r = ratio(x, word);
      if (r >= cutoff) out.push([r, x]);
    }
  }
  out.sort((p, q) => q[0] - p[0] || (q[1] > p[1] ? 1 : q[1] < p[1] ? -1 : 0));
  return out.slice(0, n).map(p => p[1]);
}
