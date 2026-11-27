import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Layers3 } from "lucide-react";
import type { KB } from "./api";

export default function KnowledgeSpaceSelect({ spaces, value, onChange, disabled }: {
  spaces: KB[];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const options = [{ id: "", name: "全部知识空间" }, ...spaces];
  const selected = options.find((option) => option.id === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  return (
    <div className="knowledge-space-select" ref={root} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <button
        ref={trigger}
        type="button"
        className="select-pill knowledge-space-trigger"
        aria-label={"选择知识空间，当前为" + selected.name}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        title={selected.name}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <Layers3 />
        <span>{selected.name}</span>
        <ChevronDown className={open ? "expanded" : ""} />
      </button>
      {open && !disabled && (
        <div id={menuId} role="menu" aria-label="知识空间" className="knowledge-space-menu"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
              trigger.current?.focus();
              return;
            }
            const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
            if (!keys.includes(event.key)) return;
            event.preventDefault();
            const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
            const current = items.indexOf(document.activeElement as HTMLButtonElement);
            const positions = {
              ArrowDown: (current + 1) % items.length,
              ArrowUp: (current - 1 + items.length) % items.length,
              Home: 0,
              End: items.length - 1,
            };
            items[positions[event.key as keyof typeof positions]].focus();
          }}
        >
          {options.map((option) => (
            <button key={option.id} type="button" role="menuitemradio" aria-checked={value === option.id}
              tabIndex={value === option.id ? 0 : -1}
              onClick={() => {
                onChange(option.id);
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              <span>{option.name}</span>
              {value === option.id && <Check size={15} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
