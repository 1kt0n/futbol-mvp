// Perfil de juego de un jugador: puntaje y radar de atributos. Es el mismo bloque en
// la ficha (PlayerCardSheet) y en el Perfil propio.
//
// rating: lo que arma score_payload en el backend ({ votes, score, avg, calibrating,
// min_voters, voters, form, suggested_level }). profile: los 6 ejes del radar; null si no
// se pudieron cargar. level: el nivel que eligió el jugador.

import { cn } from "../../design/cn.js";
import AttributeRadar from "../../components/AttributeRadar.jsx";
import { PLAYER_LEVEL_LABELS } from "./playerLabels.js";

const votesLabel = (n) => `${n} voto${n === 1 ? "" : "s"}`;

// Indicador de "forma" (M2): tendencia reciente del jugador.
function FormTrend({ form }) {
  if (form !== "up" && form !== "down") return null;
  const up = form === "up";
  return (
    <span className={cn("text-sm font-semibold", up ? "text-emerald-300" : "text-rose-300")}>
      <span aria-hidden="true">{up ? "▲" : "▼"}</span> {up ? "En alza" : "En baja"}
    </span>
  );
}

function Score({ rating, level }) {
  const votes = rating.votes ?? 0;
  if (rating.calibrating) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="rounded-full bg-amber-400/15 px-2.5 py-1 text-xs font-semibold text-amber-200">En calibración</span>
        <span className="text-sm text-white/65">
          {`Votaron ${rating.voters ?? 0} de los ${rating.min_voters ?? 3} jugadores que hacen falta.`}
        </span>
      </div>
    );
  }
  // Solo cuando los votos dicen otra cosa que el nivel que eligió el jugador.
  const suggested = rating.suggested_level !== level && PLAYER_LEVEL_LABELS[rating.suggested_level];
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
      <div className="flex items-baseline gap-2">
        <span className="text-3xl font-semibold leading-none text-white">
          <span aria-hidden="true" className="mr-1.5 text-2xl text-amber-300">★</span>
          {Number(rating.score ?? rating.avg ?? 0).toFixed(1)}
        </span>
        <span className="text-sm text-white/65">{votesLabel(votes)}</span>
      </div>
      <FormTrend form={rating.form} />
      {suggested ? <p className="w-full text-sm text-white/65">Según los votos: {suggested}</p> : null}
    </div>
  );
}

export default function GameProfile({ rating, profile, level, emptyText = "Todavía no recibió votos." }) {
  if (!(rating?.votes > 0)) return <p className="text-sm text-white/65">{emptyText}</p>;
  const hasAttributes = (profile || []).some((axis) => Number(axis.value) > 0);
  return (
    <div className="space-y-4">
      <Score rating={rating} level={level} />
      {hasAttributes ? (
        <AttributeRadar profile={profile} />
      ) : (
        <p className="text-sm text-white/65">
          {profile === null ? "No pudimos cargar los atributos." : "Los votos no tienen atributos marcados."}
        </p>
      )}
    </div>
  );
}
