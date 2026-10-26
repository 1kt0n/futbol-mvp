# Plan — Iteración 0e (la baja cerca del partido la acepta un organizador)

## Contexto

Antes de la 0a, un jugador no podía darse de baja: recibía un 403. El organizador **usaba ese bloqueo como control**.
El jugador le pedía la baja y él le exigía conseguir reemplazo, o al menos se enteraba a tiempo de buscarlo. El
rediseño lo leyó como fricción ("Darse de baja está roto", `rediseno-ux.md` §2.2). La 0a lo abrió: desde el 17/10
cada uno se baja solo con un toque y la espera promueve sola. Ningún documento registraba ese acuerdo informal.

Datos de producción (consulta del 22/10, solo lectura, bajas desde el 1/10):

- **18 bajas en 5 días desde la 0a:** 13 propias (12 del jugador y 1 de un invitado propio) y 5 hechas por un admin.
  Antes eran 17 en dos semanas y media, todas pasando por un admin.
- **La espera nunca reemplazó a nadie:** en ningún partido de octubre hubo gente esperando (`en_espera = 0` siempre) y
  no hubo ningún `PROMOTE_WAITLIST` después de una baja. Cada baja deja un lugar vacío.
- **Martes 20/10, 20:00 (cancha de 15):** terminó 11/15. Hubo 4 bajas ese día (una 1 h antes) y nadie las cubrió.
- **Jueves 22/10, 19:00:** 36/40 con 14 bajas en la semana, 6 de ellas la misma mañana entre las 8 y las 11.
- **Cuándo se baja la gente:** las bajas que dejan huecos son del mismo día (8 a 11 h antes) o de la víspera (~24 h).
  Las de 3 a 5 días antes tienen tiempo de cubrirse.
- **En producción no hay freno ni aviso:** `matchScreen` está apagado, así que nadie ve "Liberar y avisar al grupo" de
  la 1a. La gente se baja desde la Home vieja ("No puedo ir") o el Calendario ("Cancelar mi lugar") sin avisar a nadie.

> **Estado (26/10):** en producción con el flag apagado. La 024 se corrió en Supabase (con RLS, `421d649`) y
> se pushearon `d74dafb..421d649`. Falta prender `DROP_APPROVAL_ENABLED` en Railway y avisar al grupo.
>
> **Desvíos del plan:**
> - **Pseudo-canchas:** la baja de "Suplentes" o "sala de espera" queda libre, siempre que el partido tenga canchas
>   reales (mismo criterio que `eligible_courts`). El plan la había dejado fuera de alcance, pero con
>   `is_pseudo_court` salía gratis.
> - **Regex de pseudo-canchas:** compara por palabra entera ("La Esperanza" o "Reservado" ya no cuentan como espera).
>   Toca también la asignación de la 1a.
> - **`DROP_APPROVAL_GRACE_MINUTES`** (10 por defecto) es configurable: los e2e locales corren con 0 para no esperar.
> - **Externo:** la página del externo muestra "Un organizador aceptó tu baja" (`drop_resolution` en el GET).
> - **Auto-finalizar** toma el evento con `FOR NO KEY UPDATE`: con `FOR UPDATE` se trababa con aceptar, rechazar o
>   retirar una pedida (lo encontró la revisión).
> - **Carga de `/config`:** las horas salen de `useDropHours`, que pide `/config` sin sesión. Así la página pública
>   del externo no pide `/me`.
>
> **Verificación:**
> - Backend: `tests/test_drop_requests_0e.py` 23/23 con base local, y todas las suites de `tests/` en verde (la 1a
>   suma los campos nuevos de `viewer.registration`).
> - Frontend: vitest 63/63, build OK, guarda de overlays OK y los mismos 8 errores viejos de ESLint.
> - `e2e/drop-requests.spec.ts`: pasa en la Home y en `/p/:id`, en Pixel 7 y en iPhone 14.
> - Regresión: overlays, a11y, `match`, eventos y torneos pasan en Chromium. En iPhone 14 también, con el
>   `@import` de Google Fonts fuera; con el `@import`, `main` sin la 0e falla igual.
> - Revisión independiente: 9 hallazgos confirmados, todos arreglados. Los principales fueron dos posibles bloqueos
>   cruzados (rechazar y auto-finalizar), el aviso de baja aceptada que reaparecía al re-anotarse, la pseudo-cancha
>   por prefijo y el Calendario con una pedida vieja.

