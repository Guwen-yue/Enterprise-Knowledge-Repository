import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  Clipboard,
  FileText,
  Globe2,
  Layers3,
  LoaderCircle,
  MessageSquare,
  Network,
  PanelRightClose,
  ShieldCheck,
  Square,
  X,
} from "lucide-react";
import { api, post, streamChat } from "./api";
import type { Bootstrap, Message, Source, Step } from "./api";
import { Mark, Badge, Markdown } from "./ui";
export default function Chat({
  bootstrap,
  conversationId,
  setConversationId,
  onUpdate,
  notify,
}: {
  bootstrap: Bootstrap;
  conversationId: string | null;
  setConversationId: (id: string) => void;
  onUpdate: () => void;
  notify: (s: string) => void;
}) {
  const [question, setQuestion] = useState(""),
    [messages, setMessages] = useState<Message[]>([]),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [kbId, setKbId] = useState(""),
    [webSearch, setWebSearch] = useState(false),
    [deepSearch, setDeepSearch] = useState(bootstrap.settings.deepSearch),
    [sources, setSources] = useState<Source[]>([]),
    [steps, setSteps] = useState<Step[]>([]),
    [selectedSource, setSelectedSource] = useState(0),
    [showEvidence, setShowEvidence] = useState(false),
    [warnings, setWarnings] = useState<string[]>([]),
    [failure, setFailure] = useState("");
  const abort = useRef<AbortController | null>(null),
    bottom = useRef<HTMLDivElement>(null),
    createdId = useRef<string | null>(null),
    messagesRef = useRef<Message[]>([]),
    scrollArea = useRef<HTMLDivElement>(null);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  useEffect(() => {
    if (!conversationId) {
      setMessages([]);
      setSources([]);
      setSteps([]);
      setShowEvidence(false);
      setFailure("");
      return;
    }
    if (conversationId === createdId.current) return;
    abort.current?.abort();
    let live = true;
    setLoading(true);
    setFailure("");
    void api<{ messages: Message[] }>("/conversations/" + conversationId)
      .then((result) => {
        if (live) {
          setMessages(result.messages);
          const latest = [...result.messages]
            .reverse()
            .find((m) => m.role === "assistant");
          setSources(latest?.sources || []);
          setSteps(latest?.trace || []);
        }
      })
      .catch((e) => live && setFailure(e.message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [conversationId]);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (busy) {
      const area = scrollArea.current;
      if (area && area.scrollHeight - area.scrollTop - area.clientHeight < 220)
        bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages, busy]);
  const webAvailable = bootstrap.capabilities.web && bootstrap.settings.webMode !== "off";
  async function send(value = question) {
    if (!value.trim() || busy) return;
    const requestWebSearch = webAvailable && webSearch;
    setWebSearch(false);
    setBusy(true);
    setFailure("");
    setWarnings([]);
    setSources([]);
    setSteps([]);
    setQuestion("");
    setSelectedSource(0);
    const previous = messagesRef.current;
    const user: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: value.trim(),
      sources: [],
      trace: [],
    };
    const answer: Message = {
      id: crypto.randomUUID(),
      role: "assistant",
      content: "",
      sources: [],
      trace: [],
    };
    setMessages([...previous, user, answer]);
    const controller = new AbortController();
    abort.current = controller;
    try {
      let target = conversationId;
      if (!target) {
        target = (await post<{ id: string }>("/conversations")).id;
        createdId.current = target;
        setConversationId(target);
      }
      await streamChat(
        target,
        { question: value.trim(), kbId: kbId || undefined, webSearch: requestWebSearch, deepSearch },
        (event, data) => {
          if (event === "token")
            setMessages((all) =>
              all.map((m) =>
                m.id === answer.id
                  ? { ...m, content: m.content + String(data.text) }
                  : m,
              ),
            );
          if (event === "step") {
            setSteps((all) => [...all, data as unknown as Step]);
            setMessages((all) =>
              all.map((m) =>
                m.id === answer.id
                  ? { ...m, trace: [...m.trace, data as unknown as Step] }
                  : m,
              ),
            );
          }
          if (event === "sources") {
            const next = data.sources as Source[];
            setSources(next);
            setWarnings(data.warnings as string[]);
            setMessages((all) =>
              all.map((m) =>
                m.id === answer.id ? { ...m, sources: next } : m,
              ),
            );
          }
        },
        controller.signal,
      );
      onUpdate();
    } catch (error) {
      if ((error as Error).name === "AbortError")
        setFailure("已停止生成，本轮未保存。可以修改问题后重新发送。");
      else setFailure((error as Error).message);
      setMessages(previous);
      setQuestion(value);
    } finally {
      setBusy(false);
      abort.current = null;
    }
  }
  const openSource = (message: Message, index: number) => {
    if (!message.sources[index]) return;
    setSources(message.sources);
    setSteps(message.trace);
    setSelectedSource(index);
    setShowEvidence(true);
  };
  return (
    <div className={"chat-layout " + (showEvidence ? "with-evidence" : "")}>
      <section className="chat-main">
        <div className="chat-toolbar">
          <div className="chat-title">
            <MessageSquare size={18} />
            <h1>知识对话</h1>
            <Badge tone="neutral">有据可循</Badge>
          </div>
          <div className="chat-actions">
            <span className="model-label">
              <span className="status-dot" />
              {bootstrap.capabilities.model
                ? bootstrap.capabilities.modelName
                : "本地摘录模式"}
            </span>
            <button
              className={"icon-button " + (showEvidence ? "pressed" : "")}
              title="引用与检索过程"
              aria-label="查看引用与检索过程"
              onClick={() => setShowEvidence(!showEvidence)}
            >
              <PanelRightClose size={19} />
            </button>
          </div>
        </div>
        <div className="chat-scroll" ref={scrollArea}>
          {loading ? (
            <div className="inline-loading">
              <LoaderCircle size={20} className="spin" />
              正在载入对话…
            </div>
          ) : messages.length === 0 ? (
            <div className="chat-welcome">
              <div className="welcome-emblem">
                <Mark />
                <span className="emblem-orbit" />
                <span className="emblem-dot" />
              </div>
              <div className="eyebrow">YOUR TEAM’S KNOWLEDGE, CONNECTED</div>
              <h2>把问题交给知识。</h2>
              <p>从团队文档中寻找答案，让每一次决策都有依据。</p>
              <div className="prompt-grid">
                {[
                  {
                    icon: BookOpen,
                    tag: "了解团队",
                    title: "新员工入职，需要准备什么？",
                    desc: "快速找到制度与办事流程",
                  },
                  {
                    icon: Network,
                    tag: "梳理流程",
                    title: "出差回来后，应该怎样报销？",
                    desc: "从分散信息中整理行动步骤",
                  },
                  {
                    icon: ShieldCheck,
                    tag: "核对政策",
                    title: "质量问题换货，运费由谁承担？",
                    desc: "找到答案，也找到原始依据",
                  },
                ].map((item) => (
                  <button
                    key={item.tag}
                    className="prompt-card"
                    onClick={() => void send(item.title)}
                  >
                    <div className="prompt-top">
                      <item.icon size={18} />
                      <span>{item.tag}</span>
                      <ArrowUp size={15} />
                    </div>
                    <strong>{item.title}</strong>
                    <p>{item.desc}</p>
                  </button>
                ))}
              </div>
              <div className="welcome-stats">
                <span>
                  <FileText size={15} />
                  <b>{bootstrap.stats.documents}</b> 篇知识文档
                </span>
                <i />
                <span>
                  <Layers3 size={15} />
                  <b>{bootstrap.knowledgeBases.length}</b> 个知识空间
                </span>
                <i />
                <span>
                  <ShieldCheck size={15} />
                  权限范围内检索
                </span>
              </div>
            </div>
          ) : (
            <div className="message-list">
              {messages.map((m, index) => (
                <article className={"message " + m.role} key={m.id}>
                  {m.role === "assistant" ? (
                    <Mark small />
                  ) : (
                    <div className="message-user-avatar">
                      {bootstrap.user.name.slice(0, 1)}
                    </div>
                  )}
                  <div className="message-body">
                    <div className="message-meta">
                      <strong>
                        {m.role === "assistant" ? "知序" : bootstrap.user.name}
                      </strong>
                      <span>{m.role === "assistant" ? "知识助手" : "你"}</span>
                    </div>
                    {m.role === "assistant" && !m.content ? (
                      <div className="thinking">
                        <span />
                        <span />
                        <span />
                        {steps[steps.length - 1]?.name || "正在整理问题"}
                      </div>
                    ) : (
                      <Markdown
                        text={m.content}
                        onSource={(i) => openSource(m, i)}
                      />
                    )}{" "}
                    {m.role === "assistant" && m.sources.length > 0 && (
                      <div className="message-sources">
                        {m.sources.slice(0, 3).map((s, i) => (
                          <button key={s.id} onClick={() => openSource(m, i)}>
                            <FileText size={12} />
                            {s.title}
                            <span>{i + 1}</span>
                          </button>
                        ))}
                        {m.sources.length > 3 && (
                          <button onClick={() => openSource(m, 0)}>
                            +{m.sources.length - 3} 个来源
                          </button>
                        )}
                      </div>
                    )}
                    {m.role === "assistant" &&
                      m.content &&
                      (!busy || index < messages.length - 1) && (
                        <div className="message-tools">
                          <button
                            aria-label="复制回答"
                            onClick={() =>
                              void navigator.clipboard
                                .writeText(m.content)
                                .then(() => notify("回答已复制"))
                                .catch(() => notify("请手动复制回答"))
                            }
                          >
                            <Clipboard size={14} />
                          </button>
                          <button
                            onClick={() => {
                              setSources(m.sources);
                              setSteps(m.trace);
                              setShowEvidence(true);
                            }}
                          >
                            <Network size={13} />
                            检索过程
                          </button>
                        </div>
                      )}
                  </div>
                </article>
              ))}
              <div ref={bottom} />
            </div>
          )}
        </div>
        <div className="composer-area">
          {failure && (
            <div role="alert" className="inline-error">
              {failure}
            </div>
          )}
          {warnings.length > 0 && (
            <div className="context-notice">{warnings.join("；")}</div>
          )}
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <textarea
              aria-label="向知识库提问"
              placeholder="向你的团队知识库提问…"
              value={question}
              maxLength={2000}
              rows={2}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <div className="composer-bottom">
              <div className="composer-options">
                <label className="select-pill">
                  <Layers3 size={14} />
                  <select
                    aria-label="选择知识空间"
                    value={kbId}
                    onChange={(e) => setKbId(e.target.value)}
                    disabled={busy}
                  >
                    <option value="">全部知识空间</option>
                    {bootstrap.knowledgeBases.map((kb) => (
                      <option value={kb.id} key={kb.id}>
                        {kb.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={12} />
                </label>
                <button
                  type="button"
                  className="select-pill composer-toggle"
                  aria-label="本次提问允许联网"
                  aria-pressed={webAvailable && webSearch}
                  title={webAvailable ? "本次提问允许联网" : "当前工作空间未启用联网"}
                  disabled={busy || !webAvailable}
                  onClick={() => setWebSearch(!webSearch)}
                >
                  <Globe2 />
                </button>
                <button
                  type="button"
                  className="select-pill composer-toggle"
                  aria-pressed={deepSearch}
                  disabled={busy}
                  onClick={() => setDeepSearch(!deepSearch)}
                >
                  <Network />
                  深度检索
                </button>
              </div>
              {busy ? (
                <button
                  type="button"
                  className="send-button"
                  aria-label="停止生成"
                  onClick={() => abort.current?.abort()}
                >
                  <Square size={15} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="submit"
                  className="send-button"
                  aria-label="发送问题"
                  disabled={!question.trim() || loading}
                >
                  <ArrowUp size={19} />
                </button>
              )}
            </div>
          </form>
          <p className="composer-footnote">
            <ShieldCheck size={12} />
            回答基于你有权访问的资料，请结合引用核对重要信息。
            <span>Enter 发送 · Shift + Enter 换行</span>
          </p>
        </div>
      </section>
      {showEvidence && (
        <aside className="evidence-panel">
          <div className="evidence-header">
            <h3>依据与过程</h3>
            <button
              className="icon-button"
              aria-label="收起依据面板"
              onClick={() => setShowEvidence(false)}
            >
              <X size={17} />
            </button>
          </div>
          <div className="evidence-content">
            <div className="section-eyebrow">RETRIEVAL TRACE</div>
            <h4>答案是如何找到的</h4>
            {steps.length ? (
              <ol className="trace-list">
                {steps.map((s, i) => (
                  <li key={i}>
                    <span className="trace-node">
                      <Check size={10} />
                    </span>
                    <div>
                      <strong>{s.name}</strong>
                      <p>{s.detail}</p>
                      <small>{s.ms} ms</small>
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="muted">提问后，检索过程将在这里展示。</p>
            )}
            <div className="evidence-divider" />
            <div className="section-eyebrow">
              SOURCE DOCUMENTS · {sources.length.toString().padStart(2, "0")}
            </div>
            <h4>回到知识的出处</h4>
            {sources.map((s, i) => (
              <div
                className={
                  "source-block " + (selectedSource === i ? "selected" : "")
                }
                key={s.id}
              >
                <button
                  className="source-block-title"
                  onClick={() => setSelectedSource(i)}
                >
                  <span className="source-number">{i + 1}</span>
                  <strong>{s.title}</strong>
                </button>
                <p>
                  {selectedSource === i
                    ? s.content
                    : s.content.slice(0, 90) + "…"}
                </p>
                <footer>
                  {s.source === "web"
                    ? "公开网络来源"
                    : "文档片段 " + (s.position + 1)}
                  {s.url && (
                    <a href={s.url} target="_blank" rel="noopener noreferrer">
                      打开来源 ↗
                    </a>
                  )}
                </footer>
              </div>
            ))}
            {!sources.length && (
              <div className="small-empty">
                <FileText size={24} />
                <p>暂无引用资料</p>
              </div>
            )}
          </div>
          <div className="evidence-foot">
            <ShieldCheck size={14} />
            权限已校验 · 仅展示已授权资料
          </div>
        </aside>
      )}
    </div>
  );
}
