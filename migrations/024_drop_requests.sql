-- ============================================================
-- 024 · Bajas pedidas (rediseño UX, iteración 0e)
-- ============================================================
-- A menos de DROP_APPROVAL_HOURS del inicio, la baja propia (o de un invitado propio, o
-- de un externo con su link) no se ejecuta: queda pedida y el jugador sigue anotado hasta
-- que alguien con registrations.manage la acepta en Gestión. Ver docs/ux/iteracion-0e-plan.md.
--
-- Aditiva: una tabla nueva, no toca event_registrations. Se corre a mano en el SQL Editor de
-- Supabase ANTES de deployar el código (el código igual tolera que falte: sin la tabla, la
-- regla queda apagada). Las 021-023 están reservadas en docs/ux/rediseno-ux.md §8.4.
--
-- Estados:
--   PENDING    la pidió el jugador (o quien cargó al invitado, o el externo)
--   APPROVED   la aceptó un organizador en Gestión, o bajó al jugador directo
--   DENIED     la rechazó un organizador (se puede volver a pedir)
--   WITHDRAWN  el jugador dijo "Al final voy", o la baja terminó siendo libre
--   EXPIRED    el partido se finalizó con la pedida abierta, o la inscripción ya no estaba
-- ============================================================

CREATE TABLE IF NOT EXISTS public.event_drop_requests (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id             uuid NOT NULL REFERENCES public.events(id),
  registration_id      uuid NOT NULL REFERENCES public.event_registrations(id),
  requested_by_user_id uuid NULL REFERENCES public.users(id),   -- NULL: lo pidió un externo con su link
  reason               text NULL CHECK (char_length(reason) <= 200),
  status               varchar NOT NULL DEFAULT 'PENDING'
                       CHECK (status IN ('PENDING', 'APPROVED', 'DENIED', 'WITHDRAWN', 'EXPIRED')),
  created_at           timestamptz NOT NULL DEFAULT now(),
  resolved_at          timestamptz NULL,
  resolved_by_user_id  uuid NULL REFERENCES public.users(id),
  resolution_note      text NULL CHECK (char_length(resolution_note) <= 200)
);

-- Como events, event_registrations y users: RLS prendido y sin políticas. La API pública
-- de Supabase (anon/authenticated) no la ve; el backend se conecta como postgres (dueño,
-- BYPASSRLS) y no cambia nada.
ALTER TABLE public.event_drop_requests ENABLE ROW LEVEL SECURITY;

-- Una sola pendiente por inscripción (después de un rechazo se puede volver a pedir).
CREATE UNIQUE INDEX IF NOT EXISTS event_drop_requests_one_pending
  ON public.event_drop_requests (registration_id) WHERE status = 'PENDING';

-- Gestión lista las pendientes; /events/active marca las del partido.
CREATE INDEX IF NOT EXISTS event_drop_requests_pending_event
  ON public.event_drop_requests (event_id) WHERE status = 'PENDING';

-- La última pedida de cada inscripción (estado en la fila propia).
CREATE INDEX IF NOT EXISTS event_drop_requests_registration
  ON public.event_drop_requests (registration_id, created_at DESC);
