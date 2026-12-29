# Estado del rediseño UX

> Última actualización: **29/12/2026**. Este archivo es el punto de partida para retomar: qué está en producción, cómo se verificó, qué medir y qué sigue. El diseño completo está en [`rediseno-ux.md`](rediseno-ux.md); los datos de producción, en su sección 9.

Prototipo clickeable (privado, se comparte desde su menú *Share*): https://claude.ai/artifact/RwnySzAF5dwFW1i3vFZDky

## Resumen

- **En producción:** 0a (bajas propias, espera, menús), migración 020, 0c (finalizar solo, prendido a 240 min), barra inferior (1b, adelantada), 0d (Repetir por franja) y 0b (hojas, diálogos, menús y avisos en una sola primitiva, desde el 18/10).
- **Deployada y apagada:** 1a (pantalla del partido `/p/:id`, "Me anoto" de un toque), en producción desde el 19/10 (`609e836`) detrás de dos flags apagados: la gente todavía no la ve. Ver "1a" abajo.
- **Deployadas detrás de los flags de la 1a (26/10):** las fichas de jugador con puntaje también en `/p/:id`. Ver "1a · fichas en `/p/:id`" abajo.
- **En producción y prendida:** **0e**, la baja cerca del partido la acepta un organizador. Verificado en `/config` el 26/12: `dropApprovalEnabled: true`, 48 h. Ver "0e" abajo.
- **En producción desde el 26/12 (PR #1, `ded1203`):** revisión visual de Gestión, Perfil, fichas, Calendario y Votos, y dos arreglos que dejaban el Perfil de juego vacío. Ver "Revisión visual" abajo.
- **En la rama `claude/confident-feynman-8bzh2m`, sin deployar (29/12):** la pantalla Partido rehecha. Ver "Partido (vista clásica)" abajo.
- **Lo próximo del plan:** prender los flags de la 1a (primero admins, después todos) → 2 (ciclo semanal) → 3b-1 (Claro y Oscuro a mano). Probar la 0b y la 1a en un iPhone real.
- **Medición:** el **31/10** correr la consulta `SEGUIMIENTO` de [`consultas-comportamiento.sql`](consultas-comportamiento.sql) y comparar contra las metas de abajo.

## Qué está en producción

| Iteración | Qué cambia para la gente | Commits en `main` | Configuración |
|---|---|---|---|
| **0a** · Arreglos urgentes | Cada jugador se baja solo y la espera promueve sola; las canchas llenas ya no se cierran; menús y hojas en su lugar (`.page-enter` solo con opacidad, `viewport-fit=cover`, inputs de 16 px); el inicio abre el próximo partido; cerrar sesión en Perfil | `32de448`, `bbec990` | `AUTO_CLOSE_ON_FULL` sin setear (= apagado). Rollback: `AUTO_CLOSE_ON_FULL=true` |
| **020** · Auditoría sin actor | Las altas y bajas de externos y el desbloqueo de eventos con clave dejan de dar 500 | `f06113b` | Migración corrida a mano en Supabase; `scripts/reopen_auto_closed.sql` también |
| **0c** · Finalizar solo | El partido se finaliza solo 4 h después del inicio y abre los votos; las canchas quedan en orden estable; sumar una cancha mete gente de la espera | `537c52e` | `AUTO_FINALIZE_ENABLED=true`, `AUTO_FINALIZE_AFTER_MINUTES=240` (servicio futbol-mvp en Railway) |
| **1b** · Barra inferior | Partido · Calendario · Avisos · Gestión (admins) · Perfil, con contadores; pantalla Avisos nueva; el header del inicio queda limpio | `295fe82` | — |
| **0d** · Repetir por franja | En el Panel, "Repetir para el <día>" copia el partido de la misma franja con un mini-formulario (fecha, canchas, cupo) y deja listo el mensaje para WhatsApp. Si ya hay un partido a esa hora en ese lugar, avisa en vez de duplicarlo | `3e53d6d` (merge `a8cc6df`), arreglos de la revisión `5dd4407` | El acceso con link o clave se copia solo con `events.manage` y `EVENT_ACCESS_ENABLED` prendido |
| Permisos | Quien solo puede desbloquear PINs también entra al Panel y ve Gestión | `87d9c4e` | — |
| **0b** · Hojas y menús | Todas las hojas, diálogos, menús y avisos salen de una sola pieza (`src/design/ui/overlay`). El botón principal queda siempre a la vista (footer fijo con safe-area, alto en `dvh`, sube con el teclado). Los formularios ya no se borran al tocar el fondo: con cambios, Esc o la cruz preguntan "¿Descartás los cambios?". El fondo no scrollea detrás, Esc cierra solo la de arriba y el foco vuelve al botón que la abrió (también en Safari). Los avisos ("Cancha creada", errores) van encima de la barra inferior, o arriba si hay una hoja abierta. Los `confirm`/`prompt`/`alert` del navegador pasan a diálogos propios | `334e232`, docs `4e82fe3` | — (solo frontend). Rollback: revert del commit |
| Torneos accesible + e2e | En la pantalla de Torneos del Panel, el lector de pantalla anuncia las pestañas y el nombre de cada campo. Vuelven a pasar los e2e de a11y, eventos y torneos. `client_ip` documenta que depende de que Railway descarte el `X-Forwarded-For` del cliente | merge `2ca422f` (`734b6a6`, `c6e7b81`), arreglos de la revisión `071ed0d` | — |
| Documentación | Diseño, datos de producción, decisión de 240 min, este estado | `7826950`, `5f90294`, `b1ff17f` | — |

## 1a (deployada el 19/10 con los flags apagados)

**Qué cambia para la gente** (con los flags prendidos):
- La pestaña Partido abre `/p/:id`: el link de WhatsApp lleva ahí y el login vuelve al partido.
- **Me anoto** en un toque: la cancha la asigna el servidor (sin pseudo-canchas). Si está lleno, va a la espera con su puesto. El toast trae Deshacer.
- "Libre · Anotarme acá" elige cancha. Si justo se llenó, ofrece otra o la espera.
- **No puedo ir** dice quién entra. A menos de 24 h, **Liberar y avisar al grupo** abre WhatsApp con el mensaje.
- Compartir con los lugares por cancha y la hoja de invitados.
- Quien organiza ve "Compartir · Faltan N" y puede quitar jugadores. Para mover hay que ir a `⋯` › Vista clásica.
- El atrás de Android cierra la hoja y pregunta si hay algo escrito; se puede deslizar para cerrar. En escritorio, el `⋯` es un menú anclado.

**Commits:** `609e836` (código y tests) y `8ee4716` (docs), pusheados el 19/10 (`f85d5cb..8ee4716`).

**Verificación del deploy (19/10):**
- Railway publicó en ~70 s el bundle `index-DBb7xZ0Y.js` (antes `index-BHU_YMS9.js`). Trae "Me anoto", "Libre · Anotarme acá", "Liberar y avisar al grupo" y `X-UI-Source`.
- `/config`: `matchScreen:"off"` y `oneTapRegisterEnabled:false`; el resto sin cambios (`autoCloseOnFull:false`, `guestLimitPerUser:5`, `autoFinalizeEnabled:true`, `autoFinalizeAfterMinutes:240`).
- `/health`, `/`, `/admin`, `/calendar`, `/avisos`, `/profile` y `/p/<id>` responden 200.
- `/events/active?event_id=abc` da 422 (antes 500).
- El front llama a la API en el mismo origen, así que el header nuevo no agrega preflight.

**Configuración:**
- `MATCH_SCREEN_ENABLED=off|admins|all` y `ONE_TAP_REGISTER_ENABLED`, los dos apagados por default.
- Sin migración. Con los flags apagados la app se ve igual que hoy, y `/p/:id` redirige a `/?event_id=`.

**Verificación:**
- Backend: 20 tests de la 1a, incluidas las carreras, y la regresión en verde.
- Front: vitest 51/51.
- e2e: `e2e:match` 16/16 y `e2e:overlays` 20/20 en Pixel 7 + iPhone 14; `events-flow` también con los flags prendidos.
- Navegador a 375 px con jugador y admin de prueba.
- Una revisión independiente: 10 hallazgos, arreglados.
- Detalle en [`iteracion-1a-plan.md`](iteracion-1a-plan.md).

### 1a · fichas en `/p/:id` (19/10, en local, sin pushear)

**Qué cambia** (con la pantalla del partido prendida):
- Tocar a un jugador de una cancha abre su ficha (nivel, radar y puntaje) en una hoja con `?sheet=ficha-<registration_id>`. El atrás la cierra, y se puede deslizar.
- Quien puede sacarlo (organizador, capitán de esa cancha o quien lo invitó) ve primero el menú: **Ver ficha** · Quitar del partido.
- Los externos y la lista de espera no tienen ficha.
- **La Home no cambia:** la ficha salió a `src/features/playerCard/` y se ve igual (mismo HTML, verificado).

**Commits:** `8920910` (código y tests) y los docs. Plan, desvíos y verificación en [`iteracion-1a-fichas-plan.md`](iteracion-1a-fichas-plan.md).

**Verificación:**
- vitest 57/57; lint sin errores nuevos; build OK.
- `e2e:match` 18/18 y `e2e:overlays` 20/20 en Pixel 7 + iPhone 14.
- Navegador a 375 px.
- Una revisión independiente: 1 bug (la ficha de quien entró después de cargar la cancha decía "Perfil no disponible") y 2 menores, arreglados.

**Para publicarla:** push. No hay flag propio ni migración: se ve donde ya se ve `/p/:id`.

**Para prenderla** (detalle en el plan, "Cómo prenderlo"):
1. ~~Push.~~ Hecho: `/config` da `matchScreen:"off"`.
2. En Railway (servicio futbol-mvp): `MATCH_SCREEN_ENABLED=admins` + `ONE_TAP_REGISTER_ENABLED=true` → **Deploy** en el banner "Apply 2 changes". Probar en el teléfono:
   - "Me anoto" con Deshacer;
   - "No puedo ir";
   - Compartir;
   - el atrás de Android con una hoja;
   - deslizar para cerrar.
3. `MATCH_SCREEN_ENABLED=all`.
4. Una semana después, medir con la consulta `PARTIDO` de `consultas-comportamiento.sql`.

## 0e · La baja cerca del partido la acepta un organizador (deployada el 26/10 con el flag apagado)

**Por qué:** antes de la 0a, el 403 de la baja propia era el control del organizador: el jugador le pedía la baja y
él le exigía buscar reemplazo. Desde el 17/10 hubo 18 bajas en 5 días, y la espera (vacía en todo octubre) no cubrió
ninguna. El martes 20/10 terminó 11/15. Plan, decisiones y desvíos: [`iteracion-0e-plan.md`](iteracion-0e-plan.md).

**Qué cambia para la gente** (con `DROP_APPROVAL_ENABLED=true`):
- **A menos de 48 h del inicio**, "No puedo ir", "Cancelar mi lugar" y "Quitar" a un invitado propio abren
  "¿No podés ir el jueves?" con motivo opcional. La baja queda **pedida** y la persona **sigue anotada** hasta que
  un organizador la acepta. La fila muestra "Baja pedida" y la acción "Al final voy". Pasa en la Home, el
  Calendario, `/p/:id` y el link del externo.
- **Siguen libres:** salir de la espera, los primeros 10 minutos después de anotarse, "Suplentes" (si hay canchas
  reales), y admins y capitanes.
- **Gestión › Bajas** (`registrations.manage`, con contador en la barra): Aceptar (libera el lugar y entra el
  primero de la espera), Rechazar con nota, y Hablarle por WhatsApp. En la lista del partido, quien organiza ve el
  chip "Pidió la baja", y bajar directo a esa persona también acepta la pedida.
- **Al jugador:** ve "Tu baja del jueves fue aceptada" o "Tu baja no fue aceptada: <nota>". Si el partido se
  finaliza sin respuesta, la pedida vence y queda como que fue.

**Commits:** `d74dafb` (código y tests), `e2b4a97` (docs), `421d649` (la 024 prende RLS). Pusheados el 26/10
(`d502bd4..421d649`).

**Verificación del 26/10 (producción):**
- La 024 se corrió en el SQL Editor de Supabase: `event_drop_requests` existe con RLS prendido (como `events` y
  `users`), 10 columnas, 4 índices y 0 filas.
  - Supabase avisó que la tabla quedaba sin RLS. Por eso la 024 ahora lo prende: la app entra como `postgres`
    (dueño, BYPASSRLS), así que no cambia nada.
- Railway publicó en ~1 minuto. `/config` trae `dropApprovalEnabled: false` y `dropApprovalHours: 48`.
- El bundle `index-aqpW3MI2.js` trae la hoja, la pestaña Bajas y el 409, y las pantallas responden 200.

**Para prenderla:**
1. ~~Correr la 024 en Supabase~~ (hecho el 26/10).
2. ~~Push a `main`~~ (hecho el 26/10).
3. En Railway: `DROP_APPROVAL_ENABLED=true` y **Deploy**. Verificar en `/config` que `dropApprovalEnabled` sea `true`.
4. Avisar al grupo (borrador en el plan).

**Medir** 2 semanas después de prenderla, con `BAJAS-0E` de [`consultas-comportamiento.sql`](consultas-comportamiento.sql):
- `escapadas` = 0;
- `resueltas_antes_pct` ≥ 90%;
- menos huecos por partido que el 20/10 (11/15) y el 22/10 (36/40).

## Partido (vista clásica), 29/12, sin deployar

A partir de dos capturas de un iPhone del organizador. Solo frontend, sin migraciones ni flags. Es la pantalla que ve
todo el mundo mientras `MATCH_SCREEN_ENABLED` siga en `off`.

**Qué fallaba:** cada jugador salía dos veces (foto sin nombre, y una fila donde el nombre competía con el nivel, el
select "Mover…" y la cruz), así que a 393 px los nombres quedaban en "S…" o "Car…". Las canchas iban en un carrusel que
las estiraba a todas al alto de la más larga.

**Qué cambia en pantalla:**
- **Un jugador, un lugar** (`src/features/home/CourtCard.jsx`): foto con el aro del nivel, nombre entero y nivel. Tocarlo
  abre "Ver ficha", "Mover a <cancha>" (con su cupo, y deshabilitada si está llena o cerrada) y "Quitar del partido".
  Quien no organiza va directo a la ficha. En escritorio se sigue pudiendo arrastrar.
- **Las canchas van una debajo de la otra**, cada una con su alto. Los lugares libres son un solo casillero "+N libres".
- **"Estás anotado · No puedo ir"** va al pie de la cancha propia. Con un lugar tomado ya no se ofrece anotarse en otra
  cancha: el servidor lo rechazaba con 409.
- Encabezado en una fila, y selector de partidos solo si hay más de uno.
- **Gestión › Auditoría, Notificaciones y Torneos:** botones de 40 px o más, tildes, y cada campo con su etiqueta.

**Verificación:** `e2e/home-courts.spec.ts` (nuevo) falla si un nombre se corta o una cancha se estira. Capturas a 320,
393 y 1280 px con nombres largos, como jugador y como organizador, y a 393 px en WebKitGTK. Falta verla en un iPhone real.

## Revisión visual (22/12, en producción desde el 26/12)

A partir de capturas de un iPhone del organizador. Sin migraciones ni flags.

**Dos bugs del Perfil de juego** (también en `main`):
- `GET /events/{id}/player-cards` calculaba el puntaje completo y el radar, pero `PlayerCardsResponse` no declaraba
  esos campos y FastAPI los descartaba: todas las fichas decían "Todavía no hay atributos suficientes".
- `GET /users/{id}/ratings/attributes` daba 500 siempre (faltaba importar `attribute_profile`) y se llevaba puesto el
  puntaje del Perfil propio.
- Al deployar, la ficha pasa del promedio crudo al `score` (bayesiano, con más peso a lo reciente): el número puede
  cambiar un poco. Aparecen también "En calibración", la tendencia y el nivel sugerido.

**Qué cambia en pantalla:**
- **Un solo fondo** (`.app-page`, `--app-bg`): había tres, y el del `body` se veía como franjas azules contra la barra
  de estado y la barra inferior. Las páginas públicas conservan el suyo.
- **Gestión › Eventos:** los eventos son filas con su fecha, del más cercano al más lejano, y abre en el que se juega o
  el próximo (antes, en el más lejano). Los jugados van plegados. Las acciones del evento pasaron a su detalle, y elegir
  uno baja hasta ahí. Verde solo para la acción principal, rojo solo para lo destructivo. Sin "← Volver": está la barra
  inferior. En cada cancha, "Ver N más" muestra a todos los anotados.
- **Gestión › Acceso y compartir:** sin caja; "Con enlace + clave" no aparece si las claves están apagadas; "Guardar
  acceso" sale solo cuando hay cambios. "Visible para todos" pasa a "En el calendario de todos", que es lo que hace.
- **Gestión › Usuarios y Roles:** los mismos botones que Eventos.
- **Perfil:** una sola columna sin cajas anidadas, radar con etiquetas legibles y `Switch` compartido.
- **Participar del ranking** está en la tarjeta "Perfil de juego" y se guarda al tocarlo, con Deshacer (antes, recién con
  "Guardar cambios", y salir antes perdía el cambio sin aviso). Apagarlo no borra votos.
- **Ficha:** avatar junto al nombre. Usa el mismo `GameProfile` que el Perfil. "Según los votos: <nivel>" sale solo
  cuando difiere del nivel que eligió el jugador.
- **Radar relativo:** el atributo más votado llega al borde. Cada voto marca 2 de 6, así que en escala absoluta el
  promedio era siempre 33% y cualquier jugador parecía flojo. Sirve para ver en qué se destaca cada uno, no para comparar
  dos jugadores por tamaño.
- **Votos:** estrellas de 44 px con contraste (antes 21 px). Un solo aviso de votos pendientes (`VotesNotice`) en
  Partido, Avisos y Perfil.
- **Fechas** (`src/dates.js`): "mar 22/12, 22:25" en Gestión, Partido, Calendario, Votos y el mensaje de WhatsApp. Antes
  cambiaban con el idioma del teléfono. Torneos y las páginas públicas todavía no lo usan.
- **Selects** con flecha propia (la de iOS salía negra). "Feedback" pasa a "votos". Tildes y voseo.

**Verificación (local, Postgres 16):**
- Backend: los 14 archivos de `tests/` en verde (los 4 tests con DB de `test_audit_actor_nullable` quedaron salteados).
- Front: vitest 67/67, build OK, guarda de overlays OK, ESLint con los mismos 13 avisos que antes.
- e2e en Chromium (`mobile-chrome`): `profile.spec.ts` (nuevo), match, overlays, drop-requests, a11y, events-flow y tournaments-flow.
- axe (WCAG A y AA) sin violaciones en login, inicio, Gestión, Perfil, Calendario, Avisos, Votos y la ficha.
- **Falta:** verla en un iPhone real. El proyecto WebKit "iPhone 14" no se corrió.

**Quedó afuera (cambia comportamiento o es otra pantalla):**
- El contador de Gestión desaparece al entrar y ninguna pestaña dice de dónde venía.
- Los íconos del Calendario siguen siendo emojis. Torneos conserva el diseño anterior y textos sin tilde.

## Verificación del 18/10 (producción, 0b)

- Push `9e5843b..4e82fe3`; Railway publicó el bundle nuevo (`index-4c4dyxQN.js`) en ~2 min.
- El bundle trae `#overlay-root`, "¿Descartás los cambios?", el Toaster y `data-tabbar`, y ya no trae `window.confirm`. El CSS trae `.ov-panel` con `100dvh` y `--kb-inset`, y `z-tabbar`.
- `/config` sin cambios (`autoCloseOnFull:false`, `guestLimitPerUser:5`, `autoFinalizeEnabled:true`, `autoFinalizeAfterMinutes:240`). `/health`, `/`, `/admin`, `/calendar`, `/avisos` y `/profile` responden 200.
- El login carga sin errores en WebKit (iPhone 14) y Chromium (Pixel 7), con `#overlay-root` y el Toaster montados.
- Detalle de la iteración (plan, revisión, tests): [`iteracion-0b-plan.md`](iteracion-0b-plan.md).

**Probar en el teléfono (organizador):**

1. Gestión › Eventos, scrolleado hasta abajo: "+ Crear Evento" abre la hoja con "Crear Evento" a la vista. Tipear algo y tocar el fondo: no se cierra. La cruz pregunta "¿Descartás los cambios?".
2. Con el teclado abierto en un campo de la hoja (iPhone), el botón principal tiene que quedar arriba del teclado. **No se pudo probar acá:** Playwright no simula el teclado de iOS.
3. Calendario: el "+" flota arriba de la barra; un partido propio › "Cancelar mi lugar" abre "¿Liberás tu lugar?" encima de la hoja.
4. Cualquier acción del Panel muestra el aviso verde arriba de la barra, sin taparla.

## Verificación del 17/10 (producción)

- `/config` devuelve `autoCloseOnFull:false`, `guestLimitPerUser:5`, `autoFinalizeEnabled:true`, `autoFinalizeAfterMinutes:240`.
- El frontend publicado incluye la barra inferior; `/`, `/avisos` y `/admin` responden 200.
- Base de datos (consulta de solo lectura en Supabase):
  - `event_audit_log.actor_user_id` acepta NULL (la 020 corrió).
  - `scripts/reopen_auto_closed.sql` corrió: 3 registros con `source='data_fix'`.
  - Desde el 17/10 hubo **3 bajas hechas por el propio jugador** (antes era imposible) y **ningún auto-cierre** de cancha o partido.
  - Los partidos próximos (mar 20/10, jue 22/10, vie 23/10) están abiertos y sin canchas cerradas.
  - Canchas nuevas sin `sort_order` repetido.
  - Auto-finalizar todavía no actuó: ningún partido terminó desde que se prendió. El primero es el **martes 20/10 a las 20 h** (debería finalizarse solo cerca de la medianoche).
- Tests: 58 tests de backend en verde (0a, 0c, 0d con 15, auditoría, acceso a eventos, externos, aprobación de cuentas), build y tests de frontend en verde, lint sin errores nuevos (los 9 que hay son anteriores).
- Revisiones independientes antes de deployar: la barra (14 hallazgos) y la 0d (10 hallazgos), todos confirmados y arreglados. La 0d se probó además en local: tocar el fondo no cierra el formulario, Enter no crea el partido, "+ Agregar cancha" propone un nombre nuevo y repetir la misma franja muestra el aviso sin duplicar.

## Qué medir el 31/10

Correr `SEGUIMIENTO` (al final de [`consultas-comportamiento.sql`](consultas-comportamiento.sql)). Una fila con:

| Métrica | Antes | Meta | Si no se cumple |
|---|---|---|---|
| `bajas_propias_pct` | ~29% (casi todas de admins) | ~~> 50%~~ reemplazada por la 0e | Desde la 0e, a menos de 48 h la baja la acepta un organizador: medir con `BAJAS-0E` |
| `promociones` | 7 en toda la historia | > 0 por semana con partidos llenos | Revisar `AUTO_CLOSE_ON_FULL` y la espera |
| `auto_cierres` | — | 0 | Alguien prendió `AUTO_CLOSE_ON_FULL` |
| `finalize_auto_pct` / `mediana_h_finalizacion` | 0% / 37,9 h | ≥ 90% / < 5 h | Ver si hay tráfico con sesión después de los partidos |
| `reabiertos_tras_finalizar` | 0 | ≤ 1 por semana | Subir `AUTO_FINALIZE_AFTER_MINUTES` a 360 |
| `votaron_pct_optin` | 32% | sube | Adelantar votar en lote (iter 2) |
| `repetir_pct` | 0% | ≥ 60% en 3 semanas | Mostrar mejor el botón Repetir |
| `sort_repetido` / `pseudo_canchas` | 46 de 49 / ~10-15% | 0 / tiende a 0 | — |
| `qn_mediana` (QN v2) | 8 | < 5 tras la iter 2 | Reordenar el roadmap |

## Lo que sigue (plan establecido)

Detalle de cada iteración en [`rediseno-ux.md` §8.2 y §8.4](rediseno-ux.md).

0. **0e · La baja la acepta un organizador**: deployada el 26/10 y prendida (visto en `/config` el 26/12). Ver "0e" arriba.
1. **0b · Hojas y menús**: en producción desde el 18/10. Falta probarla en un iPhone real (sobre todo con el teclado abierto).
2. **1a · Pantalla del partido `/p/:id`**: deployada el 19/10 (`609e836`) con los flags apagados, junto con lo que quedó de la 0b (`?sheet=`, deslizar, `Menu`). Falta prender los flags (admins → todos) y probarla en un teléfono real. Ver "1a" arriba.
3. **2 · Ciclo semanal** (1-1,5 semanas): Repetir también desde la pantalla del partido, votar en lote con "No lo vi" y la invitación al ranking, avisos dirigidos (incluido el de promoción desde la espera), y Gestión como lista en vez de 9 pestañas.
4. **3b-1 · Claro y Oscuro a mano** (1 semana): armar los equipos dentro de la cancha y publicarlos. Antes de arrancar, preguntar cómo se arman hoy los equipos.

Condicionadas a los datos: **3a** (mover entre canchas), **5** (partido fijo que se publica solo, empezando por los martes), **3b-2** (equilibrar) y **4** (suspender, editar con aviso, resultado).

## Cómo seguir trabajando

- Cada iteración arranca en su propia sesión, en **modo plan**, con su plan escrito en `docs/ux/iteracion-XX-plan.md` (como [`iteracion-0a-plan.md`](iteracion-0a-plan.md)) y aprobado antes de tocar código.
- Tests autónomos en `tests/` (con base local opcional). Revisión independiente del diff antes de commitear.
- **Overlays (0b):** con la API y el front locales contra `futbol_test`:
  1. `scripts/e2e_seed_admin.py` (admin de prueba y una solicitud pendiente; solo corre contra una base local);
  2. `E2E_WEB_URL=… E2E_API_URL=… E2E_ADMIN_PHONE=1100000099 E2E_ADMIN_PIN=4826 npm run e2e:overlays` (Pixel 7 + iPhone 14).
  - Cualquier hoja o diálogo nuevo va con las primitivas y se suma a la tabla de casos del spec.
- **Pantalla del partido (1a):** API local con `MATCH_SCREEN_ENABLED=all` y `ONE_TAP_REGISTER_ENABLED=true`. En `.claude/launch.json` están `canchas-api-1a` (:8779) y `canchas-web-1a` (:5187).
  1. `scripts/e2e_seed_admin.py` también deja el "Jugador E2E" (los valores de prueba están en su docstring).
  2. `E2E_WEB_URL=… E2E_API_URL=… E2E_ADMIN_PHONE=… E2E_ADMIN_PIN=… E2E_PLAYER_PHONE=… E2E_PLAYER_PIN=… npm run e2e:match`. Al terminar, finaliza los partidos que creó.
  - Con la pantalla nueva prendida, `/` va a `/p/:id`: los specs que usan la Home vieja entran por `/?vista=clasica` (`overlays`, `events-flow`).
  - `tests/test_match_1a.py` corre con `UX_1A_DB_TEST=1` y `DATABASE_URL` local.
  - **WebKit (iPhone 14) y Google Fonts:** `index.css` arranca con `@import` de Google Fonts, y WebKit no aplica el CSS
    hasta que responde. Si la red está lenta, los tests de iPhone 14 fallan en todos lados: hojas más altas que la
    pantalla, inputs de 11 px, el toast fuera de lugar. Antes de buscar un bug, correr con una config que ponga
    `use: { ...base.use, proxy: { server: "http://127.0.0.1:9", bypass: "localhost,127.0.0.1,[::1]" } }`, así ese
    `@import` falla al toque (detalle en [`iteracion-1a-fichas-plan.md`](iteracion-1a-fichas-plan.md)).
  - Con el mismo setup pasan `npm run e2e:a11y`, `e2e:events:screenshots` y `e2e:tournaments:screenshots`. Cada
    corrida de eventos da de alta 2 usuarios por proyecto y la API deja 5 altas por IP por hora (en memoria): para
    repetirla dentro de la hora hay que reiniciar la API local.
- **Bajas pedidas (0e):** API local con `DROP_APPROVAL_ENABLED=true` y `DROP_APPROVAL_GRACE_MINUTES=0`, base con la
  024 y los usuarios de `scripts/e2e_seed_admin.py`:
  `E2E_WEB_URL=… E2E_API_URL=… E2E_ADMIN_PHONE=… E2E_ADMIN_PIN=… npx playwright test e2e/drop-requests.spec.ts --project=mobile-chrome --project=iphone-14`.
  Corre el caso de la Home con `MATCH_SCREEN_ENABLED` apagado y el de `/p/:id` con `=all`. `tests/test_drop_requests_0e.py`
  corre con `UX_0E_DB_TEST=1` y `DATABASE_URL` local. Ojo: `e2e:match` necesita la gracia en su valor normal (10),
  porque prueba el Deshacer.
- Deploy = push a `main` (Railway lo publica en ~1 minuto). Verificar con `/config` y con el bundle publicado.
- Migraciones: a mano en el SQL Editor de Supabase, aditivas (expand-only), **antes** de deployar código que las use.
- Variables en Railway: después de cambiarlas hay que tocar **Deploy** en el banner "Apply N changes"; si no, no se aplican.
- Consultas de análisis: solo `SELECT`, en una consulta nueva del SQL Editor (no pisar las guardadas).

## Deudas y pendientes conocidos

- **`AUTH_SECRET` no está seteada** en Railway: se deriva de `DATABASE_URL`. No cambiarla sin un plan (desloguea a todos y rompe el descifrado de contactos de externos).
- **Q0** (índice único en `event_registrations`) no se corrió todavía.
- **Playwright** no corre en CI (no hay CI). Desde la 0b tiene el proyecto WebKit "iPhone 14" y `e2e/overlays.spec.ts` (ver abajo cómo correrlo).
- **Lint:** 8 errores anteriores al rediseño (`App.jsx`, `main.jsx`, `TournamentTvPage.jsx`). `npm run lint` corre antes la guarda de overlays (`scripts/check-overlays.mjs`), que tiene que dar OK.
- **0b, pendientes chicos:**
  - El `busy` compartido del Panel bloquea la hoja mientras recarga (p. ej. al llegar con `?create=1`).
  - Los seeds de `overlays.spec.ts` y los flujos de eventos/torneos no se borran: quedan en `futbol_test`.
- **1a, pendientes:**
  - ~~Las fichas de jugador con puntaje siguen solo en la Vista clásica.~~ Hechas en local (ver "1a · fichas en `/p/:id`").
  - Con el `⋯` o un diálogo de respuesta abierto, el atrás sale de la pantalla (no van en la URL).
  - Falta probar en teléfonos reales el deslizar con el dedo, `window.open` a WhatsApp después de la baja y el atrás del sistema.
  - Confirmar si en producción existe el índice `event_audit_log(event_id, created_at)` de la 021: lo usa `promoted_at`.
  - `test_registrations_0a.py › db_test_home_opens_next_match` depende de que `futbol_test` no tenga otros partidos abiertos en las próximas 24 h. El 19/10 falla por "Miércoles 21 hs", un partido de otra sesión.
- **0e, pendientes:**
  - La hoja "Pedir la baja" es un Dialog de estado (como `RemoveDialog`), no va en `?sheet=`: en `/p/:id`, el atrás de
    Android con la hoja abierta sale de la pantalla.
  - En Gestión, el externo no tiene "Hablarle": su contacto va cifrado y la lista no lo expone.
  - No hay aviso dirigido a quien entra desde la espera por una baja aceptada (va con la iteración 2).
  - La sesión "Sacar el @import de Google Fonts" (rama `claude/goofy-bohr-fc4a50`, sin mergear) arregla los e2e de
    iPhone 14 que fallan en todos lados con ese `@import` (verificado el 22/10: sin la línea pasan los 11 de
    overlays y a11y y los 9 de `match`).
- **RLS en Supabase:** `pin_unlock_requests` y `player_ratings` están sin Row Level Security (visto el 26/10). Las
  demás tablas principales lo tienen prendido y sin políticas. Si la clave anónima de Supabase llegara a alguien,
  podría leer esas dos tablas por la API pública. Se arregla con `ALTER TABLE … ENABLE ROW LEVEL SECURITY;`, sin
  efecto en la app, que entra como `postgres`.
- **Supabase:** durante el análisis quedaron consultas "Untitled query" guardadas en *PRIVATE*; se pueden borrar.
- **Consultas que faltan** (sección 9.5 del diseño): H6(b) ráfagas de armado, agrupamiento de `CREATE_EVENT` (decide "Repetir las 3"), % de votos por tramo de demora.