**Decisiones del usuario (22/10):**

1. **La baja queda pendiente.** El jugador la pide (con motivo opcional) y **sigue anotado** hasta que un organizador
   la acepta. Al aceptarla se libera el lugar y, si hay espera, entra el primero.
2. **Aplica a menos de 48 h del inicio.** Antes de eso la baja sigue libre e inmediata, como hoy. El umbral es una
   variable de Railway.
3. **No hay salidas por cuenta propia:** ni "dejar a alguien en mi lugar" ni "ofrecer el lugar". Dentro de la ventana
   siempre resuelve un organizador.
4. **Aceptan quienes hoy pueden dar bajas:** el permiso `registrations.manage` (el rol `admin` lo tiene, `super_admin`
   es comodín). Las ven en Gestión con contador.

**Defaults sin consultar** (se dijeron en la conversación y el usuario no los objetó):

- **Siguen libres:**
  - salir de la lista de espera, que no libera lugar;
  - la baja dentro de los **10 minutos** de anotarse: el "Deshacer" de la 1a, y también "No puedo ir", "Cancelar mi
    lugar" y "Quitar" de la Home vieja, el Calendario y el link externo, que no mandan `intent`.
- **No cambia nada para quien ya puede bajar a otros:**
  - quien tiene `registrations.manage`, un capitán de esa cancha o un capitán legacy del evento;
  - para ellos también es inmediata su propia baja y la de los invitados que cargaron.
- Sacar a un invitado propio y la baja de un externo con link siguen la misma regla que la baja propia.

Métrica de éxito (medir 2 semanas después de prenderla):

- Ninguna `CANCEL_REGISTRATION` de una inscripción `CONFIRMED`, con `source` `self` o `guest_owner` y a menos de
  48 h, que no tenga `undo_window` ni `drop_approval_exempt` en la metadata.
- Al menos 90% de las bajas pedidas se resuelven antes del inicio.
- Menos lugares vacíos al inicio que el 20/10 (11/15) y el 22/10 (36/40).

La meta vieja de `bajas_propias_pct` (>50%, `estado.md` "Qué medir el 31/10") queda **reemplazada**: ahora se busca que
las bajas tardías pasen por un organizador.

## Backend

### B1 · Migración `migrations/024_drop_requests.sql` (aditiva, se corre a mano en Supabase ANTES del deploy)

Las migraciones 021 a 023 están reservadas en `rediseno-ux.md` §8.4 (`021_audit_indexes`, `022_ux_partido`,
`023_equipos_resultado`), así que esta toma la **024**. El molde es `migrations/013_pin_unlock.sql`
(`pin_unlock_requests`).

```sql
CREATE TABLE IF NOT EXISTS public.event_drop_requests (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id             uuid NOT NULL REFERENCES public.events(id),
  registration_id      uuid NOT NULL REFERENCES public.event_registrations(id),
  requested_by_user_id uuid NULL REFERENCES public.users(id),   -- NULL si lo pide un externo con su link
  reason               text NULL CHECK (char_length(reason) <= 200),
  status               varchar NOT NULL DEFAULT 'PENDING'
                       CHECK (status IN ('PENDING','APPROVED','DENIED','WITHDRAWN','EXPIRED')),
  created_at           timestamptz NOT NULL DEFAULT now(),
  resolved_at          timestamptz NULL,
  resolved_by_user_id  uuid NULL REFERENCES public.users(id),
  resolution_note      text NULL CHECK (char_length(resolution_note) <= 200)
);
-- Una sola pendiente por inscripción (después de un rechazo se puede volver a pedir).
CREATE UNIQUE INDEX IF NOT EXISTS event_drop_requests_one_pending
  ON public.event_drop_requests (registration_id) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS event_drop_requests_pending_event
  ON public.event_drop_requests (event_id) WHERE status = 'PENDING';
```

