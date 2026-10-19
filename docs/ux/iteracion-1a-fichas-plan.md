# Plan — 1a · Fichas de jugador en la pantalla del partido `/p/:id`

> **Estado (19/10/2026):** hecho y verificado en local, **sin pushear** (código en `8920910`). Va detrás de los
> flags de la 1a: se ve donde ya se ve `/p/:id`. Abajo, el plan aprobado tal cual; al final, los desvíos, la
> verificación y la revisión independiente.

## Contexto

- La 1a (commits `609e836` y `8ee4716`, en local) dejó la pantalla del partido `/p/:id`. Va detrás de `MATCH_SCREEN_ENABLED`.
- Es lo único de la Home vieja que no está en la pantalla nueva: la **ficha del jugador** con puntaje, nivel y radar.
  - En la Home, tocar a un jugador abre `PlayerCardSheet` (`App.jsx:268`).
  - La carga está en `loadPlayerCardsForCourt` (`App.jsx:1169`): `GET /events/{id}/courts/{court_id}/player-cards` con un caché de 60 s por cancha.
- Hoy, en `/p/:id`, la ficha se ve solo desde `⋯ › Vista clásica`.
- Está anotado como pendiente en `estado.md` ("1a, pendientes") y en `iteracion-1a-plan.md` ("Pendientes").

**Meta:**
- En `/p/:id`, tocar a un jugador de una cancha abre su ficha en una `Sheet`, que vive en `?sheet=`: el atrás de Android la cierra.
- Para quien organiza, el menú del jugador suma **Ver ficha**.
- La Home se ve igual que hoy.

## Decisiones (defaults míos)

- **URL:** `?sheet=ficha-<registration_id>`, con `useSheetParam` (un solo param).
  - Así andan el atrás, el deep link y recargar con la hoja abierta.
  - No hace falta tocar la primitiva: `open(name)` acepta cualquier nombre.
- **Qué hace el toque** (`PlayerTile`, `MatchParts.jsx:140`):

| Quién mira a quién | Toque |
|---|---|
| Alguien que no puede sacarlo (un jugador mirando a otro, o yo mismo en "Vos") | Abre la ficha directo |
| Quien puede sacarlo (`canRemove`: organizador, capitán de esa cancha, dueño del invitado) | Abre el menú con **Ver ficha** primero y después **Quitar del partido** |
| Externo (`EXTERNAL`, "sin cuenta") | Sin ficha, porque el endpoint no los devuelve. Si se puede sacar, el menú tiene solo "Quitar". Si no, el tile no es botón (igual que hoy) |

- **Lista de espera:** sin ficha y sin cambios. El endpoint solo devuelve los confirmados de una cancha, y la tarea pide "en una cancha".
- **La ficha se busca por `registration_id` en todas las canchas.** Si el jugador cambió de cancha, se carga la nueva. Con los datos cargados, si no está en ninguna (se bajó, link viejo, id inválido), se llama a `sheets.close()`: la hoja no se abre y la URL queda limpia.
- **Módulo compartido** `src/features/playerCard/`:
  - `PlayerCardSheet.jsx`: la ficha tal cual, con `FormArrow`, `InvitedByChip`, `initials` y `PLAYER_LEVEL_LABELS`. App.jsx importa de ahí los que sigue usando (chip, nivel e iniciales del `CourtCard` viejo).
    - Suma dos props: `open` y `history`.
    - Mantiene el mismo markup, las mismas clases y el mismo `testId="player-card-sheet"`.
  - `usePlayerCards(eventId, fetchCards)`: caché por cancha (TTL de 60 s) con `loading` y `error` **por cancha**. Se vacía cuando cambia `eventId`.
    - Lo que se ve es igual, y se evita que una carga vieja de otra cancha apague el "cargando" de la actual.
    - `fetchCards` se inyecta: la Home pasa su `apiFetch` de siempre y la pantalla nueva pasa `getPlayerCards` (`match/api.js`).
  - `playerCardCache.js`: funciones puras (`isFresh`, `indexCards`, `cardView`), con su test.
- **Home (`App.jsx`):**
  - sale `PlayerCardModal`;
  - `<PlayerCardSheet open={playerCardOpen} …/>` se comporta igual, porque `Sheet` devuelve `null` si `!open` (`Sheet.jsx:26`);
  - `selectedPlayer` y `playerCardOpen` quedan en App;
  - el efecto que cierra al cambiar de evento sigue.
  - Fuera de eso, solo se borran las piezas que se mudan.

## Cambios

1. **`src/features/playerCard/`** (nuevo): `PlayerCardSheet.jsx`, `usePlayerCards.js`, `playerCardCache.js` y `playerCardCache.test.js`. `AttributeRadar` se sigue importando de `src/components/`.
2. **`src/App.jsx`:**
   - importa del módulo;
   - `usePlayerCards(data?.event?.id, …)` va junto a los otros hooks, antes de los returns tempranos;
   - `handleOpenPlayerCard` llama a `cards.load(courtId)`;
   - `selectedCardData` sale de `cards.view(courtId, registrationId)`.
