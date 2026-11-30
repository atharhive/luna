/**
 * Search over the twin's own vocabulary: places, objects, rooms and audit
 * findings. Deliberately not an LLM call: the palette has to answer in one
 * frame while a judge is typing, and every result must be explainable.
 */

export function normalize(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    prev = row;
  }
  return prev[b.length];
}

export function termScore(term, candidate) {
  if (!term || !candidate) return 0;
  if (candidate === term) return 1;
  if (candidate.startsWith(term)) return 0.86;
  if (candidate.includes(term)) return 0.66;
  const distance = levenshtein(term, candidate);
  if (distance <= 1 && term.length >= 4) return 0.44;
  if (distance <= 2 && term.length >= 7) return 0.3;
  return 0;
}

export function scoreEntry(entry, query) {
  const terms = normalize(query).split(" ").filter(Boolean);
  if (!terms.length) return { score: 0.5, matched: [] };
  const haystacks = [entry.name, entry.label, entry.category, ...(entry.aliases ?? []), entry.note]
    .filter(Boolean)
    .map(normalize);
  const tokens = haystacks.flatMap((h) => h.split(" ").filter(Boolean));
  let total = 0;
  const matched = [];
  for (const term of terms) {
    let best = 0;
    for (let i = 0; i < haystacks.length; i += 1) {
      const value = haystacks[i];
      const direct = termScore(term, value);
      if (direct > best) best = direct;
      for (const token of value.split(" ")) {
        const s = termScore(term, token);
        if (s > best) best = s;
      }
    }
    if (best > 0) {
      matched.push(term);
      total += best;
    }
  }
  if (!matched.length) return { score: 0, matched };
  // coverage matters more than raw sum: all terms should land
  const coverage = matched.length / terms.length;
  return { score: (total / terms.length) * (0.55 + 0.45 * coverage), matched };
}

export function search(entries, query, { limit = 12, filter = null } = {}) {
  const pool = filter ? entries.filter(filter) : entries;
  return pool
    .map((entry) => ({ entry, ...scoreEntry(entry, query) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || String(a.entry.name).localeCompare(String(b.entry.name)))
    .slice(0, limit);
}

export function poiEntries(structure) {
  return (structure.pois ?? []).map((poi) => ({
    kind: "poi",
    id: poi.id,
    name: poi.name,
    label: poi.name,
    category: poi.category ?? "place",
    aliases: poi.aliases ?? [],
    note: poi.note,
    at: poi.at,
    ref: poi,
  }));
}

export function findingEntries(findings) {
  return findings.map((f) => ({
    kind: "finding",
    id: f.id,
    name: f.title,
    label: f.element.label,
    category: f.severity,
    aliases: [f.rule, f.clause, f.severity],
    note: f.detail,
    at: f.at,
    ref: f,
  }));
}

export function objectEntries(structure) {
  return (structure.objects ?? []).map((o) => ({
    kind: "object",
    id: o.id,
    name: o.label ?? o.id,
    label: o.label ?? o.id,
    category: o.category ?? "object",
    aliases: [],
    note: null,
    at: o.box?.centre ?? null,
    ref: o,
  }));
}