- **Por qué una tabla aparte** y no un estado nuevo en `event_registrations.status`:
  - la inscripción sigue `CONFIRMED`, así que ocupa el lugar y cuenta para equipos y votos;
  - no se tocan CHECKs o índices de producción que no están en `migrations/` (pasó con el NOT NULL de la 020).
- **Defensa si se pushea antes de correr la 024:**
  - los caminos calientes (`/events/active`, `/me/calendar`, `cancel_registration` y las dos finalizaciones) leen y
    escriben la tabla solo si existe;
  - se chequea una vez por proceso con `information_schema`, como ya hace `admin_events.py` (~:1100-1105);
  - sin la tabla, todo se comporta como con el flag apagado.

### B2 · Flags y `/config` — `app/settings.py`, `app/main.py` (`/config`, ~:133-151)

- `DROP_APPROVAL_ENABLED = _flag("DROP_APPROVAL_ENABLED")`. Está apagado por defecto, así que deployar no cambia nada.
- `DROP_APPROVAL_HOURS = _int("DROP_APPROVAL_HOURS", 48, minimum=1)`.
- `/config` suma `dropApprovalEnabled` y `dropApprovalHours`.
- **Rollback:** `DROP_APPROVAL_ENABLED=false` y tocar Deploy. Las pendientes quedan en la tabla y el admin las resuelve
  igual desde Gestión.

### B3 · La regla — `app/routers/events.py` (`cancel_registration` ~:1132, `can_cancel_registration` ~:124)

Función nueva `needs_drop_approval(conn, reg, source, starts_at, actor_user_id) -> bool`. Da True solo si se cumplen
todas estas condiciones:

- **Flag:** `DROP_APPROVAL_ENABLED` está prendido y la tabla existe.
- **Quién se baja:** `source in ('self', 'guest_owner')` **y** el actor no tiene ninguna exención.
  - Exenciones: `registrations.manage` (`_has_manage_permission`), capitán de `reg.court_id` (`_captain_court_ids`) o
    capitán legacy del evento (`_is_legacy_event_captain`).
  - El `source` solo no alcanza: `can_cancel_registration` (~:131-136) devuelve `self` y `guest_owner` **antes** de
    mirar el permiso y las capitanías. Un admin que se baja él mismo o saca a un invitado suyo llega como `self` o
    `guest_owner`.
  - **No reordenar** `can_cancel_registration`: su `source` alimenta las métricas.
  - Con exención, la baja es inmediata y el audit suma `metadata.drop_approval_exempt = 'admin' | 'captain' |
    'legacy_captain'`.
- **Estado:** `reg.status == 'CONFIRMED'`, porque salir de la espera sigue libre.
- **Ventana:** `now() >= starts_at - DROP_APPROVAL_HOURS`.
- **Gracia:** la inscripción tiene más de **10 minutos** (`reg.created_at`; hay que sumarlo al SELECT de
  `cancel_registration`, ~:1146).
  - Lo decide solo el server, con o sin `intent`. Re-anotarse por UPDATE ya pone `created_at = now()` (~:820-836), y un
    CONFIRMED no se puede re-anotar ni mover solo, así que la hora no se falsea.
  - `intent` queda solo para el audit.
  - Una baja que entra por la gracia lleva `metadata.undo_window = true`, puesto por el server.

Si da True, `cancel_registration` **no cancela** y responde **409** con
`JSONResponse(status_code=409, content={"detail": "<texto>", "code": "DROP_NEEDS_APPROVAL"})`:

