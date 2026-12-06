import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { ReadingMode } from "@chatflow/shared-types";
import { Icon, type IconName } from "./Icons";

export function Notice({ message, tone = "error", onDismiss }: { message: string | null; tone?: "error" | "info" | "success"; onDismiss?: () => void }) {
  if (!message) return null;
  return (
    <div className={`notice notice-${tone}`} role={tone === "error" ? "alert" : "status"}>
      <span>{message}</span>
      {onDismiss && (
        <button type="button" className="btn btn-icon btn-ghost" aria-label="Dismiss message" onClick={onDismiss}>
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  );
}

export function Button({
  icon,
  children,
  variant = "default",
  className = "",
  ...rest
}: {
  icon?: IconName;
  variant?: "default" | "primary" | "danger" | "ghost";
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} className={`btn btn-${variant} ${className}`.trim()}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export function IconButton({ icon, label, ...rest }: { icon: IconName; label: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} className={`btn btn-icon btn-ghost ${rest.className ?? ""}`.trim()} aria-label={label} title={label}>
      <Icon name={icon} />
    </button>
  );
}

export const MODE_OPTIONS: Array<{ value: ReadingMode; label: string; icon: IconName }> = [
  { value: "lock", label: "Reading Lock", icon: "lock" },
  { value: "follow", label: "Follow Latest", icon: "follow" },
  { value: "manual", label: "Manual", icon: "hand" },
];

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  compact,
}: {
  label: string;
  value: T | null;
  options: Array<{ value: T; label: string; icon?: IconName }>;
  onChange: (v: T) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKey = (e: KeyboardEvent, index: number) => {
    const dir = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = (index + dir + options.length) % options.length;
    refs.current[next]?.focus();
    const opt = options[next];
    if (opt) onChange(opt.value);
  };
  const focusIndex = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div className={`segmented${compact ? " segmented-compact" : ""}`} role="radiogroup" aria-label={label}>
      {options.map((o, i) => {
        const checked = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={i === focusIndex ? 0 : -1}
            disabled={disabled}
            className={checked ? "seg seg-on" : "seg"}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {o.icon && <Icon name={o.icon} size={14} />}
            <span>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Switch({ label, description, checked, onChange, disabled }: { label: string; description?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="switch-row">
      <div className="switch-text">
        <label htmlFor={id}>{label}</label>
        {description && <div className="muted small">{description}</div>}
      </div>
      <button id={id} type="button" role="switch" aria-checked={checked} disabled={disabled} className={checked ? "switch switch-on" : "switch"} onClick={() => onChange(!checked)}>
        <span className="switch-knob" />
      </button>
    </div>
  );
}

/** Two-step button: the first click asks "are you sure?" inline; Escape or Cancel backs out. */
export function ConfirmButton({
  label,
  confirmLabel,
  prompt,
  onConfirm,
  icon,
  disabled,
  ariaLabel,
}: {
  label: string;
  confirmLabel: string;
  prompt: ReactNode;
  onConfirm: () => void;
  icon?: IconName;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const [asking, setAsking] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) confirmRef.current?.focus();
  }, [asking]);
  if (!asking) {
    return (
      <Button icon={icon} variant="ghost" disabled={disabled} aria-label={ariaLabel} onClick={() => setAsking(true)}>
        {label}
      </Button>
    );
  }
  return (
    <div className="confirm" role="group" aria-label={ariaLabel ?? label} onKeyDown={(e) => e.key === "Escape" && setAsking(false)}>
      <span className="confirm-prompt">{prompt}</span>
      <Button onClick={() => setAsking(false)}>Cancel</Button>
      <button
        ref={confirmRef}
        type="button"
        className="btn btn-danger"
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </button>
    </div>
  );
}

export function StatusDot({ tone, label }: { tone: "ok" | "warn" | "off" | "error"; label: string }) {
  return (
    <span className={`dot dot-${tone}`} role="img" aria-label={label} title={label} />
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <p className="muted">{children}</p>}
      {action}
    </div>
  );
}

export function SearchField({ value, onChange, label, placeholder }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string }) {
  return (
    <div className="search">
      <Icon name="search" size={14} />
      <input type="search" aria-label={label} placeholder={placeholder ?? label} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function modeLabel(mode: ReadingMode): string {
  return MODE_OPTIONS.find((o) => o.value === mode)?.label ?? mode;
}
