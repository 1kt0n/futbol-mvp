// Piezas de las bajas pedidas (rediseño UX 0e) que comparten la Home, la pantalla del
// partido, el Calendario y la página del externo. Todo lo que flota usa las primitivas
// de src/design/ui/overlay (regla de la 0b).

import { useId, useState } from "react";
import { Dialog } from "../../design/ui/overlay";
import { cn } from "../../design/cn.js";
import { REASON_MAX, isDenied, isPending, weekdayLabel, windowLabel } from "./dropRule.js";

/**
 * "¿No podés ir el jueves?": pide la baja con un motivo opcional. La persona sigue
 * anotada hasta que un organizador la acepta.
 * guestName: si es la baja de un invitado propio. hours: DROP_APPROVAL_HOURS (/config).
 */
export function RequestDropSheet({ open, ...props }) {
  // Se monta de cero en cada apertura: el motivo arranca vacío.
  if (!open) return null;
  return <RequestDropDialog {...props} />;
}

function RequestDropDialog({ startsAt, hours, guestName, busy, onConfirm, onCancel }) {
  const [reason, setReason] = useState("");
  const fieldId = useId();

  const day = weekdayLabel(startsAt);
  const title = guestName
    ? `¿${guestName} no puede ir?`
    : day
      ? `¿No podés ir el ${day}?`
      : "¿No podés ir?";
  const body = guestName
    ? `${windowLabel(hours)}: su baja la tiene que aceptar un organizador. Hasta entonces sigue anotado.`
    : `${windowLabel(hours)}: tu baja la tiene que aceptar un organizador. Hasta entonces seguís anotado.`;

  return (
    <Dialog
      open
      title={title}
      confirmLabel={guestName ? "Pedir su baja" : "Pedir la baja"}
      cancelLabel={guestName ? "Mejor no" : "Mejor me quedo"}
      busy={busy}
      onConfirm={() => onConfirm?.(reason)}
      onCancel={onCancel}
      testId="request-drop-sheet"
      confirmTestId="request-drop-confirm"
      cancelTestId="request-drop-cancel"
    >
      <p>{body}</p>
      <div className="mt-4 text-left">
        <label htmlFor={fieldId} className="text-xs font-semibold text-white/60">
          Motivo (opcional)
        </label>
        <textarea
          id={fieldId}
          value={reason}
          maxLength={REASON_MAX}
          rows={2}
          disabled={busy}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Ej.: me lesioné el tobillo"
          data-testid="request-drop-reason"
          className="mt-1 w-full resize-none rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-base text-white placeholder:text-white/30 focus:border-emerald-400/60 focus:outline-none"
        />
        <div className="mt-0.5 text-right text-[11px] text-white/60">
          {reason.length}/{REASON_MAX}
        </div>
      </div>
    </Dialog>
  );
}

/**
 * Estado de una baja pedida en la fila propia (o de un invitado propio):
 * PENDING → chip "Baja pedida" + motivo + "Al final voy";
 * DENIED  → "Tu baja no fue aceptada" + nota + "Volver a pedirla".
 */
export function DropRequestStatus({ request, guestName, busy, onWithdraw, onAskAgain, className, testId }) {
  // Los botones viven dentro de filas que se pueden tocar (abren la ficha): no burbujean.
  const run = (fn) => (e) => {
    e.stopPropagation();
    fn?.();
  };
  if (isPending(request)) {
    return (
      <div
        className={cn("flex flex-wrap items-center gap-2 text-xs", className)}
        data-testid={testId || "drop-status-pending"}
      >
        <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-200">
          Baja pedida
        </span>
        {request.reason ? <span className="min-w-0 truncate text-white/50">“{request.reason}”</span> : null}
        {onWithdraw ? (
          <button
            type="button"
            disabled={busy}
            onClick={run(onWithdraw)}
            data-testid="drop-withdraw-btn"
            className="min-h-[44px] rounded-lg border border-white/10 bg-white/5 px-3 py-1 text-sm font-semibold text-white hover:bg-white/10 disabled:opacity-50"
          >
            Al final {guestName ? "va" : "voy"}
          </button>
        ) : null}
      </div>
    );
  }
  if (isDenied(request)) {
    const who = guestName ? `La baja de ${guestName}` : "Tu baja";
    return (
      <div className={cn("text-xs text-white/70", className)} data-testid={testId || "drop-status-denied"}>
        <span className="font-semibold text-rose-200">{who} no fue aceptada</span>
        {request.resolution_note ? <span>: “{request.resolution_note}”</span> : null}
        <span>. {guestName ? "Sigue anotado." : "Seguís anotado."}</span>
        {onAskAgain ? (
          <button
            type="button"
            disabled={busy}
            onClick={run(onAskAgain)}
            data-testid="drop-ask-again-btn"
            className="ml-1 inline-flex min-h-[44px] items-center px-1 font-semibold text-emerald-300 underline-offset-2 hover:underline disabled:opacity-50"
          >
            Volver a pedirla
          </button>
        ) : null}
      </div>
    );
  }
  return null;
}

/** "Tu baja del jueves fue aceptada." (viewer.drop_resolutions de /events/active). */
export function DropAcceptedNotice({ resolutions, startsAt, className }) {
  if (!resolutions?.length) return null;
  const day = weekdayLabel(startsAt);
  return (
    <div
      className={cn(
        "rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-100",
        className
      )}
      data-testid="drop-accepted-notice"
      role="status"
    >
      {resolutions.map((r) => (
        <div key={r.id || r.registration_id}>
          {r.guest_name
            ? `La baja de ${r.guest_name} fue aceptada.`
            : `Tu baja${day ? ` del ${day}` : ""} fue aceptada.`}
        </div>
      ))}
    </div>
  );
}

/** Chip "Pidió la baja" para quien puede bajar a ese jugador (drop_pending). */
export function DropPendingChip({ className, testId }) {
  return (
    <span
      className={cn(
        "rounded-full border border-amber-400/40 bg-amber-500/15 px-1.5 py-px text-[10px] font-semibold text-amber-200",
        className
      )}
      data-testid={testId || "drop-pending-chip"}
    >
      Pidió la baja
    </span>
  );
}