- `detail` va en texto plano, porque los clientes viejos de la PWA lo muestran tal cual (`apiFetch`, App.jsx ~:86-124).
  El texto sirve sin la app nueva: "Faltan menos de {DROP_APPROVAL_HOURS} h para el partido: la baja la tiene que
  aceptar un organizador. Escribile para pedírsela." Es lo mismo que pasaba antes de la 0a.
- `code` lo lee la UI nueva para abrir la hoja "Pedir la baja". No va en un header: CORS (`main.py` ~:65-72) no
  expone headers propios, y en local y en e2e el front y la API están en orígenes distintos.

**Lo que se le expone al cliente.** La UI elige el diálogo correcto sin esperar el 409. Todo se calcula con el viewer
como actor y con las mismas exenciones y la misma gracia:

- **En `/events/active` (`viewer.registration`, ~:512-547) y en `/me/calendar`:**
  - `drop_needs_approval: bool`;
  - `drop_request: {id, status, reason, resolution_note, created_at} | null`. Es la última pedida de la inscripción
    **actual**: solo cuentan las que tienen `created_at >= reg.created_at`, porque re-anotarse reusa la fila (mismo
    criterio que `promoted_at`, ~:519-526). Se muestra solo si está PENDING o DENIED.
- **Resultado para quien ya no está anotado:** `viewer.drop_resolution: {status: 'APPROVED', guest_name?, resolved_at}
  | null`. Es la última pedida APPROVED del viewer en ese evento, mientras no esté finalizado, y sirve para mostrar "Tu
  baja fue aceptada". Sin esto, el jugador solo ve que desapareció de la lista.
- **Invitados propios:** lo mismo en cada fila de invitado, **solo cuando el viewer es quien lo cargó**. El motivo no
  se le muestra a nadie más.
- **Filas de jugadores:** `drop_pending: bool` en `courts[].players`, con un solo
  `SELECT registration_id … WHERE event_id = :id AND status = 'PENDING'`.
  - Se llena solo si el viewer tiene `registrations.manage`, es capitán de esa cancha o es capitán legacy. Para el
    resto va siempre `false`.
  - No lleva el motivo.

### B4 · Pedir, retirar y resolver — endpoints nuevos

Jugador (`app/routers/events.py`):

- `POST /registrations/{id}/drop-request` con `{reason?: str ≤200}`.
  - **Permiso:** `can_cancel_registration` tiene que dar `self` o `guest_owner`.
  - **Validaciones:**
    - la inscripción está `CONFIRMED` y el evento no está `FINALIZED`;
    - `needs_drop_approval` da True. Si da False, responde 400 "No hace falta pedirla: podés bajarte directamente".
      Esto cubre fuera de la ventana, la gracia y las exenciones.
  - **Idempotente:** si ya hay una PENDING de esa inscripción, la devuelve.
  - Toma `lock_event_occupancy` y audita `DROP_REQUESTED` (target = la inscripción, metadata `{source, reason?}`).
  - `rate_limit` por actor: 10 por hora, para cortar el ciclo pedir/retirar/pedir.
- `DELETE /registrations/{id}/drop-request` ("Al final voy"):
  - `UPDATE … SET status='WITHDRAWN' … WHERE registration_id = :id AND status = 'PENDING' RETURNING id`;
  - si no devuelve fila, 409 "Ya la resolvió un organizador";
  - audita `DROP_REQUEST_WITHDRAWN`.

Externo con link (`app/routers/events_public.py`):

- `POST` y `DELETE /public/participations/{token}/drop-request`, con la misma regla y `requested_by_user_id = NULL`.
- `GET /public/participations/{token}` (~:406) suma `drop_needs_approval` y `drop_request`.
- `POST /public/participations/{token}/cancel` (~:431):
  - aplica `needs_drop_approval` con `source='self'` y responde el mismo 409 con `code`;
  - si la baja es libre y había una PENDING, la pasa a `WITHDRAWN` en la misma transacción;
  - hoy ese endpoint **no mira el estado del evento**: de paso, que dé 400 si está `FINALIZED`, como el de miembros.

