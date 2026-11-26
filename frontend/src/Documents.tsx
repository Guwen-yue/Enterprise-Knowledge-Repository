import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  ArrowUp,
  Check,
  CirclePlus,
  FileText,
  FolderOpen,
  Layers3,
  LoaderCircle,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { api, post } from "./api";
import type { Bootstrap, DocumentRecord, KB } from "./api";
import {
  Badge,
  Empty,
  Modal,
  Markdown,
  PageHeading,
  date,
  dateTime,
  roleNames,
} from "./ui";
export default function Documents({
  bootstrap,
  refresh,
  notify,
}: {
  bootstrap: Bootstrap;
  refresh: () => Promise<void>;
  notify: (s: string) => void;
}) {
  const [documents, setDocuments] = useState<DocumentRecord[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [kb, setKb] = useState(""),
    [search, setSearch] = useState(""),
    [modal, setModal] = useState<"upload" | "write" | "space" | "edit" | null>(
      null,
    ),
    [detail, setDetail] = useState<DocumentRecord | null>(null),
    [editing, setEditing] = useState<DocumentRecord | null>(null),
    [deleting, setDeleting] = useState<DocumentRecord | null>(null),
    [saving, setSaving] = useState(false),
    [roles, setRoles] = useState<string[]>([]);
  const load = useCallback(async () => {
    try {
      setDocuments(await api<DocumentRecord[]>("/documents"));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const canWrite = bootstrap.user.permissions.includes("document:create"),
    canEdit = bootstrap.user.permissions.includes("document:edit"),
    canDelete = bootstrap.user.permissions.includes("document:delete"),
    canManage = bootstrap.user.permissions.includes("system:permission");
  const shown = documents.filter(
    (d) =>
      (!kb || d.kbId === kb) &&
      d.title.toLowerCase().includes(search.toLowerCase()),
  );
  async function open(d: DocumentRecord) {
    try {
      const full = await api<DocumentRecord>("/documents/" + d.id);
      setDetail(full);
      setRoles(full.roles);
    } catch (e) {
      notify((e as Error).message);
    }
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    const data = new FormData(e.currentTarget);
    try {
      if (modal === "space") {
        await post("/knowledge-bases", {
          name: data.get("name"),
          description: data.get("description"),
        });
      } else if (modal === "edit" && editing) {
        await api("/documents/" + editing.id, {
          method: "PATCH",
          body: JSON.stringify({
            title: data.get("title"),
            content: data.get("content"),
          }),
        });
        setEditing(null);
      } else if (modal === "upload") {
        data.set("roles", JSON.stringify(data.getAll("role")));
        await api("/documents/upload", { method: "POST", body: data });
      } else {
        await post("/documents", {
          title: data.get("title"),
          content: data.get("content"),
          kbId: data.get("kbId"),
          roles: data.getAll("role"),
        });
      }
      setModal(null);
      await load();
      await refresh();
      notify(
        modal === "space"
          ? "知识空间已创建"
          : modal === "edit"
            ? "文档已更新，语义索引需重新建立"
            : "文档已入库，可以开始检索",
      );
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="content-page">
      <PageHeading
        eyebrow="KNOWLEDGE LIBRARY"
        title="让团队知识，有序生长。"
        description="集中管理文档与资料，为每一个答案提供可靠的源头。"
      >
        {canWrite && (
          <>
            <button className="button" onClick={() => setModal("write")}>
              <Plus size={16} />
              创建文档
            </button>
            <button
              className="button primary"
              onClick={() => setModal("upload")}
            >
              <Upload size={16} />
              上传文档
            </button>
          </>
        )}
      </PageHeading>
      <div className="library-cards">
        <button
          className={"library-card all " + (!kb ? "selected" : "")}
          onClick={() => setKb("")}
        >
          <div className="library-icon">
            <Layers3 size={21} />
          </div>
          <div>
            <strong>全部知识</strong>
            <p>团队所有可访问资料</p>
          </div>
          <span className="library-count">
            {documents.length}
            <small>篇文档</small>
          </span>
        </button>
        {bootstrap.knowledgeBases.map((item: KB) => (
          <button
            className={"library-card " + (kb === item.id ? "selected" : "")}
            key={item.id}
            onClick={() => setKb(item.id)}
          >
            <div
              className="library-icon"
              style={{ color: item.color, background: item.color + "10" }}
            >
              <FolderOpen size={21} />
            </div>
            <div>
              <strong>{item.name}</strong>
              <p>{item.description}</p>
            </div>
            <span className="library-count">
              {documents.filter((d) => d.kbId === item.id).length}
              <small>篇文档</small>
            </span>
          </button>
        ))}
      </div>
      <section className="panel document-panel">
        <div className="panel-toolbar">
          <div className="tabs">
            <span className="active">
              {kb
                ? bootstrap.knowledgeBases.find((k) => k.id === kb)?.name
                : "全部文档"}
              <span>{shown.length}</span>
            </span>
          </div>
          <div className="toolbar-actions">
            <label className="search-field">
              <Search size={15} />
              <input
                aria-label="搜索文档"
                placeholder="搜索文档名称"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            {canWrite && (
              <button
                className="icon-button"
                aria-label="创建知识空间"
                title="创建知识空间"
                onClick={() => setModal("space")}
              >
                <CirclePlus size={18} />
              </button>
            )}
          </div>
        </div>
        {error && (
          <div role="alert" className="inline-error">
            {error}
          </div>
        )}
        {loading ? (
          <div className="inline-loading">
            <LoaderCircle className="spin" size={19} />
            载入文档…
          </div>
        ) : shown.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>文档名称</th>
                  <th>所属知识空间</th>
                  <th>检索索引</th>
                  <th>访问角色</th>
                  <th>创建日期</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <button
                        className="document-name"
                        onClick={() => void open(d)}
                      >
                        <span className={"file-icon " + d.fileType}>
                          <FileText size={19} />
                          <small>{d.fileType.toUpperCase()}</small>
                        </span>
                        <span>
                          <strong>{d.title}</strong>
                          <small>
                            {(d.byteSize / 1024).toFixed(1)} KB · {d.chunkCount}{" "}
                            个片段
                          </small>
                        </span>
                      </button>
                    </td>
                    <td>
                      <span className="space-cell">
                        <i
                          style={{
                            background: bootstrap.knowledgeBases.find(
                              (k) => k.id === d.kbId,
                            )?.color,
                          }}
                        />
                        {
                          bootstrap.knowledgeBases.find((k) => k.id === d.kbId)
                            ?.name
                        }
                      </span>
                    </td>
                    <td>
                      <Badge
                        tone={
                          d.indexedCount === d.chunkCount ? "green" : "neutral"
                        }
                      >
                        <span className="tiny-dot" />
                        {d.indexedCount === d.chunkCount
                          ? "语义 + 关键词"
                          : "关键词就绪"}
                      </Badge>
                    </td>
                    <td>
                      <span
                        className="role-cell"
                        title={d.roles.map((r) => roleNames[r]).join("、")}
                      >
                        <ShieldCheck size={13} />
                        {d.roles.length === 3
                          ? "全体成员"
                          : d.roles.map((r) => roleNames[r]).join("、")}
                      </span>
                    </td>
                    <td className="muted">{date(d.createdAt)}</td>
                    <td>
                      <div className="row-actions">
                        <button
                          className="icon-button"
                          aria-label={"查看 " + d.title}
                          onClick={() => void open(d)}
                        >
                          <ArrowUp className="diagonal" size={16} />
                        </button>
                        {canDelete && (
                          <button
                            className="icon-button danger-hover"
                            aria-label={"删除 " + d.title}
                            onClick={() => setDeleting(d)}
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title={search ? "没有找到这份文档" : "知识从第一份文档开始"}
            description={
              search
                ? "尝试更换关键词，或查看其他知识空间。"
                : "上传团队资料，让知识可以被找到。"
            }
          />
        )}
        <div className="table-footer">
          <span>
            <ShieldCheck size={13} />
            仅展示你有权访问的文档
          </span>
          <span>共 {shown.length} 篇</span>
        </div>
      </section>
      <div className="library-tip">
        <span>
          <Sparkles size={19} />
        </span>
        <div>
          <strong>文档入库后，知识即刻可检索。</strong>
          <p>
            支持 Markdown、TXT、CSV、PDF 与
            Word。建立语义索引后，还能通过不同表述找到相关内容。
          </p>
        </div>
      </div>
      {modal && (
        <Modal
          title={
            modal === "edit"
              ? "编辑知识文档"
              : modal === "upload"
                ? "上传知识文档"
                : modal === "write"
                  ? "创建知识文档"
                  : "创建知识空间"
          }
          subtitle={
            modal === "space"
              ? "为一类资料建立专属空间。"
              : "入库后自动分段并建立关键词检索索引。"
          }
          onClose={() => !saving && setModal(null)}
        >
          <form onSubmit={save} className="form-stack">
            {modal === "space" ? (
              <>
                <label>
                  空间名称
                  <input
                    name="name"
                    required
                    maxLength={80}
                    placeholder="例如：销售知识库"
                  />
                </label>
                <label>
                  空间简介
                  <textarea
                    name="description"
                    maxLength={200}
                    placeholder="这个空间将收录什么资料？"
                  />
                </label>
              </>
            ) : (
              <>
                <label>
                  文档标题
                  <input
                    name="title"
                    defaultValue={modal === "edit" ? editing?.title : ""}
                    required={modal === "write" || modal === "edit"}
                    maxLength={160}
                    placeholder={
                      modal === "upload"
                        ? "留空则使用文件名"
                        : "为文档起一个清晰的名称"
                    }
                  />
                </label>
                <label>
                  所属知识空间
                  <select
                    name="kbId"
                    disabled={modal === "edit"}
                    defaultValue={
                      modal === "edit"
                        ? editing?.kbId
                        : kb || bootstrap.knowledgeBases[0]?.id
                    }
                  >
                    {bootstrap.knowledgeBases.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.name}
                      </option>
                    ))}
                  </select>
                </label>
                {modal === "upload" ? (
                  <label className="file-drop">
                    <Upload size={27} />
                    <strong>选择要上传的文件</strong>
                    <span>TXT · MD · CSV · PDF · DOCX / 最大 12 MB</span>
                    <input
                      type="file"
                      name="file"
                      accept=".txt,.md,.csv,.pdf,.docx"
                      required
                    />
                  </label>
                ) : (
                  <label>
                    文档正文
                    <textarea
                      className="document-editor"
                      name="content"
                      defaultValue={modal === "edit" ? editing?.content : ""}
                      rows={10}
                      required
                      placeholder="支持 Markdown 格式，粘贴或编写你的知识内容…"
                    />
                  </label>
                )}
                <fieldset>
                  <legend>允许访问的角色</legend>
                  <div className="checkbox-group">
                    {bootstrap.roles.map((r) => (
                      <label key={r.id}>
                        <input
                          type="checkbox"
                          name="role"
                          value={r.id}
                          disabled={modal === "edit"}
                          defaultChecked={
                            modal === "edit"
                              ? editing?.roles.includes(r.id)
                              : true
                          }
                        />
                        {r.name}
                      </label>
                    ))}
                  </div>
                </fieldset>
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
                {saving ? (
                  <LoaderCircle className="spin" size={15} />
                ) : (
                  <Check size={15} />
                )}
                保存{modal === "space" ? "空间" : "文档"}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {detail && (
        <Modal
          title={detail.title}
          subtitle={
            (bootstrap.knowledgeBases.find((k) => k.id === detail.kbId)?.name ||
              "") +
            " · " +
            dateTime(detail.createdAt)
          }
          wide
          onClose={() => setDetail(null)}
        >
          <div className="document-preview">
            <Markdown text={detail.content || ""} />
          </div>
          {canEdit && (
            <div className="document-edit-action">
              <button
                className="button"
                onClick={() => {
                  setEditing(detail);
                  setDetail(null);
                  setModal("edit");
                }}
              >
                编辑文档
              </button>
            </div>
          )}
          {canManage && (
            <div className="access-editor">
              <strong>
                <ShieldCheck size={15} />
                文档访问范围
              </strong>
              <div className="checkbox-group">
                {bootstrap.roles.map((r) => (
                  <label key={r.id}>
                    <input
                      type="checkbox"
                      checked={roles.includes(r.id)}
                      onChange={(e) =>
                        setRoles(
                          e.target.checked
                            ? [...roles, r.id]
                            : roles.filter((v) => v !== r.id),
                        )
                      }
                    />
                    {r.name}
                  </label>
                ))}
              </div>
              <button
                className="button"
                onClick={async () => {
                  try {
                    await api("/documents/" + detail.id + "/access", {
                      method: "PATCH",
                      body: JSON.stringify({ roles }),
                    });
                    await load();
                    notify("文档访问权限已更新");
                  } catch (e) {
                    notify((e as Error).message);
                  }
                }}
              >
                保存访问权限
              </button>
            </div>
          )}
        </Modal>
      )}
      {deleting && (
        <Modal title="删除这份知识文档？" onClose={() => setDeleting(null)}>
          <p className="modal-description">
            「{deleting.title}
            」及其检索片段将被移除。已有对话中相关的引用将停止显示。此操作无法撤销。
          </p>
          <div className="modal-footer">
            <button className="button" onClick={() => setDeleting(null)}>
              保留文档
            </button>
            <button
              className="button danger"
              onClick={async () => {
                try {
                  await api("/documents/" + deleting.id, { method: "DELETE" });
                  setDeleting(null);
                  await load();
                  await refresh();
                  notify("文档已删除");
                } catch (e) {
                  notify((e as Error).message);
                }
              }}
            >
              确认删除
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
