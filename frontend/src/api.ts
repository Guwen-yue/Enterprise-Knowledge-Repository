export type User = {
  id: string;
  username: string;
  name: string;
  department: string;
  active: number;
  roles: string[];
  permissions: string[];
  directPermissions?: string[];
};
export type Settings = {
  topK: number;
  rerank: boolean;
  queryExpansion: boolean;
  channels: { vector: boolean; keyword: boolean };
  deepSearch: boolean;
  webMode: "off" | "manual" | "auto";
  langsmithEnabled: boolean;
};
export type KB = {
  id: string;
  name: string;
  description: string;
  color: string;
  documentCount: number;
};
export type Bootstrap = {
  user: User;
  knowledgeBases: KB[];
  stats: {
    documents: number;
    chunks: number;
    indexed: number;
    conversations: number;
  };
  settings: Settings;
  capabilities: {
    model: boolean;
    modelName: string;
    rerank: boolean;
    web: boolean;
    langsmith: boolean;
    retrievalBackend: string;
  };
  roles: { id: string; name: string; description: string; permissions: string[] }[];
  permissions: string[];
};
export type Source = {
  id: string;
  documentId: string | null;
  title: string;
  content: string;
  position: number;
  score: number;
  channels: string[];
  source: string;
  url?: string;
};
export type Step = { name: string; detail: string; ms: number };
export type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources: Source[];
  trace: Step[];
  restricted?: boolean;
};
export type Conversation = { id: string; title: string; updated_at: string };
export type DocumentRecord = {
  id: string;
  kbId: string;
  title: string;
  roles: string[];
  fileType: string;
  byteSize: number;
  createdAt: string;
  chunkCount?: number;
  indexedCount?: number;
  content?: string;
};
export type Dataset = {
  id: string;
  name: string;
  description: string;
  examples: { id?: string; question: string; answer: string }[];
};
export type Scores = Record<
  "groundedness" | "helpfulness" | "relevance",
  { score: number; reason: string }
>;
export type Evaluation = {
  id: string;
  dataset_id: string;
  langsmithUrl?: string | null;
  status: string;
  mode: string;
  strategy: string;
  error?: string;
  created_at: string;
  summary: Record<string, number>;
  results: {
    question: string;
    reference: string;
    answer: string;
    sources: Source[];
    scores: Scores;
    latencyMs: number;
    restricted?: boolean;
  }[];
};
export type AuthUser = {
  userId: string; username: string; realName?: string; department?: string;
  status?: number; roles: string[]; permissions: string[]; directPermissions?: string[];
};
export const toUser = (user: AuthUser): User => ({
  id: user.userId, username: user.username, name: user.realName || user.username,
  department: user.department || '', active: user.status ?? 1,
  roles: user.roles, permissions: user.permissions, directPermissions: user.directPermissions,
});
type Session = { accessToken: string; refreshToken: string; userInfo: AuthUser };
let session: Session | null = null;
try {
  session = JSON.parse(sessionStorage.getItem("zhixu-session") || "null");
} catch {
  sessionStorage.removeItem("zhixu-session");
}
export function setSession(next: Session | null) {
  session = next;
  if (next) sessionStorage.setItem("zhixu-session", JSON.stringify(next));
  else sessionStorage.removeItem("zhixu-session");
}
export const hasSession = () => Boolean(session);
let refreshing: Promise<void> | null = null;
async function refresh() {
  if (!refreshing)
    refreshing = (async () => {
      const response = await fetch("/api/auth/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: session?.refreshToken }),
      });
      if (!response.ok) {
        setSession(null);
        window.dispatchEvent(new Event("zhixu-logout"));
        throw new Error("登录已过期，请重新登录");
      }
      setSession(await response.json());
    })().finally(() => {
      refreshing = null;
    });
  return refreshing;
}
async function request(
  url: string,
  options: RequestInit = {},
  retry = true,
): Promise<Response> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData))
    headers.set("Content-Type", "application/json");
  if (session) headers.set("Authorization", "Bearer " + session.accessToken);
  const response = await fetch("/api" + url, { ...options, headers });
  if (response.status === 401 && retry && session) {
    await refresh();
    return request(url, options, false);
  }
  if (!response.ok) {
    let message = "请求失败，请稍后重试";
    try {
      message = (await response.json()).message || message;
    } catch {
      /* non-JSON proxy response */
    }
    throw new Error(message);
  }
  return response;
}
export async function api<T = unknown>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const result = await (await request(url, options)).json();
  if (url === "/bootstrap") result.user = toUser(result.user);
  return result as T;
}
export const post = <T = unknown>(url: string, body: unknown = {}) =>
  api<T>(url, { method: "POST", body: JSON.stringify(body) });
export async function login(username: string, password: string) {
  const result = await post<Session>("/auth/login", { username, password });
  setSession(result);
  return result;
}
export async function logout() {
  try {
    await post("/auth/logout");
  } finally {
    setSession(null);
  }
}
export async function streamChat(
  conversationId: string,
  body: unknown,
  onEvent: (event: string, data: Record<string, unknown>) => void,
  signal: AbortSignal,
) {
  const response = await request(
    "/conversations/" + conversationId + "/messages",
    { method: "POST", body: JSON.stringify(body), signal },
  );
  if (!response.body) throw new Error("未收到回答流");
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let buffer = "",
    doneEvent = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const event = block
          .split("\n")
          .find((line) => line.startsWith("event:"))
          ?.slice(6)
          .trim();
        const data = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim())
          .join("\n");
        if (event && data) {
          if (event === "done") doneEvent = true;
          if (event === "error") throw new Error(JSON.parse(data).message);
          onEvent(event, JSON.parse(data));
        }
      }
    }
    if (!doneEvent) throw new Error("连接已中断，回答尚未保存，请重试");
  } finally {
    reader.releaseLock();
  }
}