Admin (archivo nuevo `app/routers/admin_drop_requests.py`; molde: `admin_users.py` ~:444-548):

- `GET /admin/drop-requests?status=PENDING` con `require_permission("registrations.manage")`. Devuelve
  `{requests: [...]}`, como `/admin/unlock-requests`, porque el contador de Gestión lee `requests.length`.
  - **Campos:**
    - `id`, `reason`, `created_at`, `registration_type`;
    - el nombre del jugador (o del invitado y de quien lo cargó, o del externo);
    - `phone_e164` del jugador o de quien cargó al invitado;
    - del externo, su contacto **solo si** algún endpoint de admin ya lo descifra; si no, no hay botón "Hablarle";
    - `event_id`, `event_title`, `starts_at`, `started: bool`, `court_name`;
    - quién entra de la espera si se acepta (preview de `promote_first_waitlist` sin escribir).
  - **Filtro y orden:** solo pedidas de la inscripción actual (`created_at >= reg.created_at` y la inscripción
    `CONFIRMED`), con el partido más cercano primero.
- `POST /admin/drop-requests/{id}/approve` hace todo en **una transacción**:
  1. Toma `lock_event_occupancy`.
  2. `SELECT … FOR UPDATE` de la pedida. Si ya no está PENDING, 409 "Ya la resolvió otra persona".
  3. `SELECT … FOR UPDATE` de la inscripción. Si no está `CONFIRMED`, o si la pedida es anterior a `reg.created_at`
     (otra vida de la fila), la pedida pasa a `EXPIRED`, se audita `DROP_REQUEST_EXPIRED` y responde 409 "La
     inscripción ya no está activa". En ese caso no se cancela ni se promueve: hay que **devolver la respuesta, no
     lanzar la excepción**, para que el EXPIRED se commitee.
  4. Si el evento está `FINALIZED`, 409 "El partido ya se finalizó". La finalización ya la pasó a EXPIRED (B5).
  5. Cancela con la **misma lógica** que `cancel_registration`, a través de un helper `_do_cancel(conn, reg, actor,
     metadata)`. La validación del paso 3 la hace quien llama.
  6. Audita `CANCEL_REGISTRATION` con `metadata {reason:'manual_cancel', source:'drop_request', drop_request_id,
     requested_by}`.
  7. Llama a `promote_first_waitlist`, igual que la baja directa de un admin hoy.
  8. Pasa la pedida a `APPROVED` y audita `DROP_REQUEST_APPROVED`.
- `POST /admin/drop-requests/{id}/deny` con `{note?: str ≤200}`:
  - `UPDATE … WHERE id = :id AND status = 'PENDING' RETURNING`, y sin fila, 409;
  - audita `DROP_REQUEST_DENIED`.

### B5 · Cierres automáticos de pedidas

- **Finalizar:** `finalize_event` (`admin_events.py` ~:850) y `finalize_due_events` (`app/utils/auto_finalize.py`
  ~:26) pasan las PENDING de esos eventos a `EXPIRED` (`resolved_at = now()`, sin `resolved_by`) y auditan
  `DROP_REQUEST_EXPIRED`. El jugador queda como que fue. Antes de finalizar, el organizador puede bajar directo a quien
  no vino.
- **Toda cancelación que no sea la aceptación cierra la PENDING** de esa inscripción en la misma transacción:
  - baja directa de admin o capitán: `APPROVED` con `resolved_by = actor` y nota "baja directa";
  - baja propia libre (gracia, flag apagado, o el partido se movió más allá de la ventana): `WITHDRAWN`;
  - cancel del externo: lo mismo.
- **Mover de cancha:** la pedida sigue, porque apunta a la inscripción y no a la cancha.

### B6 · Auditoría y consultas

