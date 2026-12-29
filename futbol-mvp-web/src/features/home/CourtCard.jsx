// Cancha del Inicio (vista clásica). Cada jugador aparece una sola vez: foto, nombre y
// nivel. Tocarlo abre su ficha o, si se lo puede mover o quitar, un menú con todo: así el
// nombre no compite por el ancho con los controles.

import { Fragment, useRef, useState } from "react";
import { cn } from "../../design/cn.js";
import { BTN_SECONDARY } from "../../design/ui/buttons.js";
import { Menu } from "../../design/ui/overlay/index.js";
import { DropPendingChip, DropRequestStatus } from "../drops/DropParts.jsx";
import { dropStateOf, isDenied, isPending } from "../drops/dropRule.js";
import { firstName, hasPlayerCard } from "../match/matchLogic.js";
import { PLAYER_LEVEL_LABELS, initials } from "../playerCard/playerLabels.js";

// El aro de la foto y el texto del nivel van del mismo color: el texto explica el aro.
const LEVEL_STYLE = {
  INICIAL: { ring: "ring-2 ring-blue-400", text: "text-blue-200" },
  RECREATIVO: { ring: "ring-2 ring-emerald-400", text: "text-emerald-200" },
  COMPETITIVO: { ring: "ring-2 ring-amber-400", text: "text-amber-200" },
};

// Entran 4 por fila en un teléfono y 3 en uno muy angosto.
const GRID = "mt-4 grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-x-0.5 gap-y-3";
const NAME = "mt-1.5 line-clamp-3 break-words text-[13px] font-medium leading-tight tracking-tight";
const SUB = "mt-0.5 line-clamp-2 break-words text-[11px] leading-tight";

// Cada palabra pasa entera a la línea siguiente ("Agustín / Rodríguez / Paz"). Solo se corta,
// con guion, la que no entra ni sola en una línea.
function PlayerName({ name }) {
  return name.trim().split(/\s+/).map((word, i) => (
    <Fragment key={i}>
      {i > 0 && " "}
      <span className="inline-block max-w-full hyphens-auto break-words align-top">{word}</span>
    </Fragment>
  ));
}

function subtitleOf(player, viewerId) {
  if (player.type === "GUEST") {
    const host = player.created_by_user_id === viewerId ? "vos" : firstName(player.created_by_name) || "alguien";
    return { text: `invitado de ${host}`, className: "text-sky-200" };
  }
  if (player.type === "EXTERNAL") return { text: "sin cuenta", className: "text-white/60" };
  const label = PLAYER_LEVEL_LABELS[player.player_level];
  return label ? { text: label, className: LEVEL_STYLE[player.player_level]?.text || "text-white/60" } : null;
}

function PlayerTile({ player, isMe, viewerId, action, dropPending, draggable, onDragStart, onTap }) {
  const sub = subtitleOf(player, viewerId);
  const content = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "mx-auto grid h-14 w-14 place-items-center overflow-hidden rounded-full bg-white/10 text-sm font-semibold text-white",
          LEVEL_STYLE[player.player_level]?.ring || "ring-1 ring-white/20"
        )}
      >
        {player.avatar_url ? (
          <img src={player.avatar_url} alt="" draggable={false} className="h-full w-full object-cover" />
        ) : (
          initials(player.name)
        )}
      </span>
      <span className={cn(NAME, "w-full", isMe ? "text-emerald-300" : "text-white")}>{isMe ? "Vos" : <PlayerName name={player.name} />}</span>
      {sub && <span className={cn(SUB, "w-full", sub.className)}>{sub.text}</span>}
      {dropPending && (
        <span className="mt-1 block" data-testid={`player-drop-pending-${player.registration_id}`}>
          <DropPendingChip />
        </span>
      )}
    </>
  );
  const testId = `player-row-${player.registration_id}`;
  const className = "block w-full min-w-0 rounded-2xl pt-1 text-center";
  if (!action) return <div className={className} data-testid={testId}>{content}</div>;
  const detail = [sub?.text, dropPending && "pidió la baja"].filter(Boolean).join(", ");
  return (
    <button
      type="button"
      title={player.name}
      data-testid={testId}
      aria-haspopup={action === "menu" ? "menu" : "dialog"}
      aria-label={`${isMe ? "Vos" : player.name}${detail ? `, ${detail}` : ""}: ${action === "menu" ? "opciones" : "ver ficha"}`}
      draggable={draggable}
      onDragStart={onDragStart}
      onClick={(e) => onTap(e.currentTarget)}
      className={cn(className, "focus-ring transition-transform hover:bg-white/5 active:scale-95")}
    >
      {content}
    </button>
  );
}

