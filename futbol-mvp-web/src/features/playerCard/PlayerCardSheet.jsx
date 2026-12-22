// Ficha del jugador: nivel, radar de atributos y puntaje (o por qué no se ve).
// La usan la Home (tocar un avatar) y la pantalla del partido /p/:id
// (?sheet=ficha-<registration_id>). Los datos llegan de usePlayerCards.

import { cn } from "../../design/cn.js";
import { Sheet } from "../../design/ui/overlay/index.js";
import GameProfile from "./GameProfile.jsx";
import { PLAYER_LEVEL_LABELS, initials } from "./playerLabels.js";

// Chip que identifica a un invitado con quien lo anotó.
// El problema que resuelve: sin esto un invitado es solo un nombre suelto y nadie
// sabe de quién viene.
export function InvitedByChip({ name, className, ...rest }) {
  return (
    <span
      {...rest}
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-full border border-sky-400/25 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-200",
        className
      )}
      title={name ? `Invitado de ${name}` : "Invitado"}
    >
      <span className="shrink-0 opacity-60">Invitado de</span>
      <span className="truncate">{name || "alguien sin registrar"}</span>
    </span>
  );
}

/**
 * selectedPlayer: el jugador tocado ({type, name, player_level, avatar_url,
 * created_by_name}); cardData: su card del endpoint (null mientras carga o si no vino).
 * history: el de useSheetParam, para que el atrás la cierre (la Home no lo pasa).
 */
export function PlayerCardSheet({ open, onClose, history, loading, error, selectedPlayer, cardData }) {
  if (!open) return null;
  const name = cardData?.full_name || cardData?.guest_name || selectedPlayer?.name || "Jugador";
  const avatarUrl = selectedPlayer?.avatar_url || null;
  const isGuest = (cardData?.subject_type || selectedPlayer?.type) === "GUEST";
  const level = cardData?.player_level || selectedPlayer?.player_level || null;

  let message = "";
  if (!cardData?.participates) {
    if (cardData?.reason === "VIEWER_OPT_OUT") {
      message = "Para ver perfiles de juego, activá “Participar del ranking” en tu perfil.";
    } else if (cardData?.reason === "TARGET_OPT_OUT") {
      message = "Este jugador no participa del Perfil de Juego.";
    } else if (cardData?.reason === "GUEST" || isGuest) {
      message = "Invitado (sin perfil).";
    } else if (!loading && !error) {
      message = "Perfil no disponible en este momento.";
    }
  }

  const avatar = avatarUrl ? (
    <img src={avatarUrl} alt="" className="h-14 w-14 shrink-0 rounded-full object-cover ring-2 ring-white/10" />
  ) : (
    <span aria-hidden="true" className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-white/10 text-base font-bold text-white">
      {initials(name)}
    </span>
  );
  const subtitle = isGuest ? (
    <InvitedByChip
      name={cardData?.invited_by_name || selectedPlayer?.created_by_name}
      className="text-[11px]"
      data-testid="player-card-invited-by"
    />
  ) : level ? (
    <span className={cn(
      "inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold",
      level === "COMPETITIVO" ? "border-amber-400/30 bg-amber-400/10 text-amber-200" :
      level === "RECREATIVO"  ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200" :
                                "border-blue-400/30 bg-blue-400/10 text-blue-200"
    )}>
      {PLAYER_LEVEL_LABELS[level] || level}
    </span>
  ) : null;

  return (
    <Sheet open onClose={onClose} history={history} media={avatar} title={name} subtitle={subtitle} testId="player-card-sheet">
      {loading ? (
        <div className="space-y-2">
          <div className="skeleton h-4 w-3/4 rounded-lg" />
          <div className="skeleton h-4 w-1/2 rounded-lg" />
          <div className="skeleton h-16 w-full rounded-2xl" />
        </div>
      ) : null}

      {error ? (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-100">
          {error}
        </div>
      ) : null}

      {!loading && !error && cardData?.participates ? (
        <section className="border-t border-white/10 pt-4">
          <h3 className="mb-3 text-sm font-semibold text-white/65">Perfil de juego</h3>
          <GameProfile rating={cardData.rating} profile={cardData.attribute_profile} level={level} />
        </section>
      ) : null}

      {!loading && !error && !cardData?.participates && message ? (
        <div className="rounded-2xl border border-white/10 bg-black/20 p-4 text-sm text-white/70">
          {message}
        </div>
      ) : null}
    </Sheet>
  );
}