- **Backend:** `ACTION_CATEGORY` en `app/routers/admin_audit.py` (~:25) suma las acciones `DROP_*`. Si no, caen en
  "OTRO".
- **Frontend:** `audit/actionTemplates.jsx` suma los textos de `DROP_REQUESTED`, `DROP_REQUEST_APPROVED`,
  `DROP_REQUEST_DENIED`, `DROP_REQUEST_WITHDRAWN` y `DROP_REQUEST_EXPIRED`.
- **`docs/ux/consultas-comportamiento.sql`:**
  - consulta nueva **BAJAS-0E** que cuente:
    - pedidas, aceptadas (separando "en Gestión" de "baja directa"), rechazadas, retiradas y vencidas;
    - la mediana de horas hasta resolverse;
    - las bajas tardías que se escaparon. Solo de `CONFIRMED`: las salidas de la espera no cuentan, y sin
      `undo_window` ni `drop_approval_exempt`. Debería dar 0;
    - los lugares vacíos por partido;
  - SEGUIMIENTO actualizado: una baja aceptada cuenta como **propia pedida** (`source='drop_request'`) y no como "del
    admin". Hoy las consultas separan por `actor_user_id = r.user_id`, y una baja aceptada la ejecuta el admin.

## Frontend (`futbol-mvp-web/`)

Todo lo que flota usa las primitivas de `src/design/ui/overlay` (regla de la 0b; lo controla la guarda
`check-overlays`).

### Errores y la regla

- **Los dos `apiFetch` exponen `error.status` y `error.code = data?.code`:**
  - `App.jsx` (~:86-124): hoy hace un `throw new Error(msg)` pelado;
  - `calendar/api.js` (~:15-52): ya pone `status` y `detail`;
  - la pantalla del partido usa uno de estos dos (verificar en `features/match/api.js`).
- **Externo:** `ExternalParticipationPage.jsx` (~:58) usa `fetch` directo. Hay que leer `res.status` y `code` antes de
  mostrar el error genérico.
- **Helper `src/features/drops/dropRule.js`:**
  - `needsApproval(item)` usa `drop_needs_approval` del server. Si no viene, cae a `/config` (`dropApprovalEnabled`,
    `dropApprovalHours`) más `starts_at` y `created_at` (gracia de 10 min). El fallback no aplica a un viewer con
    `registrations.manage`;
  - `isDropNeedsApproval(err)` es `err.status === 409 && err.code === 'DROP_NEEDS_APPROVAL'`, sin comparar texto;
  - `hoursLabel()` arma "menos de {N} h" con `dropApprovalHours`: el "48" no va fijo en ningún texto.

### Hoja `RequestDropSheet` (Dialog)

Es el copy que el usuario eligió en la vista previa:

- título: "¿No podés ir el {día}?";
- texto: "Faltan menos de {N} h: tu baja la tiene que aceptar un organizador. Hasta entonces seguís anotado.";
- campo "Motivo (opcional)", de 200 caracteres;
- botones "Pedir la baja" y "Mejor me quedo";
- para un invitado: "¿{Invitado} no puede ir?" … "Pedir su baja";
- al terminar, toast: "Listo, un organizador la va a ver. Hasta entonces seguís anotado.".

Si cualquier baja recibe el 409 con `code`, se abre esta hoja.

### Estado en la fila propia (Home, `/p/:id`, Calendario y página del externo)

- **Pedida PENDING:** chip "Baja pedida", el motivo en gris y la acción "Al final voy", que retira la pedida.
- **Pedida DENIED:** "Tu baja no fue aceptada{: nota}. Seguís anotado.", con la opción de volver a pedirla.
- **`viewer.drop_resolution` APPROVED:** un aviso "Tu baja del {día} fue aceptada." (o "La baja de {Invitado}…") en la
  Home y en `/p/:id`, mientras el partido no se finalice.

### Puntos de entrada (todos los caminos de hoy)