// Todos los lugares libres en un solo casillero: el dibujo de diez círculos vacíos ocupaba
// más que los jugadores.
function FreeTile({ court, canPick, onPick }) {
  const content = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "mx-auto grid h-14 w-14 place-items-center rounded-full border-2 border-dashed text-base font-semibold tabular-nums",
          canPick ? "border-emerald-400/60 text-emerald-300" : "border-white/25 text-white/70"
        )}
      >
        +{court.available}
      </span>
      <span className={cn(NAME, "w-full", canPick ? "text-emerald-300" : "text-white/70")}>
        {court.available === 1 ? "libre" : "libres"}
      </span>
    </>
  );
  const className = "block w-full min-w-0 rounded-2xl pt-1 text-center";
  if (!canPick) return <div className={className}>{content}</div>;
  return (
    <button
      type="button"
      data-testid={`court-register-${court.court_id}`}
      aria-label={`${court.available} ${court.available === 1 ? "lugar libre" : "lugares libres"}: anotarme acá`}
      onClick={onPick}
      className={cn(className, "focus-ring transition-transform hover:bg-white/5 active:scale-95")}
    >
      {content}
    </button>
  );
}

export function SkeletonCourtCard() {
  return (
    <div className="rounded-3xl border border-white/10 bg-white/5 p-4">
      <div className="skeleton h-5 w-2/3 rounded-lg" />
      <div className="skeleton mt-3 h-1 w-full rounded-full" />
      <div className={GRID}>
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="pt-1">
            <div className="skeleton mx-auto h-14 w-14 rounded-full" />
            <div className="skeleton mx-auto mt-2 h-3 w-12 rounded" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function CourtCard({
  court, courts, busy, eventStatus, onRegisterSelf, onCancel, onMove, onPlayerClick,
  canManage, dragRef, viewerId, viewerRegistered, dropBusy, onAskDrop, onWithdrawDrop,
}) {
  const [dragOver, setDragOver] = useState(false);
  const [menuFor, setMenuFor] = useState(null); // el jugador con el menú abierto
  const anchorRef = useRef(null);

  const full = court.available <= 0;
  const pct = court.capacity > 0 ? Math.min(100, Math.round((court.occupied / court.capacity) * 100)) : 0;
  // Anotado en otra cancha o en la espera: el servidor lo rechaza, así que no se ofrece.
  const canPick = eventStatus === "OPEN" && court.is_open && !full && !viewerRegistered;
  const canEdit = canManage && eventStatus !== "FINALIZED";

  const isMe = (p) => !!viewerId && p.type === "USER" && p.user_id === viewerId;
  const isMyGuest = (p) => !!viewerId && p.type === "GUEST" && p.created_by_user_id === viewerId;
  // 0e: baja pedida (propia o de un invitado propio). Con la pedida PENDING no se ofrece
  // bajarse: se ve el estado y "Al final voy". Si ya no hace falta pedirla (regla apagada,
  // fuera de la ventana), vuelve: la baja libre retira la pedida (WITHDRAWN).
  const waitsForDrop = (p) => {
    if (!isMe(p) && !isMyGuest(p)) return false;
    const drop = dropStateOf(p);
    return drop.needsApproval && isPending(drop.request);
  };

  function menuItems(p) {
    const items = [];
    if (hasPlayerCard(p)) {
      items.push({ label: "Ver ficha", testId: "menu-player-card", onSelect: () => onPlayerClick(court.court_id, p) });
    }
    if (canEdit) {
      for (const to of courts) {
        if (to.court_id === court.court_id) continue;
        const reason = !to.is_open ? "Cerrada" : to.available <= 0 ? "Llena" : "";
        items.push({
          label: `Mover a ${to.name}`,
          hint: `${to.occupied}/${to.capacity}${reason ? ` · ${reason}` : ""}`,
          disabled: busy || !!reason,
          testId: `player-move-${to.court_id}`,
          onSelect: () => onMove(p.registration_id, to.court_id),
        });
      }
    }
    // Mi propia baja no va acá: tiene su botón abajo de los jugadores.
    if ((canEdit || isMyGuest(p)) && !isMe(p) && !waitsForDrop(p)) {
      items.push({
        label: "Quitar del partido",
        tone: "danger",
        disabled: busy,
        testId: `player-cancel-${p.registration_id}`,
        onSelect: () => onCancel(p, { court, isMe: false }),
      });
    }
    return items;
  }

  function handleDrop() {
    setDragOver(false);
    const drag = dragRef?.current;
    if (!drag) return;
    dragRef.current = null;
    if (drag.fromCourtId !== court.court_id) onMove(drag.regId, court.court_id);
  }

  const me = court.players.find(isMe);
  const mine = court.players
    .filter((p) => isMe(p) || isMyGuest(p))
    .map((p) => ({ player: p, drop: dropStateOf(p) }))
    .filter(({ drop }) => isPending(drop.request) || isDenied(drop.request));

  return (
    <article
      aria-label={court.name}
      data-testid={`court-card-${court.court_id}`}
      className={cn(
        "min-w-0 rounded-3xl border p-4 transition-colors",
        dragOver && canEdit ? "border-emerald-400/50 bg-emerald-400/5" : "border-white/10 bg-white/5"
      )}
      onDragOver={canEdit ? (e) => { e.preventDefault(); setDragOver(true); } : undefined}
      onDragLeave={canEdit ? () => setDragOver(false) : undefined}
      onDrop={canEdit ? handleDrop : undefined}
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 break-words text-lg font-semibold leading-snug text-white">{court.name}</h3>
        <span className={cn("shrink-0 text-base font-semibold leading-7 tabular-nums", full ? "text-amber-300" : "text-white/80")}>
          {court.occupied}/{court.capacity}
          <span className="sr-only"> anotados</span>
        </span>
      </div>
      {(!court.is_open || full) && (
        <p className="text-sm text-white/65">{!court.is_open ? "Cerrada" : "Completa"}</p>
      )}
      <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/10" aria-hidden="true">
        <div className={cn("h-full rounded-full transition-all duration-500", full ? "bg-amber-300" : "bg-emerald-400")} style={{ width: `${pct}%` }} />
      </div>

      <ul className={GRID}>
        {court.players.map((p) => {
          const items = menuItems(p);
          // Solo la ficha: se abre directo, sin un menú de una opción.
          const action = items.some((it) => it.testId !== "menu-player-card") ? "menu" : items.length ? "card" : null;
          return (
            <li key={p.registration_id} className="min-w-0">
              <PlayerTile
                player={p}
                isMe={isMe(p)}
                viewerId={viewerId}
                action={action}
                dropPending={!!p.drop_pending}
                draggable={canEdit && courts.length > 1}
                onDragStart={() => { if (dragRef) dragRef.current = { regId: p.registration_id, fromCourtId: court.court_id }; }}
                onTap={(el) => {
                  if (action === "card") {
                    onPlayerClick(court.court_id, p);
                    return;
                  }
                  anchorRef.current = el;
                  setMenuFor(p);
                }}
              />
            </li>
          );
        })}
        {court.is_open && court.available > 0 && (
          <li className="min-w-0">
            <FreeTile court={court} canPick={canPick} onPick={() => { navigator.vibrate?.(30); onRegisterSelf(court.court_id); }} />
          </li>
        )}
      </ul>

      {canPick && (
        <button
          type="button"
          data-testid={`court-register-cta-${court.court_id}`}
          onClick={() => { navigator.vibrate?.(30); onRegisterSelf(court.court_id); }}
          className={cn(BTN_SECONDARY, "mt-4 w-full border-emerald-400/50 text-emerald-200")}
        >
          Anotarme acá
        </button>
      )}

      {mine.map(({ player: p, drop }) => (
        <div key={p.registration_id} className="mt-4 border-t border-white/10 pt-3" data-testid={`player-drop-status-${p.registration_id}`}>
          <DropRequestStatus
            request={drop.request}
            guestName={isMe(p) ? undefined : firstName(p.name)}
            busy={busy || dropBusy}
            onWithdraw={() => onWithdrawDrop?.(p, isMe(p))}
            onAskAgain={drop.needsApproval ? () => onAskDrop?.(p, isMe(p)) : undefined}
          />
        </div>
      ))}

      {me && !waitsForDrop(me) && (
        <div className="mt-4 flex items-center justify-between gap-3 border-t border-white/10 pt-3">
          <p className="min-w-0 text-base font-semibold text-emerald-300">Estás anotado</p>
          <button
            type="button"
            disabled={busy}
            data-testid={`player-cancel-${me.registration_id}`}
            onClick={() => onCancel(me, { court, isMe: true })}
            className={cn(BTN_SECONDARY, "shrink-0")}
          >
            No puedo ir
          </button>
        </div>
      )}

      <Menu
        open={!!menuFor}
        onClose={() => setMenuFor(null)}
        anchorRef={anchorRef}
        title={menuFor?.name || ""}
        items={menuFor ? menuItems(menuFor) : []}
        testId="player-menu"
      />
    </article>
  );
}
