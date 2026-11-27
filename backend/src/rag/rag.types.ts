import type { WorkspaceSettings } from '../system/settings.service';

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
  question?: string;
}
