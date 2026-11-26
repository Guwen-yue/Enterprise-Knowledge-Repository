import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCheck,
  ChevronRight,
  CircleHelp,
  FileText,
  FlaskConical,
  LogOut,
  Menu,
  MessageSquare,
  Plus,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
  LoaderCircle,
} from "lucide-react";
import { api, hasSession, login, logout } from "./api";
import type { Bootstrap, Conversation } from "./api";
import { Mark, Badge, roleNames } from "./ui";
import Chat from "./Chat";
import Documents from "./Documents";
import { Retrieval, Evaluations } from "./Experiments";
import { Members, WorkspaceSettings } from "./Management";
type Page =
  "chat" | "documents" | "retrieval" | "evaluation" | "members" | "settings";
const pageTitles: Record<Page, string> = {
  chat: "知识对话",
  documents: "知识文档",
  retrieval: "检索实验室",
  evaluation: "质量评估",
  members: "成员与权限",
  settings: "工作空间设置",
};
function Login({ onLogin }: { onLogin: () => void }) {
  const [username, setUsername] = useState("admin"),
    [password, setPassword] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(username, password);
      onLogin();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login-page">
      <section className="login-story">
        <div className="wordmark light">
          <Mark />
          <span>
            知序<span className="brand-english">ZHIXU</span>
          </span>
        </div>
        <div className="login-copy">
          <span className="eyebrow">A SHARED SOURCE OF KNOWLEDGE</span>
          <h1>
            让每一份知识，
            <br />
            都有迹可循。
          </h1>
          <p>
            连接分散的信息，找到可信的答案。
            <br />
            属于团队的知识，从这里开始流动。
          </p>
          <div className="orbit-art">
            <div className="orbit-ring one" />
            <div className="orbit-ring two" />
            <div className="orbit-ring three" />
            <div className="orbit-core">
              <BookOpen size={34} />
            </div>
            <div className="orbit-node a">
              <FileText size={20} />
            </div>
            <div className="orbit-node b">
              <ShieldCheck size={20} />
            </div>
            <div className="orbit-node c">
              <Sparkles size={20} />
            </div>
            <span className="orbit-label">DOCUMENTS → KNOWLEDGE → ANSWERS</span>
          </div>
        </div>
        <footer>为团队构建可检索、可验证、可管理的知识。</footer>
      </section>
      <section className="login-form-wrap">
        <form className="login-form" onSubmit={submit}>
          <Badge>企业知识工作台</Badge>
          <h2>欢迎回来</h2>
          <p>登录你的工作空间，继续探索团队知识。</p>
          <label>
            账号
            <input
              name="username"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </label>
          <label>
            密码
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="请输入密码"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          {error && (
            <div role="alert" className="inline-error">
              {error}
            </div>
          )}
          <button className="button primary full" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={17} /> : null}
            登录工作空间
            <ArrowRight size={17} />
          </button>
          <div className="login-hint">
            <ShieldCheck size={17} />
            <p>
              首次登录？初始管理员密码保存在后端
              <br />
              <code>data/bootstrap-admin.txt</code> 文件中。
            </p>
          </div>
          <div className="login-footnote">
            基于权限的访问控制 · 每一次回答都有据可查
          </div>
        </form>
      </section>
    </div>
  );
}
export default function App() {
  const [authenticated, setAuthenticated] = useState(hasSession),
    [bootstrap, setBootstrap] = useState<Bootstrap | null>(null),
    [page, setPage] = useState<Page>("chat"),
    [error, setError] = useState(""),
    [toast, setToast] = useState(""),
    [mobileOpen, setMobileOpen] = useState(false),
    [conversations, setConversations] = useState<Conversation[]>([]),
    [conversationId, setConversationId] = useState<string | null>(null),
    [chatVersion, setChatVersion] = useState(0);
  const notify = useCallback((message: string) => setToast(message), []);
  const refresh = useCallback(async () => {
    try {
      setBootstrap(await api<Bootstrap>("/bootstrap"));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  const refreshConversations = useCallback(async () => {
    try {
      setConversations(await api<Conversation[]>("/conversations"));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    const exit = () => {
      setAuthenticated(false);
      setBootstrap(null);
    };
    window.addEventListener("zhixu-logout", exit);
    return () => window.removeEventListener("zhixu-logout", exit);
  }, []);
  useEffect(() => {
    if (authenticated) {
      void refresh();
      void refreshConversations();
    }
  }, [authenticated, refresh, refreshConversations]);
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(""), 4200);
      return () => clearTimeout(t);
    }
  }, [toast]);
  if (!authenticated)
    return (
      <Login
        onLogin={() => {
          setAuthenticated(true);
          setError("");
        }}
      />
    );
  if (!bootstrap)
    return (
      <div className="loading-page">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button className="button" onClick={() => void refresh()}>
              重新连接
            </button>
          </>
        ) : (
          <>
            <Mark />
            <p>正在连接知识空间…</p>
          </>
        )}
      </div>
    );
  const can = (permission: string) =>
    bootstrap.user.permissions.includes(permission);
  const nav = [
    { id: "chat" as Page, icon: MessageSquare, permission: "ai:chat" },
    { id: "documents" as Page, icon: BookOpen, permission: "document:list" },
    {
      id: "retrieval" as Page,
      icon: SlidersHorizontal,
      permission: "search",
    },
    {
      id: "evaluation" as Page,
      icon: FlaskConical,
      permission: "evaluation:run",
    },
    { id: "members" as Page, icon: Users, permission: "system:user" },
  ];
  const navigate = (next: Page) => {
    setPage(next);
    setMobileOpen(false);
    setError("");
  };
  const newChat = () => {
    setConversationId(null);
    setChatVersion((v) => v + 1);
    navigate("chat");
  };
  return (
    <div className="app-shell">
      <div
        className={"sidebar-scrim " + (mobileOpen ? "visible" : "")}
        onClick={() => setMobileOpen(false)}
      />
      <aside className={"sidebar " + (mobileOpen ? "open" : "")}>
        <button className="wordmark" onClick={newChat} aria-label="知序首页">
          <Mark />
          <span>
            知序<span className="brand-english">ZHIXU</span>
          </span>
        </button>
        <div className="workspace-card">
          <span className="workspace-avatar">企</span>
          <div>
            <strong>企业知识空间</strong>
            <small>TEAM WORKSPACE</small>
          </div>
          <Badge tone="neutral">本地</Badge>
        </div>
        <button className="new-chat" onClick={newChat}>
          <Plus size={17} />
          开启新对话
          <ArrowRight size={14} />
        </button>
        <nav aria-label="主导航">
          {nav
            .filter((n) => can(n.permission))
            .map((n) => (
              <button
                key={n.id}
                className={"nav-item " + (page === n.id ? "active" : "")}
                onClick={() => navigate(n.id)}
              >
                <n.icon size={19} strokeWidth={1.7} />
                <span>{pageTitles[n.id]}</span>
                {n.id === "documents" && (
                  <small>{bootstrap.stats.documents}</small>
                )}
                {n.id === "chat" && <span className="nav-active-dot" />}
              </button>
            ))}
        </nav>
        <div className="sidebar-history">
          <div className="sidebar-label">
            最近对话<span>{conversations.length}</span>
          </div>
          {conversations.length ? (
            conversations.slice(0, 7).map((c) => (
              <div
                className={
                  "history-item " +
                  (conversationId === c.id && page === "chat" ? "selected" : "")
                }
                key={c.id}
              >
                <button
                  title={c.title}
                  onClick={() => {
                    setConversationId(c.id);
                    navigate("chat");
                  }}
                >
                  <MessageSquare size={13} />
                  <span>{c.title}</span>
                </button>
                <button
                  className="history-delete"
                  aria-label={"删除对话：" + c.title}
                  onClick={async () => {
                    try {
                      await api("/conversations/" + c.id, { method: "DELETE" });
                      if (c.id === conversationId) newChat();
                      await refreshConversations();
                    } catch (e) {
                      notify((e as Error).message);
                    }
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            ))
          ) : (
            <p className="history-empty">好的问题，是知识的开始。</p>
          )}
        </div>
        <div className="sidebar-bottom">
          <div className="knowledge-note">
            <div className="note-line">
              <ShieldCheck size={16} />
              <strong>让知识安心流动</strong>
            </div>
            <p>
              仅在你的访问权限内
              <br />
              检索与引用团队知识。
            </p>
          </div>
          {can("system:settings") && (
            <button
              className={"nav-item " + (page === "settings" ? "active" : "")}
              onClick={() => navigate("settings")}
            >
              <Settings2 size={18} />
              <span>工作空间设置</span>
            </button>
          )}
          <div className="profile">
            <div className="avatar">{bootstrap.user.name.slice(0, 1)}</div>
            <div>
              <strong>{bootstrap.user.name}</strong>
              <small>{roleNames[bootstrap.user.roles[0]] || "成员"}</small>
            </div>
            <button
              aria-label="退出登录"
              title="退出登录"
              className="icon-button"
              onClick={async () => {
                try {
                  await logout();
                } finally {
                  setAuthenticated(false);
                  setBootstrap(null);
                }
              }}
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>
      <div className="workspace-main">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon-button mobile-menu"
              aria-label="展开菜单"
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={20} />
            </button>
            <span>工作空间</span>
            <ChevronRight size={13} />
            <strong>{pageTitles[page]}</strong>
          </div>
          <div className="topbar-right">
            <span className="status-dot" />
            <span>知识服务已连接</span>
            <span className="topbar-divider" />
            <button
              className="icon-button"
              aria-label="使用帮助"
              onClick={() =>
                notify(
                  "上传文档 → 建立语义索引 → 开始知识对话。权限、模型和评估均可在左侧管理。",
                )
              }
            >
              <CircleHelp size={18} />
            </button>
          </div>
        </header>
        {error && (
          <div role="alert" className="global-error">
            {error}
            <button onClick={() => setError("")} aria-label="关闭错误">
              <X size={16} />
            </button>
          </div>
        )}
        <main className={"page page-" + page}>
          {page === "chat" && (
            <Chat
              key={chatVersion}
              bootstrap={bootstrap}
              conversationId={conversationId}
              setConversationId={setConversationId}
              onUpdate={() => {
                void refreshConversations();
                void refresh();
              }}
              notify={notify}
            />
          )}{" "}
          {page === "documents" && (
            <Documents
              bootstrap={bootstrap}
              refresh={refresh}
              notify={notify}
            />
          )}{" "}
          {page === "retrieval" && (
            <Retrieval bootstrap={bootstrap} notify={notify} />
          )}{" "}
          {page === "evaluation" && (
            <Evaluations bootstrap={bootstrap} notify={notify} />
          )}{" "}
          {page === "members" && (
            <Members bootstrap={bootstrap} notify={notify} />
          )}{" "}
          {page === "settings" && (
            <WorkspaceSettings
              bootstrap={bootstrap}
              refresh={refresh}
              notify={notify}
            />
          )}
        </main>
      </div>
      {toast && (
        <div role="status" className="toast">
          <CheckCheck size={17} />
          {toast}
          <button
            className="icon-button"
            aria-label="关闭提示"
            onClick={() => setToast("")}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
