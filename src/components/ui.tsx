import { createContext, useCallback, useContext, useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { EASE_EXIT, EASE_INK, SPRING_GENTLE, SPRING_SNAP } from "./motion";

// ---------- Modal ----------

export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 480,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <motion.div
      className="modal-mask"
      data-tauri-drag-region="false"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18, ease: EASE_INK }}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <motion.div
        className="modal"
        style={{ width }}
        initial={{ opacity: 0, scale: 0.95, y: 12, filter: "blur(4px)" }}
        animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }}
        exit={{ opacity: 0, scale: 0.97, y: 6, filter: "blur(2px)", transition: { duration: 0.14, ease: EASE_EXIT } }}
        transition={SPRING_GENTLE}
      >
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </motion.div>
    </motion.div>,
    document.body,
  );
}

// ---------- Confirm + Toast ----------

interface ConfirmOpts {
  title?: string;
  message: ReactNode;
  okText?: string;
  danger?: boolean;
}

interface UiValue {
  confirm: (opts: ConfirmOpts) => Promise<boolean>;
  toast: (msg: string, type?: "ok" | "err") => void;
}

const UiCtx = createContext<UiValue | null>(null);

export function UiProvider({ children }: { children: ReactNode }) {
  const [dialog, setDialog] = useState<(ConfirmOpts & { resolve: (v: boolean) => void }) | null>(null);
  const [toasts, setToasts] = useState<{ id: number; msg: string; type: "ok" | "err" }[]>([]);
  const seq = useRef(0);

  const confirm = useCallback(
    (opts: ConfirmOpts) => new Promise<boolean>((resolve) => setDialog({ ...opts, resolve })),
    [],
  );

  const toast = useCallback((msg: string, type: "ok" | "err" = "ok") => {
    const id = ++seq.current;
    setToasts((t) => [...t, { id, msg, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2200);
  }, []);

  const close = (v: boolean) => {
    dialog?.resolve(v);
    setDialog(null);
  };

  return (
    <UiCtx.Provider value={{ confirm, toast }}>
      {children}
      <AnimatePresence>
        {dialog && (
          <Modal
            key="confirm-dialog"
            title={dialog.title ?? "确认"}
            onClose={() => close(false)}
            width={400}
            footer={
              <>
                <button className="btn" onClick={() => close(false)}>
                  取消
                </button>
                <button className={dialog.danger ? "btn danger" : "btn primary"} onClick={() => close(true)} autoFocus>
                  {dialog.okText ?? "确定"}
                </button>
              </>
            }
          >
            <div className="confirm-msg">{dialog.message}</div>
          </Modal>
        )}
      </AnimatePresence>
      <div className="toasts">
        <AnimatePresence initial={false} mode="popLayout">
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              layout
              className={`toast ${t.type}`}
              initial={{ opacity: 0, y: -14, scale: 0.94, filter: "blur(4px)" }}
              animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: -8, scale: 0.96, filter: "blur(2px)", transition: { duration: 0.16, ease: EASE_EXIT } }}
              transition={SPRING_SNAP}
            >
              {t.msg}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </UiCtx.Provider>
  );
}

export function useUi(): UiValue {
  const v = useContext(UiCtx);
  if (!v) throw new Error("useUi 必须在 UiProvider 内使用");
  return v;
}

