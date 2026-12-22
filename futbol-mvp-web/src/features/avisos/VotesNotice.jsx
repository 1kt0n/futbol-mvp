// Aviso de votos pendientes. Es el mismo en Partido, Avisos y Perfil.

import { Link } from "react-router-dom";
import { cn } from "../../design/cn.js";
import { BTN_SECONDARY } from "../../design/ui/buttons.js";

export default function VotesNotice({ count, to = "/ratings/pending-ui", className }) {
  if (!(count > 0)) return null;
  return (
    <section className={cn("flex items-center justify-between gap-3 rounded-2xl bg-amber-400/10 p-4", className)}>
      <p className="text-base text-amber-50">
        {count === 1 ? "Tenés 1 voto pendiente." : `Tenés ${count} votos pendientes.`}
      </p>
      <Link to={to} className={cn(BTN_SECONDARY, "shrink-0")}>Votar</Link>
    </section>
  );
}
