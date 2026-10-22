// Flujo de "Pedir la baja" / "Al final voy" que comparten la Home, la pantalla del
// partido, el Calendario y la página del externo (rediseño UX 0e). Devuelve la hoja ya
// armada para montarla una vez en la pantalla. Es un Dialog de estado (no va en
// ?sheet=), como RemoveDialog y CourtFullDialog.
//
//   const drops = useDropFlow({ ui: "legacy", onChanged: reload });
//   drops.ask({ registrationId, startsAt, guestName });   // abre la hoja
//   drops.withdraw(registrationId, guestName);            // "Al final voy"
//   {drops.sheet}

import { useCallback, useState } from "react";
import { toast } from "../../design/ui/overlay";
import { requestDrop, withdrawDrop } from "./api.js";
import { RequestDropSheet } from "./DropParts.jsx";
import { useDropHours } from "./useDropHours.js";

export function useDropFlow({ ui, onChanged, hours: hoursOverride, request = requestDrop, withdraw: withdrawCall = withdrawDrop }) {
  const hours = useDropHours(hoursOverride);
  const [target, setTarget] = useState(null);
  const [busy, setBusy] = useState(false);

  const ask = useCallback((t) => setTarget(t), []);

  const confirm = async (reason) => {
    if (!target) return;
    setBusy(true);
    try {
      const result = await request(target.registrationId, reason, ui);
      setTarget(null);
      toast({
        title: "Listo, un organizador la va a ver.",
        text: target.guestName ? "Hasta entonces sigue anotado." : "Hasta entonces seguís anotado.",
      });
      await onChanged?.(result);
    } catch (e) {
      toast({ kind: "error", title: "No se pudo pedir la baja", text: e?.message });
      // Sin red, la hoja queda abierta (con el motivo) para reintentar. Si respondió el
      // server, puede ser un dato viejo (p. ej. ya no hace falta pedirla): se recarga.
      if (e?.status) {
        setTarget(null);
        await onChanged?.();
      }
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async (registrationId, guestName) => {
    setBusy(true);
    try {
      await withdrawCall(registrationId, ui);
      toast({ title: guestName ? `Listo, ${guestName} sigue anotado.` : "Listo, seguís anotado." });
      await onChanged?.();
    } catch (e) {
      toast({ kind: "error", title: "No se pudo retirar la baja", text: e?.message });
      await onChanged?.();
    } finally {
      setBusy(false);
    }
  };

  const sheet = (
    <RequestDropSheet
      open={Boolean(target)}
      startsAt={target?.startsAt}
      guestName={target?.guestName}
      hours={hours}
      busy={busy}
      onConfirm={confirm}
      onCancel={() => {
        if (!busy) setTarget(null);
      }}
    />
  );

  return { ask, withdraw, busy, sheet };
}
