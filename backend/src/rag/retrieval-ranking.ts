import type { RetrievedSource } from './rag.types';

const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
const stopWords = new Set(['的', '了', '是', '在', '和', '与', '或', '我', '你', '请', '什么', '如何', '多久', '哪些', '可以', '需要', '怎么', '多少', '我们', '一下', '一个', '进行', '是否', '这个']);

export function terms(text: string) {
  return [...segmenter.segment(text.toLowerCase())]
    .filter((entry) => entry.isWordLike && !stopWords.has(entry.segment))
    .map((entry) => entry.segment);
}

export function keywordRanking(question: string, sources: RetrievedSource[]) {
  const index = new SparseIndex();
  index.replaceDocument('', sources);
  const allowed = new Set(sources.map((source) => source.id));
  return index.search(question, allowed, index.statistics(allowed));
}

export interface SparseStatistics { count: number; averageLength: number }

/** Single-process posting lists. Authorization is applied before corpus statistics and scoring. */
export class SparseIndex {
  private readonly rows = new Map<string, { source: RetrievedSource; length: number; frequencies: Map<string, number> }>();
  private readonly documents = new Map<string, Set<string>>();
  private readonly postings = new Map<string, Map<string, number>>();

  replaceDocument(documentId: string, sources: RetrievedSource[]) {
    for (const id of this.documents.get(documentId) || []) {
      const row = this.rows.get(id)!;
      for (const term of row.frequencies.keys()) {
        const posting = this.postings.get(term)!;
        posting.delete(id);
        if (!posting.size) this.postings.delete(term);
      }
      this.rows.delete(id);
    }
    this.documents.delete(documentId);
    if (!sources.length) return;
    this.documents.set(documentId, new Set(sources.map((source) => source.id)));
    for (const source of sources) {
      const words = terms(source.title + ' ' + source.title + ' ' + source.content);
      const frequencies = new Map<string, number>();
      for (const word of words) frequencies.set(word, (frequencies.get(word) || 0) + 1);
      this.rows.set(source.id, { source, length: words.length, frequencies });
      for (const [term, frequency] of frequencies) {
        const posting = this.postings.get(term) || new Map<string, number>();
        posting.set(source.id, frequency);
        this.postings.set(term, posting);
      }
    }
  }

  statistics(allowed: Set<string>): SparseStatistics {
    let length = 0, count = 0;
    for (const id of allowed) {
      const row = this.rows.get(id);
      if (row) { length += row.length; count++; }
    }
    return { count, averageLength: length / (count || 1) };
  }

  search(question: string, allowed: Set<string>, statistics: SparseStatistics) {
    const scores = new Map<string, number>();
    for (const word of new Set(terms(question))) {
      const posting = this.postings.get(word);
      if (!posting) continue;
      const matches = [...posting].filter(([id]) => allowed.has(id));
      const inverse = Math.log(1 + (statistics.count - matches.length + 0.5) / (matches.length + 0.5));
      for (const [id, frequency] of matches) {
        const row = this.rows.get(id)!;
        const score = inverse * frequency * 2.2 /
          (frequency + 1.2 * (0.25 + 0.75 * row.length / (statistics.averageLength || 1)));
        scores.set(id, (scores.get(id) || 0) + score);
      }
    }
    return [...scores].map(([id, score]) => ({ ...this.rows.get(id)!.source, score, channels: ['BM25'] }))
      .filter((source) => source.score > 0).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  }
}

export interface RankedCandidate {
  source: RetrievedSource;
  channel: string;
  rank: number;
}

export function fuseCandidates(candidates: RankedCandidate[]) {
  const unique = new Map<string, RankedCandidate>();
  for (const candidate of candidates) {
    const key = JSON.stringify([candidate.channel, candidate.source.id]);
    const previous = unique.get(key);
    if (!previous || candidate.rank < previous.rank) unique.set(key, candidate);
  }
  const scores = new Map<string, RetrievedSource>();
  for (const { source, channel, rank } of unique.values()) {
    const previous = scores.get(source.id);
    scores.set(source.id, {
      ...source, score: (previous?.score || 0) + 1 / (60 + rank),
      channels: [...new Set([...(previous?.channels || []), channel])],
    });
  }
  return [...scores.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

export function mergeRanks(lists: RetrievedSource[][]) {
  return fuseCandidates(lists.flatMap((list) => list.flatMap((source, position) =>
    source.channels.map((channel) => ({ source, channel, rank: position + 1 })))));
}
