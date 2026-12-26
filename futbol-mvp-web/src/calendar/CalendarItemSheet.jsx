import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiFetch, cn, fmtTime } from "./api.js";
import { Dialog, Sheet, SheetFooter, toast, useSheetBusy } from "../design/ui/overlay/index.js";
import { DropRequestStatus } from "../features/drops/DropParts.jsx";
import { dropStateOf, isDenied, isDropNeedsApproval, isPending } from "../features/drops/dropRule.js";
import { useDropFlow } from "../features/drops/useDropFlow.jsx";

function formatLongDate(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("es-AR", {
      weekday: "long",
      day: "2-digit",
      month: "long",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

function Row({ label, children }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-white/5 py-2 last:border-b-0">
      <div className="text-xs uppercase tracking-wide text-white/60">{label}</div>
      <div className="text-right text-sm text-white/85">{children}</div>
    </div>
  );
}

export default function CalendarItemSheet({ item, onClose, onAfterAction }) {
  return (
    <Sheet
      open={!!item}
      onClose={onClose}
      title={item?.title}
      subtitle={item?.subtitle}
      testId="calendar-item-sheet"
    >
      {item ? <ItemDetail item={item} onClose={onClose} onAfterAction={onAfterAction} /> : null}
    </Sheet>
  );
}

function ItemDetail({ item, onClose, onAfterAction }) {
  const navigate = useNavigate();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const eventId = item.type === "event" ? item.source_id : null;
  const tournamentId = item.type === "tournament_match" ? item.tournament?.id : null;
  const registrationId = item.participation?.registration_id || null;

  // 0e: a menos de DROP_APPROVAL_HOURS del partido, la baja la acepta un organizador.
  // Lo decide el server (participation.drop_needs_approval / drop_request).
  const drops = useDropFlow({ ui: "calendar", onChanged: onAfterAction });
  useSheetBusy(busy || drops.busy);
  const canLeave = item.cta?.kind === "unregister" && !!registrationId;
  const drop = canLeave ? dropStateOf(item.participation) : { needsApproval: false, request: null };
  const dropPending = isPending(drop.request);
  const dropDenied = isDenied(drop.request);
  // Con la pedida abierta no hay "Cancelar mi lugar"; rechazada, se vuelve a pedir desde el aviso.
  // Si ya no hace falta pedirla, el botón vuelve (la baja libre retira la pedida).
  const hideLeave = drop.needsApproval && (dropPending || dropDenied);

  function askDrop() {
    if (!registrationId) return;
    drops.ask({ registrationId, startsAt: item.starts_at });
  }

  function handleLeaveClick() {
    if (drop.needsApproval && !dropPending) {
      askDrop();
      return;
    }
    setConfirmOpen(true);
  }

  function handleRegister() {
    // El calendario no conoce las canchas disponibles; mandamos al usuario
    // a la pagina del evento donde puede elegir.
    if (!eventId) return;
    navigate(`/?event_id=${eventId}`);
    onClose?.();
  }

  async function handleUnregister() {
    if (!registrationId) return;
    setBusy(true);
    try {
      await apiFetch(`/registrations/${registrationId}/cancel`, { method: "POST" });
      setConfirmOpen(false);
      onAfterAction?.();
      onClose?.();
    } catch (e) {
      // Dato viejo: el server dice que esta baja hay que pedirla.
      if (isDropNeedsApproval(e)) {
        setConfirmOpen(false);
        askDrop();
        onAfterAction?.();
        return;
      }
      toast.error("No se pudo liberar el lugar", e.message || "Probá de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  function handleNavigate(url) {
    if (!url) return;
    if (url.startsWith("http://") || url.startsWith("https://")) {
      window.open(url, "_blank", "noopener,noreferrer");
    } else {
      navigate(url);
    }
    onClose?.();
  }

  const cta = item.cta || {};
  const time = fmtTime(item.starts_at);
  const longDate = formatLongDate(item.starts_at);
  const hasActions =
    cta?.kind === "register" || cta?.kind === "unregister" || eventId || tournamentId || (cta?.kind === "external" && cta.url);

  return (
    <>
      {item.description && (
        <p className="whitespace-pre-line text-sm text-white/80">{item.description}</p>
      )}

      <div className="mt-4 rounded-2xl border border-white/10 bg-black/20 px-3">
        <Row label="Cuando">{longDate}{time ? ` · ${time}` : ""}</Row>
        {item.location_name && <Row label="Donde">{item.location_name}</Row>}
        {item.type === "event" && item.counts?.capacity_total > 0 && (
          <Row label="Cupo">
            {item.counts.occupied_total}/{item.counts.capacity_total}
          </Row>
        )}
        {item.type === "tournament_match" && item.tournament?.name && (
          <Row label="Torneo">{item.tournament.name}</Row>
        )}
      </div>

      {hasActions && (
        <SheetFooter>
          <div className="flex flex-col gap-2">
            {cta?.kind === "register" && (
              <button
                type="button"
                onClick={handleRegister}
                disabled={!!cta.disabled_reason}
                data-testid="calendar-item-register-btn"
                className={cn(
                  "min-h-[44px] rounded-xl px-4 py-3 text-base font-semibold",
                  cta.disabled_reason
                    ? "bg-white/5 text-white/50"
                    : "bg-emerald-500 text-black hover:bg-emerald-400",
                )}
              >
                {cta.label || "Anotarme"}
              </button>
            )}
            {canLeave && (dropPending || dropDenied) && (
              <div
                className="rounded-xl border border-white/10 bg-black/20 px-3 py-2.5"
                data-testid="calendar-item-drop-state"
              >
                <DropRequestStatus
                  request={drop.request}
                  busy={drops.busy}
                  onWithdraw={() => drops.withdraw(registrationId)}
                  onAskAgain={drop.needsApproval ? askDrop : undefined}
                />
                {dropPending && (
                  <p className="mt-1.5 text-xs text-white/50">
                    Hasta que un organizador la acepte, seguís anotado.
                  </p>
                )}
              </div>
            )}
            {cta?.kind === "unregister" && !hideLeave && (
              <button
                type="button"
                onClick={handleLeaveClick}
                data-testid="calendar-item-unregister-btn"
                className="min-h-[44px] rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-base font-semibold text-rose-200 hover:bg-rose-500/20"
              >
                {cta.label || "Cancelar mi lugar"}
              </button>
            )}
            {(eventId || tournamentId) && (
              <button
                type="button"
                onClick={() => handleNavigate(eventId ? `/?event_id=${eventId}` : `/tournaments/${tournamentId}`)}
                className="min-h-[44px] rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-base font-semibold text-white/80 hover:bg-white/10"
              >
                {eventId ? "Ver evento completo" : "Ver torneo"}
              </button>
            )}
            {cta?.kind === "external" && cta.url && (
              <button
                type="button"
                onClick={() => handleNavigate(cta.url)}
                className="min-h-[44px] rounded-xl border border-sky-400/30 bg-sky-500/10 px-4 py-3 text-base font-semibold text-sky-200 hover:bg-sky-500/20"
              >
                {cta.label || "Abrir"}
              </button>
            )}
          </div>
        </SheetFooter>
      )}

      {/* §7.2: bajarse afecta a otros (promueve a la espera), así que va con diálogo. */}
      <Dialog
        open={confirmOpen}
        title="¿Liberás tu lugar?"
        confirmLabel="Sí, liberar mi lugar"
        cancelLabel="Me quedo"
        busy={busy}
        onConfirm={handleUnregister}
        onCancel={() => setConfirmOpen(false)}
      >
        Si después querés volver, entrás al final.
      </Dialog>
      {drops.sheet}
    </>
  );
}
