import type { RetrievedSource } from './rag.types';

const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
const stopWords = new Set(['的', '了', '是', '在', '和', '与', '或', '我', '你', '请', '什么', '如何', '多久', '哪些', '可以', '需要', '怎么', '多少', '我们', '一下', '一个', '进行', '是否', '这个']);

export function terms(text: string) {
  return [...segmenter.segment(text.toLowerCase())]
    .filter((entry) => entry.isWordLike && !stopWords.has(entry.segment))
    .map((entry) => entry.segment);
}

export function keywordRanking(question: string, sources: RetrievedSource[]) {
  const words = [...new Set(terms(question))];
  if (!words.length) return [];
  const rows = sources.map((source) => ({ source, words: terms(source.title + ' ' + source.title + ' ' + source.content) }));
  const avg = rows.reduce((sum, row) => sum + row.words.length, 0) / (rows.length || 1);
  const frequencies = new Map(words.map((word) => [word, rows.filter((row) => row.words.includes(word)).length]));
  return rows.map((row) => {
    let score = 0;
    for (const word of words) {
      const frequency = row.words.filter((entry) => entry === word).length;
      if (!frequency) continue;
      const docFrequency = frequencies.get(word)!;
      const inverse = Math.log(1 + (rows.length - docFrequency + 0.5) / (docFrequency + 0.5));
      score += inverse * frequency * 2.2 / (frequency + 1.2 * (0.25 + 0.75 * row.words.length / (avg || 1)));
    }
    return { ...row.source, score, channels: ['BM25'] };
  }).filter((row) => row.score > 0).sort((a, b) => b.score - a.score);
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
