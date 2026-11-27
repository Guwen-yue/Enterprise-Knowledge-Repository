import type { WorkspaceSettings } from '../system/settings.service';

export const RAG_MESSAGES = {
  noEvidence: '知识库中没有找到与该问题相关的内容。可以换个说法，或确认相关文档是否已上传。',
  noDocuments: '当前知识库暂无相关文档。',
  outOfScope: '我只回答公司知识相关的问题。',
  smallTalk: '你好，我是知序企业知识助手，可以查询公司内部文档并附引用回答。',
} as const;

export interface RetrievedSource {
  id: string;
  documentId: string | null;
  title: string;
  content: string;
  position: number;
  score: number;
  channels: string[];
  source: 'knowledge' | 'web';
  url?: string;
}

export interface RetrievalStep {
  name: string;
  detail: string;
  ms: number;
}

export interface RetrievalOptions extends Partial<WorkspaceSettings> {
  kbId?: string;
  conversationId?: string;
  webSearch?: boolean;
}

export interface RetrievalResult {
  sources: RetrievedSource[];
  trace: RetrievalStep[];
  warnings: string[];
  queries: string[];
  direct: boolean;
  mode: 'model' | 'extract';
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface PreparedAnswer extends RetrievalResult {
  answer?: string;
  messages?: ChatMessage[];
}
