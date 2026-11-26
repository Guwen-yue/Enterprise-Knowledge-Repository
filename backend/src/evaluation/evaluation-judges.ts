import { terms } from '../rag/retrieval-ranking';
import type { RetrievedSource } from '../rag/rag.types';
import type { Scores } from './entities/evaluation-run.entity';

function overlap(target: string, actual: string) {
  const expected = [...new Set(terms(target))], found = new Set(terms(actual));
  return expected.length ? expected.filter((term) => found.has(term)).length / expected.length : 0;
}
export function localJudges(question: string, answer: string, reference: string, sources: RetrievedSource[]): Scores {
  return {
    groundedness: { score: overlap(answer, sources.map((s) => s.content).join('\n')), reason: '回答词项在资料中的覆盖率，仅作本地诊断，不代表事实正确率' },
    helpfulness: { score: overlap(reference, answer), reason: '参考答案词项覆盖率，仅作回归诊断' },
    relevance: { score: sources.length ? sources.reduce((sum, s) => sum + overlap(question, s.content), 0) / sources.length : 0, reason: '问题词项在召回片段中的覆盖率，仅作检索诊断' },
  };
}