3. **`src/features/match/matchLogic.js`** suma estas funciones puras, con tests en `match.test.js`:
   - `cardSheetName(regId)` y `cardSheetRegistration(sheet)`;
   - `findCourtPlayer(courts, regId)`, que devuelve `{player, court}`;
   - `hasPlayerCard(player)`, que es true para USER y GUEST;
   - `playerTapAction(player, removable)`, que devuelve `"card" | "menu" | null`.
4. **`src/features/match/api.js`:** `getPlayerCards(eventId, courtId)`.
5. **`MatchParts.jsx`:**
   - `PlayerTile` recibe `action`:
     - con `menu`, como hoy: `aria-haspopup="menu"` y "Juan R.: opciones";
     - con `card`, `aria-haspopup="dialog"` y "Ver ficha de Juan R.";
   - `data-testid="match-player-<registration_id>"`;
   - `CourtCard` recibe `onPlayerCard` y `canRemovePlayer`.
6. **`MatchPage.jsx`:**
   - `playerMenuItems` suma `{label: "Ver ficha", testId: "menu-player-card"}` cuando `hasPlayerCard`;
   - la ficha se abre con `sheets.open(cardSheetName(id))`;
   - un efecto carga la cancha de la ficha abierta y otro cierra si el jugador no está;
   - se renderiza `<PlayerCardSheet open history={sheets.history} onClose={sheets.close} …/>`.
7. **e2e:**
   - **`e2e/overlays.spec.ts`:** el caso "Ficha del jugador" va en la tabla de "Partido nuevo". El disparador es el tile propio del admin y el CTA es "Cerrar". Se verifica el boundingBox, que `#root` quede inerte, axe y que Esc devuelva el foco. El caso de la Home ("Tarjeta del jugador", `vista=clasica`) queda igual: es la prueba de que la Home no cambió.
   - **`e2e/match.spec.ts`:** test nuevo, "Fichas".
     - El jugador toca al admin: la ficha se abre directo, con `?sheet=ficha-`, el nombre y el chip del invitado en la de un invitado. El atrás la cierra y deja `/p/:id`.
     - Un deep link a un id que no está no abre nada y limpia la URL.
     - Como admin: el menú del jugador tiene "Ver ficha" y "Quitar del partido". "Ver ficha" abre la ficha del Jugador E2E.

**No toco:**
- el backend;
- las primitivas de overlay;
- `CalendarItemSheet`;
- archivos de otras sesiones (`.claude/launch.json` queda sin commitear, como está).

## Verificación

1. `npx vitest run`: los 51 de antes más los nuevos. `npm run lint`: check-overlays OK y los mismos 8 errores de antes. `npm run build`.
2. **Antes de tocar código:** captura de la ficha en la Home (`/?event_id=X&vista=clasica`) a 375 px, para comparar con la de después.
3. **Servidores** `canchas-api-1a` (:8779, con los flags prendidos) y `canchas-web-1a` (:5187), con `preview_start`. `scripts/e2e_seed_admin.py` contra `futbol_test`.
4. `npm run e2e:match` y `npm run e2e:overlays`, en Pixel 7 y en iPhone 14 WebKit.
5. **Navegador a 375×812:**
   - Como jugador: tocar a otro jugador, a un invitado y a "Vos"; el atrás; el deep link; deslizar el header.
   - Para ver el radar, hay que activar "Participar del perfil de juego" en el Perfil de los dos usuarios de prueba. Es la base local.
   - Como admin: el menú → Ver ficha, y Quitar sigue andando.
   - Home: la misma ficha que en la captura del punto 2.
   - Consola sin errores.
6. **Revisión independiente del diff** (un agente). Se arregla lo confirmado y se vuelve a correr todo.
7. **Commits locales**, solo de mis archivos y sin push:
   - `feat(ux-1a): fichas de jugador en /p/:id`;
   - `docs(ux)`, con este plan en `docs/ux/iteracion-1a-fichas-plan.md` (más desvíos y verificación), `estado.md` y la línea de "Pendientes" de `iteracion-1a-plan.md`.
8. Nota de entrega en la carpeta compartida.

## Fuera de alcance

- Ficha en la lista de espera y en el Calendario.
- Ficha de externos (habría que tocar el backend).
- Cambiar el contenido o el diseño de la ficha.

---

## Desvíos respecto del plan

- **`playerLabels.js`** (nuevo, no estaba en el plan): `PLAYER_LEVEL_LABELS` e `initials` van en un archivo aparte. Si quedaban en `PlayerCardSheet.jsx`, eslint sumaba errores nuevos de `react-refresh/only-export-components`, porque ese archivo exporta componentes.
- **El `testId` del tile** va en todos los tiles, también en los que no son botón (un externo que no puedo sacar).
- **Carga de la ficha en `/p/:id`:** usa un `useLayoutEffect` para que la hoja abra con el esqueleto y no muestre "Perfil no disponible" un instante. Depende solo de `cards.load`, que es estable: así un error del endpoint no reintenta en loop.
- **Después de la revisión** (ver abajo):
  - `load(courtId, {registrationId})`: si la cancha está en caché pero no trae a ese jugador, se vuelve a pedir (`needsFetch`). Lo usan la Home y `/p/:id`.
  - Al cambiar de partido, el caché se vacía de verdad.
  - `Sheet` sale de los imports de `App.jsx`, porque quedó sin uso.