1. **Home vieja `App.jsx`:**
   - "No puedo ir" (~:463) y "Quitar" de un invitado propio (~:955-975). Dentro de la ventana abren
     `RequestDropSheet` en vez de la confirmación de ~:1401-1440;
   - chip "Pidió la baja" en las filas con `drop_pending`, junto al "Quitar" que ya ve quien cumple `canManageCourt`
     (~:1075).
2. **Calendario `calendar/CalendarItemSheet.jsx`:** "Cancelar mi lugar" (~:66, :138, :163-174), con la misma lógica.
3. **`/p/:id` `features/match/MatchOverlays.jsx`:**
   - `LeaveDialog` (~:174-216): dentro de la ventana reemplaza la rama `late` ("Liberar y avisar al grupo"). El
     WhatsApp al grupo queda solo para la baja libre;
   - `RemoveDialog` (~:260, usado en `MatchPage.jsx` ~:604) para sacar a un invitado propio: misma regla;
   - chip "Pidió la baja" en el menú del jugador para quien puede bajarlo;
   - hoy esta pantalla está apagada en producción, pero tiene que quedar bien para cuando se prenda.
4. **Externo `ExternalParticipationPage.jsx`:** pedir y retirar la baja con su token, y ver el estado.

### Gestión › Bajas pedidas (`AdminPanel.jsx`)

Los moldes son `UnlockRequestsTab` (~:1375) y `AccountRequestsTab` (~:1513).

- Pestaña nueva en `ADMIN_TABS` (~:14-24) con `perm: "registrations.manage"`.
- `registrations.manage` se suma a `PANEL_PERMISSIONS` (`permissions/can.js` ~:24-34), igual que se hizo con
  `users.unlock`.
- **Una tarjeta por pedida:**
  - "{Nombre} · {Jue 22/10 19:00} · {Cancha}", el motivo y "hace 2 h";
  - "Ya empezó" cuando `started`.
- **Aceptar baja:** Dialog "¿Aceptás la baja de {Nombre}? Se libera su lugar en {Cancha}." y, si hay espera, "Entra
  {X} de la espera.".
- **Rechazar:** Dialog con nota opcional.
- **Hablarle:** abre `wa.me/{phone}?text=` con "Hola {nombre}, vi que pediste la baja del {día hora}. ¿Conseguiste a
  alguien que vaya en tu lugar?". Usa el patrón de "Avisar por WhatsApp" del desbloqueo (~:1532-1560).
- Sin pedidas: "No hay bajas pedidas.".

### Contador de Gestión (`shell/AppShell.jsx` ~:108-131)

- Suma `count("/admin/drop-requests")` cuando `can("registrations.manage")`.
- La condición que muestra el número incluye ese permiso.
- Al aceptar o rechazar se dispara `AVISOS_CHANGED_EVENT`.

### `/config`

Se leen `dropApprovalEnabled` y `dropApprovalHours` donde ya se leen los otros flags.

## Tests y verificación

### `tests/test_drop_requests_0e.py`

Molde: `tests/test_quick_repeat_0d.py`, con base local opcional.

- **Con el flag apagado o sin la tabla:** la baja propia a menos de 48 h es inmediata, como hoy.
- **Con el flag prendido:**
  - baja propia o de invitado propio a más de 48 h: inmediata;
  - a menos de 48 h: 409 con `code: 'DROP_NEEDS_APPROVAL'` en el cuerpo, y la inscripción sigue `CONFIRMED`;
  - salir de la espera: libre.
- **Exenciones:**
  - admin, capitán de esa cancha y capitán legacy son libres al bajar a otros;
  - también a menos de 48 h, al bajarse ellos mismos y al quitar a un invitado que cargaron;
  - el audit lleva `drop_approval_exempt`, y `/events/active` les da `drop_needs_approval: false`.
- **Gracia:**
  - dentro de los 10 minutos es libre con o sin `intent`, desde la Home, el Calendario, el externo y `guest_owner`, y
    queda `undo_window: true`;
  - `intent=undo` en una inscripción de más de 10 minutos da 409.
