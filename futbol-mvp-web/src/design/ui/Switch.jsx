import { cn } from "../cn.js";

// Interruptor de prender/apagar. Pide `label` o `labelledBy` (el texto que lo explica
// está al lado). shrink-0: en una fila flex angosta se achicaba y la perilla se salía.
export default function Switch({ checked, onChange, label, labelledBy, describedBy, disabled = false, testId }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className={cn(
        // El área de toque llega a 44px con el ::before.
        "focus-ring relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors disabled:opacity-50",
        "before:absolute before:-inset-2 before:content-['']",
        checked ? "bg-emerald-500" : "bg-white/20"
      )}
    >
      <span
        aria-hidden="true"
        className={cn("h-6 w-6 rounded-full bg-white shadow transition-transform", checked && "translate-x-5")}
      />
    </button>
  );
}
