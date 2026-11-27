import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Clipboard,
  Database,
  FlaskConical,
  LoaderCircle,
  Play,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { api, post } from "./api";
import type { Bootstrap, Dataset, Evaluation, Source, Step } from "./api";
import {
  Badge,
  Empty,
  Modal,
  Markdown,
  PageHeading,
  Toggle,
  dateTime,
  percent,
  strategies,
} from "./ui";
export function Retrieval({
  bootstrap,
  notify,
}: {
  bootstrap: Bootstrap;
  notify: (s: string) => void;
}) {
  const [channels, setChannels] = useState(bootstrap.settings.channels),
    [deepSearch, setDeepSearch] = useState(bootstrap.settings.deepSearch),
    [webSearch, setWebSearch] = useState(false),
    [query, setQuery] = useState("出差回来后，需要在多久内提交报销？"),
    [kbId, setKbId] = useState(""),
    [topK, setTopK] = useState(bootstrap.settings.topK),
    [rerank, setRerank] = useState(bootstrap.settings.rerank),
    [expansion, setExpansion] = useState(bootstrap.settings.queryExpansion),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState<{
      sources: Source[];
      trace: Step[];
      warnings: string[];
      queries: string[];
    } | null>(null),
    [error, setError] = useState("");
  const manualWeb = bootstrap.capabilities.web && bootstrap.settings.webMode === "manual";
  async function run(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      setResult(
        await post("/search", {
          question: query,
          channels,
          deepSearch,
          webSearch: manualWeb && webSearch,
          kbId: kbId || undefined,
          topK,
          rerank,
          queryExpansion: expansion,
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="content-page">
      <PageHeading
        eyebrow="RETRIEVAL LAB"
        title="让好问题，找到好答案。"
        description="调整召回通道和检索选项，在真实文档中验证结果。"
      >
        <Badge tone="neutral">
          <FlaskConical size={12} />
          实验不会修改知识文档
        </Badge>
      </PageHeading>
      <div className="lab-layout">
        <section className="panel lab-config">
          <div className="panel-title">
            <SlidersHorizontal size={17} />
            <h2>检索配置</h2>
          </div>
          <form onSubmit={run} className="form-stack">
            <Toggle
              checked={channels.vector}
              onChange={(vector) => setChannels({ ...channels, vector })}
              label="语义召回"
              disabled={channels.vector && !channels.keyword}
            />
            <Toggle
              checked={channels.keyword}
              onChange={(keyword) => setChannels({ ...channels, keyword })}
              label="关键词召回"
              disabled={channels.keyword && !channels.vector}
            />
            <Toggle checked={deepSearch} onChange={setDeepSearch} label="深度检索" />
            {manualWeb && <Toggle checked={webSearch} onChange={setWebSearch} label="允许联网补充" />}
            <label>
              知识空间
              <select value={kbId} onChange={(e) => setKbId(e.target.value)}>
                <option value="">全部知识空间</option>
                {bootstrap.knowledgeBases.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="range-label">
              召回片段数<span>{topK}</span>
              <input
                type="range"
                min={1}
                max={12}
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value))}
              />
            </label>
            <Toggle
              checked={expansion}
              onChange={setExpansion}
              label="查询改写"
              description="保留原意，扩展检索表达"
            />
            <Toggle
              checked={rerank}
              onChange={setRerank}
              label="相关性重排"
              description={
                bootstrap.capabilities.rerank
                  ? "使用重排模型筛选候选片段"
                  : "配置重排服务后自动生效"
              }
            />
            <button
              className="button primary full"
              disabled={busy || !query.trim()}
            >
              {busy ? (
                <LoaderCircle className="spin" size={16} />
              ) : (
                <Play size={15} />
              )}
              运行检索实验
            </button>
          </form>
        </section>
        <section className="lab-results">
          <form className="lab-query panel" onSubmit={run}>
            <label htmlFor="lab-question">
              <Search size={17} />
              输入一个真实问题
            </label>
            <textarea
              id="lab-question"
              value={query}
              maxLength={2000}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="你想从知识库中找到什么？"
            />
            <div>
              <span>结果仅来自有权访问的知识资料</span>
              <button
                aria-label="开始检索"
                className="icon-button"
                disabled={busy}
                type="submit"
              >
                <ArrowRight size={18} />
              </button>
            </div>
          </form>
          {error && (
            <div role="alert" className="inline-error">
              {error}
            </div>
          )}
          {busy ? (
            <div className="panel">
              <Empty
                icon={Search}
                title="正在寻找相关知识…"
                description="校验权限、召回片段并整理相关性。"
              />
            </div>
          ) : result ? (
            <>
              <div className="results-heading">
                <h2>
                  召回结果 <span>{result.sources.length}</span>
                </h2>
                <span>
                  {result.trace.at(-1)?.ms || 0} ms
                </span>
              </div>
              {result.warnings.length > 0 && (
                <div className="context-notice">
                  {result.warnings.join("；")}
                </div>
              )}
              {result.queries.length > 1 && (
                <div className="query-chips">
                  {result.queries.map((q, i) => (
                    <span key={i}>{q}</span>
                  ))}
                </div>
              )}
              {result.sources.map((s, i) => (
                <article className="panel result-card" key={s.id}>
                  <div className="result-head">
                    <span className="result-rank">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <div>
                      <h3>{s.title}</h3>
                      <span>
                        {s.source === "web"
                          ? "网络补充"
                          : "文档片段 " + (s.position + 1)}
                      </span>
                    </div>
                    <Badge tone="neutral">
                      {s.channels.join(" + ") || "相关性重排"}
                    </Badge>
                  </div>
                  <p>{s.content}</p>
                  <footer>
                    <span>
                      排序分值 {s.score.toFixed(4)}
                      <small> · 分值不是置信度</small>
                    </span>
                    <button
                      onClick={() =>
                        void navigator.clipboard
                          .writeText(s.content)
                          .then(() => notify("片段已复制"))
                          .catch(() => notify("请手动复制片段"))
                      }
                    >
                      <Clipboard size={13} />
                      复制片段
                    </button>
                  </footer>
                </article>
              ))}
              {!result.sources.length && (
                <div className="panel">
                  <Empty
                    icon={Search}
                    title="没有找到相关片段"
                    description="试试其他关键词，或确认所选空间中已包含相关文档。"
                  />
                </div>
              )}
            </>
          ) : (
            <div className="panel lab-empty">
              <div className="lab-illustration">
                <Search size={37} />
                <span />
                <span />
              </div>
              <h3>看见答案背后的检索过程</h3>
              <p>
                配置检索选项并运行实验，查看召回片段、
                <br />
                排序来源与检索耗时。
              </p>
              <div className="lab-flow">
                <span>问题</span>
                <ChevronRight size={14} />
                <span>召回</span>
                <ChevronRight size={14} />
                <span>重排</span>
                <ChevronRight size={14} />
                <span>证据</span>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
export function Evaluations({
  bootstrap,
  notify,
}: {
  bootstrap: Bootstrap;
  notify: (s: string) => void;
}) {
  const [datasets, setDatasets] = useState<Dataset[]>([]),
    [runs, setRuns] = useState<Evaluation[]>([]),
    [selected, setSelected] = useState<Evaluation | null>(null),
    [datasetId, setDatasetId] = useState(""),
    [mode, setMode] = useState("local"),
    [strategy, setStrategy] = useState("hybrid"),
    [modal, setModal] = useState<"run" | "dataset" | null>(null),
    [saving, setSaving] = useState(false),
    [error, setError] = useState(""),
    [expanded, setExpanded] = useState<number | null>(null);
  const load = useCallback(async () => {
    try {
      const [ds, rs] = await Promise.all([
        api<Dataset[]>("/datasets"),
        api<Evaluation[]>("/evaluations"),
      ]);
      setDatasets(ds);
      setRuns(rs);
      setDatasetId((value) => value || ds[0]?.id || "");
      setSelected((old) =>
        old ? rs.find((r) => r.id === old.id) || null : rs[0] || null,
      );
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const running = runs.some((r) => r.status === "running");
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), 2200);
    return () => clearInterval(timer);
  }, [running, load]);
  async function start(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const result = await post<{ id: string }>("/evaluations", {
        datasetId,
        mode,
        strategy,
      });
      setModal(null);
      await load();
      setSelected(
        (await api<Evaluation[]>("/evaluations")).find(
          (r) => r.id === result.id,
        ) || null,
      );
      notify("评估已开始，结果会自动更新");
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  const metricNames = {
    groundedness: "事实依据",
    helpfulness: "回答帮助性",
    relevance: "检索相关性",
  };
  return (
    <div className="content-page">
      <PageHeading
        eyebrow="QUALITY & EVALUATION"
        title="好的答案，经得起检验。"
        description="用固定的问答数据集，持续衡量知识库的回答与检索质量。"
      >
        <button className="button" onClick={() => setModal("dataset")}>
          <Database size={16} />
          导入数据集
        </button>
        <button
          className="button primary"
          disabled={running}
          onClick={() => setModal("run")}
        >
          {running ? (
            <LoaderCircle size={16} className="spin" />
          ) : (
            <Play size={15} />
          )}
          运行评估
        </button>
      </PageHeading>
      {error && (
        <div role="alert" className="inline-error">
          {error}
        </div>
      )}
      <div className="evaluation-metrics">
        {Object.entries(metricNames).map(([key, label], i) => (
          <div className="metric-card" key={key}>
            <div>
              <span>{label}</span>
              {
                [
                  <ShieldCheck size={19} />,
                  <Sparkles size={19} />,
                  <Search size={19} />,
                ][i]
              }
            </div>
            <strong>{percent(selected?.summary[key])}</strong>
            <p>
              {selected
                ? (selected.mode === "llm" ? "LLM 独立评估" : "本地诊断指标") +
                  " · " +
                  selected.results.length +
                  " 个样例"
                : "完成首次评估后展示"}
            </p>
            <div className="metric-track">
              <span
                style={{ width: (selected?.summary[key] || 0) * 100 + "%" }}
              />
            </div>
          </div>
        ))}
      </div>
      <div className="eval-layout">
        <section className="panel eval-history">
          <div className="panel-title">
            <h2>评估记录</h2>
            <span>{runs.length}</span>
          </div>
          {runs.length ? (
            runs.map((r) => (
              <button
                className={
                  "eval-run " + (selected?.id === r.id ? "active" : "")
                }
                key={r.id}
                onClick={() => {
                  setSelected(r);
                  setExpanded(null);
                }}
              >
                <div>
                  <strong>
                    {datasets.find((d) => d.id === r.dataset_id)?.name ||
                      "问答评估"}
                  </strong>
                  <Badge
                    tone={
                      r.status === "completed"
                        ? "green"
                        : r.status === "failed"
                          ? "red"
                          : "amber"
                    }
                  >
                    {r.status === "completed"
                      ? "已完成"
                      : r.status === "failed"
                        ? "失败"
                        : "运行中"}
                  </Badge>
                </div>
                <p>
                  {strategies.find((s) => s.id === r.strategy)?.name} ·{" "}
                  {r.mode === "llm" ? "LLM Judge" : "本地诊断"}
                </p>
                <small>{dateTime(r.created_at)}</small>
              </button>
            ))
          ) : (
            <div className="small-empty">
              <FlaskConical size={25} />
              <p>还没有评估记录</p>
            </div>
          )}
          <div className="dataset-overview">
            <span className="section-eyebrow">YOUR DATASETS</span>
            {datasets.map((d) => (
              <div key={d.id}>
                <Database size={14} />
                <span>{d.name}</span>
                <small>{d.examples.length} 条</small>
              </div>
            ))}
          </div>
        </section>
        <section className="panel eval-detail">
          <div className="panel-title">
            <div>
              <h2>{selected ? "样例结果" : "建立质量基线"}</h2>
              {selected && (
                <p>
                  {selected.mode === "local"
                    ? "以下为词项覆盖诊断，不代表模型事实正确率。"
                    : "三个评估器分别判断事实依据、帮助性和检索相关性。"}
                </p>
              )}
            </div>
            {selected && (
              <Badge tone="neutral">{selected.results.length} 个样例</Badge>
            )}
          </div>
          {selected?.langsmithUrl && (
            <a href={selected.langsmithUrl} target="_blank" rel="noreferrer">查看 LangSmith 实验</a>
          )}
          {selected?.error && (
            <div role="alert" className="inline-error">
              {selected.error}
            </div>
          )}
          {selected?.results.length ? (
            <div className="evaluation-rows">
              {selected.results.map((r, i) => (
                <div className="eval-result" key={i}>
                  <button
                    className="eval-question"
                    onClick={() => setExpanded(expanded === i ? null : i)}
                  >
                    <span className="question-index">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <strong>{r.question}</strong>
                    <div className="mini-scores">
                      {Object.entries(metricNames).map(([key, label]) => (
                        <span
                          title={
                            label +
                            "：" +
                            r.scores[key as keyof typeof r.scores].reason
                          }
                          key={key}
                        >
                          {percent(
                            r.scores[key as keyof typeof r.scores].score,
                          )}
                        </span>
                      ))}
                    </div>
                    <ChevronDown
                      size={16}
                      className={expanded === i ? "flipped" : ""}
                    />
                  </button>
                  {expanded === i && (
                    <div className="eval-answer">
                      <div className="reference-answer">
                        <span>参考答案</span>
                        <p>{r.reference}</p>
                      </div>
                      <span className="section-eyebrow">
                        实际回答 · {(r.latencyMs / 1000).toFixed(1)} s
                      </span>
                      <Markdown text={r.answer} />
                      <div className="judge-reasons">
                        {Object.entries(metricNames).map(([key, label]) => (
                          <p key={key}>
                            <strong>{label}</strong>
                            {r.scores[key as keyof typeof r.scores].reason}
                          </p>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <Empty
              icon={FlaskConical}
              title={running ? "评估正在运行" : "每一次改进，都可衡量"}
              description={
                running
                  ? "完成一个样例后，结果就会出现在这里。"
                  : "使用内置回归集开始，或导入你自己的标准问答。"
              }
            >
              <button
                className="button"
                disabled={running}
                onClick={() => setModal("run")}
              >
                开始第一次评估
                <ArrowRight size={15} />
              </button>
            </Empty>
          )}
        </section>
      </div>
      {modal === "run" && (
        <Modal
          title="运行一次质量评估"
          subtitle="使用同一组问题，建立可比较的质量基线。"
          onClose={() => !saving && setModal(null)}
        >
          <form className="form-stack" onSubmit={start}>
            <label>
              评估数据集
              <select
                value={datasetId}
                onChange={(e) => setDatasetId(e.target.value)}
              >
                {datasets.map((d) => (
                  <option value={d.id} key={d.id}>
                    {d.name}（{d.examples.length} 条）
                  </option>
                ))}
              </select>
            </label>
            <label>
              检索策略
              <select
                value={strategy}
                onChange={(e) => setStrategy(e.target.value)}
              >
                {strategies.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              评估方式
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                <option value="local">本地诊断 · 词项覆盖指标</option>
                <option value="llm" disabled={!bootstrap.capabilities.model}>
                  LLM Judge · 三个独立评估器
                </option>
              </select>
            </label>
            <div className="form-note">
              {mode === "llm"
                ? "每个样例将生成一次回答，并分别调用三个模型评估器，会产生模型服务用量。"
                : "本地诊断使用词项覆盖率衡量召回表现；已配置模型时，实际回答仍由模型生成。"}
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="button"
                onClick={() => setModal(null)}
              >
                取消
              </button>
              <button
                className="button primary"
                disabled={saving || !datasetId}
              >
                <Play size={15} />
                开始评估
              </button>
            </div>
          </form>
        </Modal>
      )}
      {modal === "dataset" && (
        <Modal
          title="导入评估数据集"
          subtitle="粘贴 JSON 问答数组，每组数据包含 question 和 answer。"
          onClose={() => !saving && setModal(null)}
        >
          <form
            className="form-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              setSaving(true);
              const data = new FormData(e.currentTarget);
              try {
                let examples;
                try {
                  examples = JSON.parse(String(data.get("examples")));
                } catch {
                  throw new Error("JSON 格式不正确，请检查逗号与引号");
                }
                await post("/datasets", {
                  name: data.get("name"),
                  description: data.get("description"),
                  examples,
                });
                await load();
                setModal(null);
                notify("数据集已导入");
              } catch (e) {
                notify((e as Error).message);
              } finally {
                setSaving(false);
              }
            }}
          >
            <label>
              数据集名称
              <input
                name="name"
                required
                maxLength={100}
                placeholder="例如：客服政策回归集"
              />
            </label>
            <label>
              简介
              <input
                name="description"
                maxLength={300}
                placeholder="描述这组样例的覆盖范围"
              />
            </label>
            <label>
              问答数据
              <textarea
                name="examples"
                className="code-input"
                rows={9}
                required
                defaultValue={
                  '[\n  {\n    "question": "无理由退货要在几天内申请？",\n    "answer": "自签收之日起 7 天内。"\n  }\n]'
                }
              />
            </label>
            <div className="modal-footer">
              <button className="button primary" disabled={saving}>
                导入数据集
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