- **`getPlayerCards`** cambia el error de red por el texto de siempre ("No pudimos conectarnos…"), como el resto de la pantalla.
- **Accesibilidad del tile:**
  - con la ficha directo, `aria-haspopup="dialog"` y "Ver ficha de Juan R." ("Ver tu ficha" en el propio);
  - con menú, igual que antes (`aria-haspopup="menu"`, "Juan R.: opciones").

## Verificación (19/10, local contra `futbol_test`)

- **vitest:** 57/57. Son los 51 de antes más 6 nuevos:
  - `playerCardCache.test.js`: índice, frescura de 60 s, `needsFetch`, vista e iniciales;
  - un caso en `match.test.js`: `?sheet=ficha-`, `findCourtPlayer`, `hasPlayerCard` y `playerTapAction`.
- **`npm run lint`:** check-overlays OK y los mismos 8 errores y 5 warnings de antes, ninguno en archivos de este cambio.
- **`npm run build`:** OK.
- **Playwright** (API `:8779` con `MATCH_SCREEN_ENABLED=all` y `ONE_TAP_REGISTER_ENABLED=true`, front `:5187`):
  - `e2e:match`: **18/18** en Pixel 7 + iPhone 14. El test nuevo "Fichas" cubre:
    - el jugador abre fichas directo;
    - el invitado con su chip;
    - el atrás y Esc con el foco;
    - mi ficha después de anotarme con la cancha en caché (sin el arreglo de la revisión, este test falla);
    - el deep link inválido;
    - el menú del organizador.
  - `e2e:overlays`: **20/20**, con el caso nuevo "Ficha del jugador" y el de la Home ("Tarjeta del jugador", `vista=clasica`).
  - **WebKit y Google Fonts:** la primera corrida dio 3 fallos en `match` y 8 en `overlays`, todos en iPhone 14 y casi todos en pantallas que este cambio no toca (Gestión, Calendario).
    - **Causa:** `index.css` arranca con `@import` de Google Fonts, y WebKit no aplica la hoja hasta que esa importación responde. Ese día tardaba entre 0,3 y 1,5 s, y los tests que miden apenas carga la página la veían sin CSS (inputs de 11 px, hojas más altas que la pantalla).
    - **Prueba:** respondiendo esa URL al instante, el CSS se aplica desde el primer momento.
    - **Cómo se corrió:** con una config temporal fuera del repo, que pone `use.proxy` a un puerto muerto (salvo localhost) para que el `@import` falle enseguida. Con esa config pasaron los dos specs completos.
    - No se tocó: queda anotado en `estado.md`.
- **Navegador a 375×812** (admin de prueba; `ranking_opt_in` prendido a mano en la base local para ver el radar, y vuelto a apagar al final):
  - **Home `vista=clasica`:** la ficha del jugador y la del invitado dan **el mismo HTML** que antes del cambio. La huella se tomó antes de tocar código: 3874 y 1491 caracteres, con el mismo hash.
  - **`/p/:id` como organizador:**
    - tocar a otro jugador abre el menú con "Ver ficha" / "Quitar del partido", y "Ver ficha" abre la ficha con `?sheet=ficha-<id>` y el radar;
    - el atrás la cierra, limpia la URL y devuelve el foco al tile;
    - "Vos" abre la propia ficha directo, y deslizar el header la cierra.
  - **Deep links:** con el invitado, abre su ficha con "Invitado de Admin E2E". Con un id que no está, no abre nada y deja `/p/:id`.
  - Consola sin errores.

## Revisión independiente (antes de commitear)

Un agente revisó el diff. Encontró **un bug**, confirmado y arreglado:

| # | Hallazgo | Arreglo |
|---|---|---|
| 1 | Con la cancha en caché (60 s), la ficha de alguien que entró después dice "Perfil no disponible". Por ejemplo: abro una ficha, toco "Me anoto" y abro la mía; o alguien que sube de la espera o al que mueven de cancha. En la Home pasaba igual, pero en `/p/:id` se ve mucho más | `needsFetch`: si la cancha no trae a ese `registration_id`, se vuelve a pedir, como mucho una vez por apertura. Tiene test en vitest y en el e2e "Fichas" |

**Menores, también arreglados:**
- al ir de A a B y volver a A sin cargar nada en B, reaparecían las entradas de A: ahora el caché se vacía;
- el import de `Sheet` en `App.jsx` quedó sin uso.

**Sin hallazgos en:**
- la Home: mismo markup, esqueleto en el primer render, error y caché iguales, se cierra al cambiar de evento;
- los refs y los efectos de `usePlayerCards` (un error no reintenta en loop);
- la integración con `useSheetParam`: el cierre por deep link solo actúa con `ficha-*`, y el foco vuelve al tile también desde el menú;
- los e2e.
