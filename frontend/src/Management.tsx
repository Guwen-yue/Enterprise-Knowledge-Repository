import { useCallback, useEffect, useState } from "react";
import {
  Check,
  ChevronRight,
  Database,
  FileText,
  Globe2,
  Layers3,
  LoaderCircle,
  Network,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
} from "lucide-react";
import { api, post, toUser } from "./api";
import type { AuthUser, Bootstrap, Settings, User } from "./api";
import {
  Badge,
  Modal,
  PageHeading,
  Toggle,
  dateTime,
  permissionLabels,
  roleNames,
} from "./ui";
const webModes = {
  off: { label: "关闭", description: "只使用知识库内文档" },
  manual: { label: "手动", description: "每次提问由用户决定是否联网" },
  auto: { label: "自动", description: "知识库证据不足时自动联网" },
} as const;

export function Members({
  bootstrap,
  notify,
}: {
  bootstrap: Bootstrap;
  notify: (s: string) => void;
}) {
  const [members, setMembers] = useState<User[]>([]),
    [error, setError] = useState(""),
    [modal, setModal] = useState<"new" | User | null>(null),
    [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    try {
      setMembers((await api<AuthUser[]>("/user")).map(toUser));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="content-page">
      <PageHeading
        eyebrow="PEOPLE & PERMISSIONS"
        title="知识共享，边界清晰。"
        description="通过角色分配能力，通过文档访问范围守护知识边界。"
      >
        <button className="button primary" onClick={() => setModal("new")}>
          <Plus size={16} />
          添加成员
        </button>
      </PageHeading>
      <div className="role-cards">
        {bootstrap.roles.map((r, i) => (
          <div className="panel role-card" key={r.id}>
            <div className={"role-symbol role-" + r.id}>
              {i === 0 ? (
                <ShieldCheck size={21} />
              ) : i === 1 ? (
                <FileText size={21} />
              ) : (
                <Users size={21} />
              )}
            </div>
            <h2>
              {r.name}
              <span>
                {
                  members.filter((m) => m.roles.includes(r.id) && m.active)
                    .length
                }{" "}
                人
              </span>
            </h2>
            <p>{r.description}</p>
            <div className="permission-dots">
              {bootstrap.permissions.map((p) => (
                <span
                  key={p}
                  title={permissionLabels[p] || p}
                  className={r.permissions.includes(p) ? "on" : ""}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <section className="panel">
        <div className="panel-toolbar">
          <h2>
            工作空间成员 <span className="muted">{members.length}</span>
          </h2>
          <Badge tone="neutral">
            <ShieldCheck size={12} />
            后端权限校验
          </Badge>
        </div>
        {error && (
          <div role="alert" className="inline-error">
            {error}
          </div>
        )}
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>成员</th>
                <th>部门 / 团队</th>
                <th>角色</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td>
                    <div className="member-identity">
                      <div className="avatar">{m.name.slice(0, 1)}</div>
                      <div>
                        <strong>
                          {m.name}
                          {m.id === bootstrap.user.id && (
                            <small className="you-label">你</small>
                          )}
                        </strong>
                        <small>@{m.username}</small>
                      </div>
                    </div>
                  </td>
                  <td>{m.department}</td>
                  <td>
                    <div className="tag-list">
                      {m.roles.map((r) => (
                        <Badge
                          key={r}
                          tone={r === "ROLE_ADMIN" ? "green" : "neutral"}
                        >
                          {roleNames[r]}
                        </Badge>
                      ))}
                    </div>
                  </td>
                  <td>
                    <Badge tone={m.active ? "green" : "neutral"}>
                      <span className="tiny-dot" />
                      {m.active ? "正常" : "已停用"}
                    </Badge>
                  </td>
                  <td>
                    <button className="text-button" onClick={() => setModal(m)}>
                      管理权限
                      <ChevronRight size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="table-footer">
          <span>
            <ShieldCheck size={13} />
            角色变更后，下次请求即按最新权限处理
          </span>
        </div>
      </section>
      <section className="panel permission-matrix">
        <div className="panel-title">
          <h2>角色能力一览</h2>
          <p>成员还必须拥有具体文档的访问角色，才能检索其中内容。</p>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>能力</th>
                {bootstrap.roles.map((r) => (
                  <th key={r.id}>{r.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bootstrap.permissions.map((p) => (
                <tr key={p}>
                  <td>{permissionLabels[p] || p}</td>
                  {bootstrap.roles.map((r) => (
                    <td key={r.id}>
                      <span
                        className={
                          "matrix-dot " +
                          (r.permissions.includes(p) ? "on" : "")
                        }
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {modal && (
        <Modal
          title={
            modal === "new"
              ? "添加工作空间成员"
              : "管理 " + modal.name + " 的权限"
          }
          subtitle="采用角色授权，也可以追加单独的功能权限。"
          onClose={() => !saving && setModal(null)}
        >
          <form
            className="form-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              setSaving(true);
              const data = new FormData(e.currentTarget);
              try {
                if (modal === "new") {
                  await post("/user", {
                    name: data.get("name"),
                    username: data.get("username"),
                    password: data.get("password"),
                    department: data.get("department"),
                    roles: data.getAll("role"),
                  });
                } else {
                  await api("/user/" + modal.id, {
                    method: "PATCH",
                    body: JSON.stringify({
                      roles: data.getAll("role"),
                      active: data.get("active") === "on",
                      permissions: data.getAll("permission"),
                    }),
                  });
                }
                await load();
                setModal(null);
                notify("成员信息已保存");
              } catch (e) {
                notify((e as Error).message);
              } finally {
                setSaving(false);
              }
            }}
          >
            {modal === "new" && (
              <>
                <div className="form-columns">
                  <label>
                    姓名
                    <input name="name" required maxLength={80} />
                  </label>
                  <label>
                    账号
                    <input
                      name="username"
                      required
                      minLength={3}
                      maxLength={60}
                      autoComplete="off"
                    />
                  </label>
                </div>
                <label>
                  部门 / 团队
                  <input name="department" placeholder="例如：客户服务部" />
                </label>
                <label>
                  初始密码
                  <input
                    name="password"
                    type="password"
                    required
                    minLength={12}
                    maxLength={200}
                    autoComplete="new-password"
                    placeholder="至少 12 个字符"
                  />
                </label>
              </>
            )}
            <fieldset>
              <legend>分配角色</legend>
              <div className="checkbox-group">
                {bootstrap.roles.map((r) => (
                  <label key={r.id}>
                    <input
                      type="checkbox"
                      name="role"
                      value={r.id}
                      defaultChecked={
                        modal === "new"
                          ? r.id === "ROLE_USER"
                          : modal.roles.includes(r.id)
                      }
                    />
                    {r.name}
                  </label>
                ))}
              </div>
            </fieldset>
            {modal !== "new" && (
              <>
                <fieldset>
                  <legend>追加功能权限</legend>
                  <p className="field-hint">
                    角色之外的追加授权，不会移除角色本身的权限。
                  </p>
                  <div className="checkbox-group permission-checkboxes">
                    {bootstrap.permissions.map((p) => (
                      <label key={p}>
                        <input
                          type="checkbox"
                          name="permission"
                          value={p}
                          defaultChecked={modal.directPermissions?.includes(p)}
                        />
                        {permissionLabels[p] || p}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label className="checkbox-line">
                  <input
                    type="checkbox"
                    name="active"
                    defaultChecked={Boolean(modal.active)}
                  />
                  账号启用
                </label>
              </>
            )}
            <div className="modal-footer">
              <button
                className="button"
                type="button"
                disabled={saving}
                onClick={() => setModal(null)}
              >
                取消
              </button>
              <button className="button primary" disabled={saving}>
                保存成员
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
export function WorkspaceSettings({
  bootstrap,
  refresh,
  notify,
}: {
  bootstrap: Bootstrap;
  refresh: () => Promise<void>;
  notify: (s: string) => void;
}) {
  const [settings, setSettings] = useState<Settings>(bootstrap.settings),
    [busy, setBusy] = useState(""),
    [audit, setAudit] = useState<
      {
        id: string;
        action: string;
        user_name: string;
        created_at: string;
        detail: string;
      }[]
    >([]);
  useEffect(() => {
    void api<typeof audit>("/audit")
      .then(setAudit)
      .catch(() => {});
  }, []);
  async function save() {
    setBusy("save");
    try {
      await api("/settings", { method: "PUT", body: JSON.stringify(settings) });
      await refresh();
      notify("工作空间配置已保存");
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="content-page">
      <PageHeading
        eyebrow="WORKSPACE SETTINGS"
        title="让知识引擎，按需运转。"
        description="配置默认检索方式、模型接入与外部数据服务。"
      >
        <button
          className="button primary"
          disabled={Boolean(busy)}
          onClick={() => void save()}
        >
          {busy === "save" ? (
            <LoaderCircle size={15} className="spin" />
          ) : (
            <Check size={15} />
          )}
          保存设置
        </button>
      </PageHeading>
      <div className="settings-grid">
        <section className="panel settings-panel">
          <div className="panel-title">
            <SlidersHorizontal size={18} />
            <h2>默认检索</h2>
          </div>
          <div className="form-stack">
            <div className="settings-retrieval-toggles">
              <Toggle
                checked={settings.channels.vector}
                onChange={(vector) => setSettings({ ...settings, channels: { ...settings.channels, vector } })}
                label="语义召回"
                description="按含义检索文档片段"
                disabled={settings.channels.vector && !settings.channels.keyword}
              />
              <Toggle
                checked={settings.channels.keyword}
                onChange={(keyword) => setSettings({ ...settings, channels: { ...settings.channels, keyword } })}
                label="关键词召回"
                description="按关键词匹配文档片段"
                disabled={settings.channels.keyword && !settings.channels.vector}
              />
              <Toggle
                checked={settings.deepSearch}
                onChange={(deepSearch) => setSettings({ ...settings, deepSearch })}
                label="默认启用深度检索"
                description="证据不足时尝试补充一次检索"
              />
            </div>
            <label>
              返回片段数
              <input
                type="number"
                min={1}
                max={12}
                value={settings.topK}
                onChange={(e) =>
                  setSettings({ ...settings, topK: Number(e.target.value) })
                }
              />
            </label>
            <Toggle
              checked={settings.queryExpansion}
              onChange={(value) =>
                setSettings({ ...settings, queryExpansion: value })
              }
              label="查询改写"
              description="通过模型扩展表达，保留问题原意"
            />
            <Toggle
              checked={settings.rerank}
              onChange={(value) => setSettings({ ...settings, rerank: value })}
              label="相关性重排"
              description="配置重排模型后自动启用"
            />
          </div>
        </section>
        <section className="panel settings-panel">
          <div className="panel-title">
            <Network size={18} />
            <h2>模型与索引</h2>
          </div>
          <div className="connection-row">
            <span className="connection-icon">
              <Sparkles size={19} />
            </span>
            <div>
              <strong>回答模型</strong>
              <p>{bootstrap.capabilities.modelName}</p>
            </div>
            <Badge tone={bootstrap.capabilities.model ? "green" : "neutral"}>
              {bootstrap.capabilities.model ? "已配置" : "本地摘录"}
            </Badge>
          </div>
          <div className="connection-row">
            <span className="connection-icon">
              <Database size={19} />
            </span>
            <div>
              <strong>本地知识索引</strong>
              <p>
                {bootstrap.stats.chunks} 个片段 · {bootstrap.stats.indexed}{" "}
                个已向量化
              </p>
            </div>
            <Badge>PostgreSQL</Badge>
          </div>
          <p className="form-note">
            模型密钥只从后端 .env
            读取。建立语义索引会将当前授权的文档片段发送给已配置的嵌入模型。
          </p>
          <div className="settings-action-row">
            <button
              className="button"
              disabled={Boolean(busy) || !bootstrap.capabilities.model}
              onClick={async () => {
                setBusy("index");
                try {
                  const result = await post<{ indexed: number }>("/index/embeddings");
                  await refresh();
                  notify("已为 " + result.indexed + " 个片段建立语义索引");
                } catch (e) {
                  notify((e as Error).message);
                } finally {
                  setBusy("");
                }
              }}
            >
              {busy === "index" ? (
                <LoaderCircle size={15} className="spin" />
              ) : (
                <Layers3 size={15} />
              )}
              建立语义索引
            </button>
            {bootstrap.capabilities.retrievalBackend !== "local" && (
              <button
                className="button"
                disabled={Boolean(busy)}
                onClick={async () => {
                  setBusy("publish");
                  try {
                    const result = await post<{ warnings: string[] }>("/index/publish");
                    notify(result.warnings.length ? result.warnings.join("；") : "外部索引已同步");
                  } catch (e) {
                    notify((e as Error).message);
                  } finally {
                    setBusy("");
                  }
                }}
              >
                同步外部索引
              </button>
            )}
          </div>
        </section>
        <section className="panel settings-panel">
          <div className="panel-title">
            <Globe2 size={18} />
            <h2>外部服务</h2>
          </div>
          <fieldset className="settings-web-mode">
            <legend>联网补充</legend>
            <div className="settings-web-options">
              {(["off", "manual", "auto"] as const).map((webMode) => (
                <label key={webMode}>
                  <input type="radio" name="webMode" value={webMode} checked={settings.webMode === webMode}
                    onChange={() => setSettings({ ...settings, webMode })} />
                  <span title={webModes[webMode].description}>{webModes[webMode].label}</span>
                </label>
              ))}
            </div>
            <p className="form-note" aria-live="polite">
              {webModes[settings.webMode].description}
              {!bootstrap.capabilities.web && "。请先在后端配置 BOCHA_API_KEY"}
            </p>
          </fieldset>
          <Toggle
            checked={settings.langsmithEnabled}
            onChange={(value) =>
              setSettings({ ...settings, langsmithEnabled: value })
            }
            label="LangSmith 实验评估"
            description={
              bootstrap.capabilities.langsmith
                ? "LLM 评估通过 LangSmith 实验运行，记录问题、回答、参考答案、引用内容与评分。"
                : "请先在后端配置 LANGSMITH_API_KEY"
            }
            disabled={!bootstrap.capabilities.langsmith}
          />
          <div className="form-note">
            外部服务默认关闭。开启前请确认这些内容可以发送到相应服务。
          </div>
        </section>
        <section className="panel settings-panel">
          <div className="panel-title">
            <ShieldCheck size={18} />
            <h2>账号安全</h2>
          </div>
          <form
            className="form-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget,
                data = new FormData(form);
              setBusy("password");
              try {
                await api("/auth/password", {
                  method: "PUT",
                  body: JSON.stringify({
                    currentPassword: data.get("currentPassword"),
                    password: data.get("password"),
                  }),
                });
                form.reset();
                notify("密码已更新，其他登录会话已注销");
              } catch (e) {
                notify((e as Error).message);
              } finally {
                setBusy("");
              }
            }}
          >
            <label>
              当前密码
              <input
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
            <label>
              新密码
              <input
                name="password"
                type="password"
                minLength={12}
                maxLength={200}
                autoComplete="new-password"
                placeholder="至少 12 个字符"
                required
              />
            </label>
            <button className="button" disabled={Boolean(busy)}>
              更新密码
            </button>
          </form>
        </section>
      </div>
      <section className="panel audit-panel">
        <div className="panel-title">
          <h2>近期操作记录</h2>
          <span>最多展示 100 条</span>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>操作</th>
                <th>执行成员</th>
                <th>时间</th>
              </tr>
            </thead>
            <tbody>
              {audit.slice(0, 15).map((item) => (
                <tr key={item.id}>
                  <td>
                    <code>{item.action}</code>
                  </td>
                  <td>{item.user_name || "系统"}</td>
                  <td>{dateTime(item.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!audit.length && <p className="small-empty">暂无操作记录</p>}
        </div>
      </section>
    </div>
  );
}