// ---------- 小组件 ----------

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: "gain" | "loss" | "gold" }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className={`stat-value ${tone ?? ""}`}>{value}</div>
      {sub != null && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

export function profitTone(n: number): "gain" | "loss" {
  return n >= 0 ? "gain" : "loss";
}

/** 带清空按钮的文本/搜索输入框 */
export function ClearableInput({
  value,
  onChange,
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: string;
  onChange: (v: string) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className={`clear-wrap ${className ?? ""}`}>
      <input ref={ref} value={value} onChange={(e) => onChange(e.target.value)} {...rest} />
      {value !== "" && (
        <button
          type="button"
          className="clear-btn"
          tabIndex={-1}
          aria-label="清空"
          title="清空"
          onClick={() => {
            onChange("");
            ref.current?.focus();
          }}
        >
          ✕
        </button>
      )}
    </div>
  );
}

/** 整数数值输入框：聚焦时若当前为 0 则不显示，避免输入出现 "012" */
export function NumberInput({
  value,
  onChange,
  min = 0,
  max,
  className,
  title,
  placeholder,
  disabled,
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  className?: string;
  title?: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");

  const clamp = (raw: string): number => {
    const n = Math.trunc(Number(raw));
    if (!Number.isFinite(n)) return min;
    const lo = Math.max(min, n);
    return max !== undefined ? Math.min(max, lo) : lo;
  };

  return (
    <input
      type="number"
      className={className}
      title={title}
      min={min}
      max={max}
      placeholder={placeholder}
      disabled={disabled}
      value={focused ? draft : String(value)}
      onFocus={() => {
        setFocused(true);
        setDraft(value === 0 ? "" : String(value));
      }}
      onChange={(e) => {
        const raw = e.target.value;
        if (raw === "") {
          setDraft("");
          onChange(min);
          return;
        }
        const normalized = raw.replace(/^0+(\d)/, "$1");
        setDraft(normalized);
        onChange(clamp(normalized));
      }}
      onBlur={() => {
        setFocused(false);
        if (draft === "") onChange(min);
      }}
    />
  );
}

/** 以"万"为单位的金额输入框 */
export function WanInput({
  value,
  onChange,
  placeholder,
  autoFocus,
  onEnter,
  allowNegative = false,
  ref,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  onEnter?: () => void;
  allowNegative?: boolean;
  ref?: Ref<HTMLInputElement>;
}) {
  const innerRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");
  const justClearedRef = useRef(false);
  const displayValue = focused ? draft : value;
  const hasVal = displayValue !== "";
  return (
    <div className={`input-unit ${hasVal ? "has-clear" : ""}`}>
      <input
        ref={ref ?? innerRef}
        type="number"
        min={allowNegative ? undefined : 0}
        step="any"
        value={displayValue}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onFocus={() => {
          setFocused(true);
          if (justClearedRef.current) {
            justClearedRef.current = false;
            setDraft("");
          } else {
            setDraft(value === "0" ? "" : value);
          }
        }}
        onChange={(e) => {
          const normalized = e.target.value.replace(/^0+(\d)/, "$1");
          setDraft(normalized);
          onChange(normalized);
        }}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => e.key === "Enter" && onEnter?.()}
      />
      {hasVal && (
        <button
          type="button"
          className="clear-btn unit-clear"
          tabIndex={-1}
          aria-label="清空"
          title="清空"
          onClick={() => {
            justClearedRef.current = true;
            setDraft("");
            onChange("");
            if (!ref) innerRef.current?.focus();
          }}
        >
          ✕
        </button>
      )}
      <span>万</span>
    </div>
  );
}

export interface SegOption<T extends string> {
  key: T;
  label: ReactNode;
}

/** 全局统一的分段切换控件（复用 .seg 样式） */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  layoutId,
  className,
  scrollable = false,
}: {
  options: readonly SegOption<T>[];
  value: T;
  onChange: (next: T) => void;
  layoutId: string;
  className?: string;
  /** 选项较多时启用单行横向滚动（隐藏滚动条，支持鼠标滚轮横向滚动且不触发页面滚动） */
  scrollable?: boolean;
}) {
  const segRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!scrollable) return;
    const el = segRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (delta === 0) return;
      e.preventDefault();
      e.stopPropagation();
      el.scrollLeft += delta;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [scrollable]);

  useEffect(() => {
    if (!scrollable) return;
    const activeBtn = segRef.current?.querySelector<HTMLButtonElement>("button.active");
    activeBtn?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }, [scrollable, value]);

  return (
    <div ref={segRef} className={`seg ${scrollable ? "seg-scrollable" : ""} ${className ?? ""}`}>
      {options.map((opt) => {
        const active = opt.key === value;
        return (
          <button key={opt.key} type="button" className={active ? "active" : ""} onClick={() => onChange(opt.key)}>
            {active && <motion.span className="seg-thumb" layoutId={layoutId} transition={SPRING_SNAP} />}
            <span className="seg-label">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/** 全局统一的选项卡导航（复用 .tabs 样式） */
export function TabBar<T extends string>({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: readonly SegOption<T>[];
  value: T;
  onChange: (next: T) => void;
  className?: string;
}) {
  return (
    <div className={`tabs ${className ?? ""}`}>
      {tabs.map((t) => (
        <button key={t.key} type="button" className={t.key === value ? "active" : ""} onClick={() => onChange(t.key)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** 全局统一的表单字段容器 */
export function Field({
  label,
  hint,
  spanFull,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  spanFull?: boolean;
  children: ReactNode;
}) {
  return (
    <label className={spanFull ? "field field-full" : "field"}>
      <span className="field-label">
        <span>{label}</span>
        {hint != null && <span className="muted small">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

/** 可输入且带宣纸底预设下拉菜单的组合输入框（禁止使用原生 datalist） */
export function ComboInput({
  value,
  onChange,
  options,
  placeholder,
  className,
  disabled,
  onEnter,
}: {
  value: string;
  onChange: (v: string) => void;
  options: readonly string[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  onEnter?: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, [open]);

  const q = value.trim().toLowerCase();
  const filtered = showAll || !q ? options : options.filter((o) => o.toLowerCase().includes(q));

  return (
    <div className={`combo-wrap ${className ?? ""}`} ref={wrapRef}>
      <input
        type="text"
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onFocus={() => {
          if (options.length > 0) {
            setShowAll(!q);
            setOpen(true);
          }
        }}
        onChange={(e) => {
          onChange(e.target.value);
          if (options.length > 0) {
            setShowAll(false);
            setOpen(true);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setOpen(false);
          } else if (e.key === "Enter") {
            setOpen(false);
            onEnter?.();
          }
        }}
      />
      {options.length > 0 && (
        <button
          type="button"
          className="combo-btn"
          tabIndex={-1}
          disabled={disabled}
          aria-label="展开预设列表"
          title="选择预设"
          onClick={() => {
            setShowAll(true);
            setOpen((v) => !v);
          }}
        >
          ▾
        </button>
      )}
      {open && filtered.length > 0 && (
        <div className="combo-menu" data-tauri-drag-region="false">
          {filtered.map((opt) => (
            <button
              key={opt}
              type="button"
              className={`combo-opt${opt === value ? " active" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                onChange(opt);
                setOpen(false);
              }}
            >
              {opt}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