- **Pedir:** crea una PENDING, es idempotente, da 400 fuera de la ventana y para un admin, y respeta el rate limit.
- **Retirar:** pasa a WITHDRAWN; si ya la resolvieron, 409.
- **Aceptar:**
  - cancela, promueve la espera, audita `source='drop_request'` y pasa a APPROVED;
  - si dos admins aceptan a la vez, el segundo recibe 409;
  - sobre una inscripción ya CANCELLED: 409, queda EXPIRED (persistido) y no se duplica el CANCEL_REGISTRATION.
- **Rechazar:** pasa a DENIED y después se puede volver a pedir.
- **Rechazos viejos que no reaparecen:**
  - rechazo → baja directa del admin → el jugador se re-anota (misma fila) → `drop_request: null`;
  - lo mismo con una baja libre con el flag apagado.
- **Finalizar** (a mano y automático): pasa a EXPIRED.
- **Baja directa del admin** con una pedida abierta: pasa a APPROVED.
- **Externo con token:**
  - misma regla, y el GET expone la pedida;
  - el cancel libre cierra la PENDING;
  - con el evento FINALIZED, 400.
- **`/events/active` y `/me/calendar`:**
  - exponen `drop_needs_approval`, `drop_request` y `drop_resolution` (APPROVED);
  - `drop_pending` llega solo a admins y capitanes;
  - el motivo de un invitado ajeno no aparece.
- **Permisos:** sin `registrations.manage` no lista, no acepta y no rechaza (403).

### Frontend

- `npm run lint`: la guarda de overlays tiene que dar OK, con los 8 errores viejos de ESLint.
- Build y vitest, con tests de `dropRule.js`: ventana, borde de N h, gracia de 10 min, exención y `isDropNeedsApproval`.
- `e2e/overlays.spec.ts`: sumar `RequestDropSheet` y los diálogos Aceptar y Rechazar a la tabla de casos (regla 0b:
  CTA visible en Pixel 7 y iPhone 14).
- Un flujo e2e corto: el jugador pide la baja, aparece en Gestión con el contador, el admin la acepta, se libera el
  lugar y el jugador ve "Tu baja fue aceptada".

### Verificación y revisión

- **Local, con Postgres temporal y uvicorn** (ver "Cómo seguir trabajando" en `estado.md`): probar los 4 puntos de
  entrada a mano en un viewport de teléfono, con el flag prendido y apagado, y la API **sin** la tabla.
- **Revisión independiente del diff** antes de commitear: workflow con verificación por hallazgo.

## Fuera de alcance (anotado para después)

- **Canchas de suplentes o de espera armadas como cancha:** bajarse de ahí no libera un lugar real, pero hoy entra en
  la regla. Si molesta, se exime con un atributo de la cancha.
- **Aviso a quien entra desde la espera:** no hay avisos dirigidos. Van con la iteración 2 (`022_ux_partido`).
- **Aceptar después del inicio:** promueve a alguien de la espera igual que la baja directa de un admin hoy. No se
  cambia ahora.

## Lo que hace el usuario (va en el resumen final)

1. Correr `migrations/024_drop_requests.sql` en el SQL Editor de Supabase **antes** del deploy.
2. Pushear a `main`. Con el flag apagado no cambia nada para la gente; se verifica `/config` y el bundle.
3. En Railway (servicio futbol-mvp): `DROP_APPROVAL_ENABLED=true` (y, si hace falta, `DROP_APPROVAL_HOURS`), y tocar
   **Deploy** en el banner "Apply N changes". Verificar `/config`.
4. Avisar al grupo. Borrador: "Desde hoy, si faltan menos de 48 h para el partido, la baja se pide en la app y la
   acepta un organizador. Hasta que la acepten seguís anotado. Si te surge algo, pedila lo antes posible."
5. Revisar Gestión › Bajas pedidas antes de cada partido.
