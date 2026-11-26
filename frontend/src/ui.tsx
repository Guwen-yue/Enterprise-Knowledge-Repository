import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { FolderOpen, X } from "lucide-react";
import ReactMarkdown from "react-markdown";
export const strategies = [
  { id: "hybrid", name: "混合检索", note: "融合语义与关键词，提高召回覆盖率" },
  { id: "semantic", name: "语义检索", note: "理解问题含义，匹配相关知识片段" },
  { id: "router", name: "智能路由", note: "识别提问意图，选择回答路径" },
  { id: "multihop", name: "多步推理", note: "拆解复杂问题，逐步检索与核验" },
  { id: "web", name: "联网补充", note: "知识不足时，补充公开网络来源" },
];
export const permissionLabels: Record<string, string> = {
  "ai:chat": "知识对话",
  "document:list": "查阅文档",
  "document:create": "创建文档",
  "document:edit": "编辑文档",
  "document:delete": "删除文档",
  "document:review": "审核文档",
  "system:permission": "权限管理",
  "document:category": "分类管理",
  "document:category:query": "查阅分类",
  "document:tag": "标签管理",
  "document:version": "版本管理",
  "system:role": "角色管理",
  "system:permission:create": "新增权限",
  "system:permission:edit": "编辑权限",
  "system:permission:delete": "删除权限",
  "system:team": "团队管理",
  "system:statistics": "统计信息",
  "search": "检索实验",
  "evaluation:run": "运行评估",
  "system:user": "成员管理",
  "system:settings": "空间设置",
};
export const roleNames: Record<string, string> = {
  ROLE_ADMIN: "管理员",
  ROLE_REVIEWER: "审核员",
  ROLE_USER: "普通用户",
};
export const percent = (value?: number) =>
  value === undefined ? "—" : (value * 100).toFixed(1) + "%";
export const date = (s: string) =>
  new Date(s).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
export const dateTime = (s: string) =>
  new Date(s).toLocaleString("zh-CN", { hour12: false });
export function Mark({ small = false }: { small?: boolean }) {
  return (
    <div className={"brand-mark " + (small ? "small" : "")}>
      <span />
      <span />
      <span />
    </div>
  );
}
export function Badge({
  children,
  tone = "green",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={"badge " + tone}>{children}</span>;
}
export function Empty({
  icon: Icon = FolderOpen,
  title,
  description,
  children,
}: {
  icon?: typeof FolderOpen;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <Icon size={34} strokeWidth={1.4} />
      <h3>{title}</h3>
      <p>{description}</p>
      {children}
    </div>
  );
}
export function Modal({
  title,
  subtitle,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null),
    close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const listener = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
      if (event.key === "Tab") {
        const nodes = ref.current?.querySelectorAll<HTMLElement>(
          "button,input,textarea,select,a[href]",
        );
        if (!nodes?.length) return;
        const first = nodes[0],
          last = nodes[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", listener);
    ref.current?.querySelector<HTMLElement>("input,textarea,button")?.focus();
    return () => {
      document.removeEventListener("keydown", listener);
      previous?.focus();
    };
  }, []);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className={"modal " + (wide ? "wide" : "")}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        ref={ref}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button
            className="icon-button"
            aria-label="关闭窗口"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <label className="toggle-row">
      <div>
        <strong>{label}</strong>
        {description && <p>{description}</p>}
      </div>
      <input
        className="switch-input"
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="switch" />
    </label>
  );
}
function renderCitations(
  children: ReactNode,
  onSource?: (index: number) => void,
): ReactNode {
  if (!onSource) return children;
  const list = Array.isArray(children) ? children : [children];
  return list.map((child, i) =>
    typeof child === "string"
      ? child.split(/(\[\d+\])/g).map((part, j) =>
          /^\[\d+\]$/.test(part) ? (
            <button
              key={i + "-" + j}
              className="citation"
              onClick={() => onSource(Number(part.slice(1, -1)) - 1)}
            >
              {part.slice(1, -1)}
            </button>
          ) : (
            part
          ),
        )
      : child,
  );
}
export function Markdown({
  text,
  onSource,
}: {
  text: string;
  onSource?: (index: number) => void;
}) {
  return (
    <div className="markdown">
      <ReactMarkdown
        components={{
          p: ({ children }) => <p>{renderCitations(children, onSource)}</p>,
          li: ({ children }) => <li>{renderCitations(children, onSource)}</li>,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
export function PageHeading({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="heading-actions">{children}</div>
    </div>
  );
}
