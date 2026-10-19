// Ficha del jugador: nivel, radar de atributos y puntaje (o por qué no se ve).
// La usan la Home (tocar un avatar) y la pantalla del partido /p/:id
// (?sheet=ficha-<registration_id>). Los datos llegan de usePlayerCards.

import { cn } from "../../design/cn.js";
import { Sheet } from "../../design/ui/overlay/index.js";
import AttributeRadar from "../../components/AttributeRadar.jsx";
import { PLAYER_LEVEL_LABELS, initials } from "./playerLabels.js";

// Indicador de "forma" (M2): tendencia reciente del jugador.
function FormArrow({ form }) {
  if (!form || form === "flat") return null;
  const up = form === "up";
  return (
    <span
      title={up ? "En alza" : "En baja"}
      className={cn(
        "text-xs font-bold",
        up ? "text-emerald-300" : "text-rose-300"
      )}
    >
      {up ? "▲" : "▼"}
    </span>
  );
}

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
      message = "Para ver perfiles de juego tenes que activar 'Participar del perfil de juego' en tu perfil.";
    } else if (cardData?.reason === "TARGET_OPT_OUT") {
      message = "Este jugador no participa del Perfil de Juego.";
    } else if (cardData?.reason === "GUEST" || isGuest) {
      message = "Invitado (sin perfil).";
    } else if (!loading && !error) {
      message = "Perfil no disponible en este momento.";
    }
  }

  const title = (
    <span className="flex items-center gap-3">
      {avatarUrl ? (
        <img src={avatarUrl} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover ring-2 ring-white/10" />
      ) : (
        <span aria-hidden="true" className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white/10 text-sm font-bold text-white">
          {initials(name)}
        </span>
      )}
      <span className="min-w-0 truncate">{name}</span>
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
    <Sheet open onClose={onClose} history={history} title={title} subtitle={subtitle} testId="player-card-sheet">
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
        <div className="space-y-3">
          <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-white/50">Perfil de juego</div>

            {/* Radar de atributos (M5) */}
            <div className="mt-2">
              <AttributeRadar profile={cardData?.attribute_profile} size={220} />
            </div>

            <div className="mt-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white/80">
              {cardData?.rating?.calibrating ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
                    En calibración
                  </span>
                  <span className="text-white/60">
                    {`${cardData?.rating?.votes ?? 0} de ${cardData?.rating?.min_voters ?? 3} votos`}
                  </span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-amber-200">
                    {`⭐ ${Number(cardData?.rating?.score ?? cardData?.rating?.avg ?? 0).toFixed(1)}`}
                  </span>
                  <FormArrow form={cardData?.rating?.form} />
                  <span className="text-white/60">
                    {`${cardData?.rating?.votes ?? 0} voto${(cardData?.rating?.votes ?? 0) === 1 ? "" : "s"}`}
                  </span>
                  {cardData?.rating?.suggested_level ? (
                    <span className="rounded-full border border-sky-400/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase text-sky-200">
                      {PLAYER_LEVEL_LABELS[cardData.rating.suggested_level] || cardData.rating.suggested_level}
                    </span>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {!loading && !error && !cardData?.participates && message ? (
        <div className="rounded-2xl border border-white/10 bg-black/20 p-4 text-sm text-white/70">
          {message}
        </div>
      ) : null}
    </Sheet>
  );
}
