import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import AuthLayout from "./features/auth/AuthLayout.jsx";
import BrandHero from "./features/auth/BrandHero.jsx";
import AuthFlowCard, { InstallPwaButton } from "./features/auth/AuthFlowCard.jsx";
import { can } from "./permissions/can.js";
import { handleAuthFailure, notifyActorChanged } from "./authSession.js";
import { dateTimeLabel } from "./dates.js";
import { cn } from "./design/cn.js";
import { BTN_SECONDARY } from "./design/ui/buttons.js";
import { Dialog, toast } from "./design/ui/overlay/index.js";
import { usePullToRefresh } from "./design/usePullToRefresh.js";
import VotesNotice from "./features/avisos/VotesNotice.jsx";
import CourtCard, { SkeletonCourtCard } from "./features/home/CourtCard.jsx";
import { pickNextEvent } from "./features/match/pickNextEvent.js";
import { PlayerCardSheet } from "./features/playerCard/PlayerCardSheet.jsx";
import { usePlayerCards } from "./features/playerCard/usePlayerCards.js";
import { DropAcceptedNotice } from "./features/drops/DropParts.jsx";
import { dropStateOf, isDropNeedsApproval, isPending } from "./features/drops/dropRule.js";
import { useDropFlow } from "./features/drops/useDropFlow.jsx";

const API_BASE = (
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_API_BASE_URL ||
  ""
).trim(); // default: same-origin
const BRAND_LOGO_URL = "/tercertiempo_escudo_3d.png";
const ATTRIBUTE_LABELS = {
  EQUIPO: "Juego en equipo",
  VISION: "Vision",
  INTENSIDAD: "Intensidad",
  DEFENSA: "Defensa",
  ATAQUE: "Ataque",
  FAIRPLAY: "Fair Play",
};

// -------- Actor helpers --------
function getActorId() {
  return (
    localStorage.getItem("actorUserId") ||
    localStorage.getItem("actor_id") ||
    ""
  );
}

function setActorId(v) {
  localStorage.setItem("actorUserId", v);
  localStorage.setItem("actor_id", v); // compat
  notifyActorChanged();
}

function clearActorId() {
  localStorage.removeItem("actorUserId");
  localStorage.removeItem("actor_id");
  localStorage.removeItem("actor_me");
  notifyActorChanged();
}

function isUuid(v) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    String(v || "").trim()
  );
}

function shortName(name = "") {
  const n = String(name || "").trim();
  return n.length > 20 ? `${n.slice(0, 20)}…` : n;
}

// -------- API --------
async function apiFetch(path, { method = "GET", body, actorOverride } = {}) {
  const actor = String(actorOverride ?? getActorId()).trim();
  if (!actor) throw new Error("Falta Actor ID (X-Actor-User-Id).");

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      "X-Actor-User-Id": actor,
      // Para medir desde qué pantalla se escribe (metadata.ui en el audit, rediseño UX §8.1).
      ...(method !== "GET" ? { "X-UI-Source": "legacy" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401) {
    handleAuthFailure();
    throw new Error("Sesión expirada.");
  }

  const contentType = res.headers.get("content-type") || "";
  const isJson = contentType.includes("application/json");
  const data = isJson
    ? await res.json().catch(() => null)
    : await res.text().catch(() => "");

  if (!res.ok) {
    const detail = data?.detail ?? data?.message ?? data;
    const msg =
      typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((x) => x?.msg).filter(Boolean).join(" | ") || `HTTP ${res.status}`
          : `HTTP ${res.status}`;
    const error = new Error(msg);
    // 0e: la baja que hay que pedir vuelve con 409 y code DROP_NEEDS_APPROVAL.
    error.status = res.status;
    error.code = data?.code;
    throw error;
  }

  return data;
}

// Fichas de jugador de una cancha (usePlayerCards).
const fetchPlayerCards = (eventId, courtId) => apiFetch(`/events/${eventId}/courts/${courtId}/player-cards`);

async function apiFetchPublic(path, { method = "GET", body } = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const contentType = res.headers.get("content-type") || "";
  const isJson = contentType.includes("application/json");
  const data = isJson ? await res.json().catch(() => null) : await res.text().catch(() => "");

  if (!res.ok) {
    const detail = data?.detail ?? data?.message ?? data;
    const msg =
      typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((x) => x?.msg).filter(Boolean).join(" | ") || `HTTP ${res.status}`
          : `HTTP ${res.status}`;
    throw new Error(msg);
  }

  return data;
}

// -------- UI pieces --------
function Banner({ kind = "info", title, children, onClose }) {
  const tone = {
    info: {
      wrap: "border-white/10 bg-white/5",
      dot: "bg-white/60",
      title: "text-white",
      text: "text-white/70",
    },
    error: {
      wrap: "border-rose-500/30 bg-rose-500/10",
      dot: "bg-rose-400",
      title: "text-rose-100",
      text: "text-rose-100/80",
    },
    success: {
      wrap: "border-emerald-400/30 bg-emerald-400/10",
      dot: "bg-emerald-300",
      title: "text-emerald-50",
      text: "text-emerald-50/80",
    },
    warn: {
      wrap: "border-amber-400/30 bg-amber-400/10",
      dot: "bg-amber-300",
      title: "text-amber-50",
      text: "text-amber-50/80",
    },
  }[kind];

  return (
    <div
      className={cn(
        "mt-4 rounded-2xl border px-4 py-3 shadow-lg shadow-black/10",
        tone.wrap
      )}
      role={kind === "error" ? "alert" : undefined}
    >
      <div className="flex items-start gap-3">
        <div className={cn("mt-1 h-2 w-2 rounded-full", tone.dot)} />
        <div className="min-w-0 flex-1">
          {title ? (
            <div className={cn("text-sm font-semibold", tone.title)}>{title}</div>
          ) : null}
          <div className={cn("mt-1 text-sm", tone.text)}>{children}</div>
        </div>
        {onClose ? (
          <button
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-xs text-white/70 hover:bg-white/10"
          >
            Cerrar
          </button>
        ) : null}
      </div>
    </div>
  );
}

// =========================
// EXPORTS FOR ADMIN PANEL
// =========================
export { cn, apiFetch, Banner };

// =========================
// APP
// =========================
export default function App() {

  const [loginMode, setLoginMode] = useState("login"); // "login" | "register"
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [fullName, setFullName] = useState("");
  // Recuperación de PIN: estado de la cuenta del teléfono ingresado.
  const [authState, setAuthState] = useState({ state: "ok" });
  const [resetPin, setResetPin] = useState("");
  const [unlockRequested, setUnlockRequested] = useState(false);

  const [actorUserId, setActorUserId] = useState(getActorId());
  const [actorDraft, setActorDraft] = useState(getActorId());
  const [authHydrating, setAuthHydrating] = useState(true);
  const [showDebug, setShowDebug] = useState(false);
  const [confirmCourtId, setConfirmCourtId] = useState(null);
  const [data, setData] = useState(null);

  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const [selectedCourtId, setSelectedCourtId] = useState("");
  const [guestName, setGuestName] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [permissions, setPermissions] = useState([]);
  const [currentUser, setCurrentUser] = useState(null);
  const canManageReg = can(permissions, "registrations.manage");
  const [appConfig, setAppConfig] = useState(null);
  // Baja pendiente de confirmar: { reg, court, isMe, inWaitlist }
  const [pendingCancel, setPendingCancel] = useState(null);

  // Multi-event support
  const [openEvents, setOpenEvents] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState("");

  // Pending ratings
  const [pendingRatingsCount, setPendingRatingsCount] = useState(0);
  const [playerCardOpen, setPlayerCardOpen] = useState(false);
  const [selectedPlayer, setSelectedPlayer] = useState(null);
  const playerCards = usePlayerCards(data?.event?.id, fetchPlayerCards);

  // Drag & drop ref (admin only)
  const dragRef = useRef(null);

  // Pull-to-refresh (must be called unconditionally before any early returns)
  const { pulling, pullY, handlers: ptrHandlers } = usePullToRefresh(load);

  // 0e: a menos de N h del partido la baja propia (o de un invitado propio) se pide y la
  // acepta un organizador. La hoja se monta una vez abajo; al pedir o retirar, se recarga.
  const drops = useDropFlow({ ui: "legacy", onChanged: () => load(), hours: appConfig?.dropApprovalHours });

  const canUse = useMemo(() => actorUserId.trim().length > 0, [actorUserId]);

  useEffect(() => {
    const t = setTimeout(() => setAuthHydrating(false), 320);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (canUse) setAuthHydrating(false);
  }, [canUse]);

  // Auto-detección de desbloqueo (producto B): mientras la cuenta esté bloqueada
  // y el usuario haya pedido desbloqueo, sondear el estado cada 15s. Cuando un
  // admin lo apruebe, `status` pasa a "must_reset" y la pantalla cambia sola a
  // "Definí tu PIN nuevo" — sin que nadie tenga que avisarle a mano.
  useEffect(() => {
    if (canUse) return;
    if (!unlockRequested) return;
    if (authState?.state !== "locked") return;
    if (!phone.trim()) return;
    const id = setInterval(() => { refreshAuthStatus(phone); }, 15000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canUse, unlockRequested, authState?.state, phone]);



  async function onPinLogin() {
    setErr("");
    const p = phone.trim();
    const pi = pin.trim();

    if (!p) return setErr("Ingresá tu celular.");
    if (!/^\d{4}$|^\d{6}$/.test(pi)) return setErr("PIN inválido. Usá 4 o 6 dígitos.");

    setBusy(true);
    try {
      const r = await apiFetchPublic(`/auth/pin/login`, {
        method: "POST",
        body: { phone: p, pin: pi },
      });

      const actor = String(r.actor_user_id || "").trim();
      if (!actor) throw new Error("Login inválido (sin actor_user_id).");

      // guarda sesión
      setActorId(actor);
      localStorage.setItem("actor_me", JSON.stringify(r.me || null));

      // setea estado y carga
      setActorUserId(actor);
      toast({ kind: "success", title: "Bienvenido", text: r.me?.full_name || "Login OK" });

      await load();
    } catch (e) {
      // Mensajes claros para los estados de cuenta (Account Approval).
      const map = {
        ACCOUNT_PENDING: "Tu solicitud de cuenta está en revisión. Te avisaremos cuando se apruebe.",
        ACCOUNT_REJECTED: "Tu solicitud no fue aprobada. Si creés que es un error, contactá a un organizador.",
        ACCOUNT_SUSPENDED: "Tu cuenta está suspendida. Contactá a un organizador.",
      };
      setErr(map[e.message] || e.message || "No se pudo iniciar sesión.");
      // Tras un fallo, refrescar estado: puede haber quedado bloqueada o en revisión.
      await refreshAuthStatus(p);
    } finally {
      setBusy(false);
    }
  }

  // Consulta el estado de la cuenta (ok / locked / must_reset / inactive / unknown).
  async function refreshAuthStatus(phoneValue) {
    const p = (phoneValue ?? phone).trim();
    if (!p) return { state: "ok" };
    try {
      const r = await apiFetchPublic(`/auth/pin/status`, {
        method: "POST",
        body: { phone: p },
      });
      setAuthState(r || { state: "ok" });
      return r;
    } catch {
      setAuthState({ state: "ok" });
      return { state: "ok" };
    }
  }

  // Paso "Continuar" del teléfono (solo login): trae el estado antes del PIN.
  async function onPhoneContinue() {
    setUnlockRequested(false);
    setResetPin("");
    if (loginMode === "login") {
      await refreshAuthStatus(phone);
    }
  }

  async function onRequestUnlock() {
    setErr("");
    setBusy(true);
    try {
      await apiFetchPublic(`/auth/unlock-request`, {
        method: "POST",
        body: { phone: phone.trim() },
      });
      setUnlockRequested(true);
      toast({ kind: "success", title: "Solicitud enviada", text: "Un administrador la revisará pronto." });
    } catch (e) {
      setErr(e.message || "No se pudo enviar la solicitud.");
    } finally {
      setBusy(false);
    }
  }

  async function onResetPin() {
    setErr("");
    const p = phone.trim();
    const np = resetPin.trim();
    if (!/^\d{4}$|^\d{6}$/.test(np)) return setErr("PIN inválido. Usá 4 o 6 dígitos.");
    setBusy(true);
    try {
      const r = await apiFetchPublic(`/auth/pin/reset`, {
        method: "POST",
        body: { phone: p, pin: np },
      });
      const actor = String(r.actor_user_id || "").trim();
      if (!actor) throw new Error("No se pudo definir el PIN.");
      setActorId(actor);
      localStorage.setItem("actor_me", JSON.stringify(r.me || null));
      setActorUserId(actor);
      setResetPin("");
      setAuthState({ state: "ok" });
      toast({ kind: "success", title: "PIN actualizado", text: r.me?.full_name || "Listo" });
      await load();
    } catch (e) {
      setErr(e.message || "No se pudo definir el PIN.");
    } finally {
      setBusy(false);
    }
  }

  async function onPinRegister() {
    setErr("");
    const name = fullName.trim();
    const p = phone.trim();
    const pi = pin.trim();

    if (name.length < 3) return setErr("Ingresá tu nombre y apellido.");
    if (!p) return setErr("Ingresá tu celular.");
    if (!/^\d{4}$|^\d{6}$/.test(pi)) return setErr("PIN inválido. Usá 4 o 6 dígitos.");

    setBusy(true);
    try {
      const r = await apiFetchPublic(`/auth/pin/register`, {
        method: "POST",
        body: { full_name: name, phone: p, pin: pi },
      });

      // Con aprobación de cuentas activada: el registro queda en revisión (sin sesión).
      if (r.status === "PENDING") {
        setAuthState({ state: "pending" });
        setPin("");
        setLoginMode("login");
        toast({ kind: "success", title: "Solicitud enviada", text: "Tu cuenta quedó en revisión. Te avisamos cuando se apruebe." });
        return;
      }

      const actor = String(r.actor_user_id || "").trim();
      if (!actor) throw new Error("Registro inválido (sin actor_user_id).");

      setActorId(actor);
      localStorage.setItem("actor_me", JSON.stringify(r.me || null));

      setActorUserId(actor);
      toast({ kind: "success", title: "Cuenta creada", text: r.me?.full_name || "Registro OK" });

      await load();
    } catch (e) {
      setErr(e.message || "No se pudo registrar.");
    } finally {
      setBusy(false);
    }
  }

  async function loadEventsList() {
    try {
      const res = await apiFetch(`/events/open`);
      const evts = res.events || [];
      setOpenEvents(evts);
      return evts;
    } catch {
      setOpenEvents([]);
      return [];
    }
  }

  async function loadEventDetail(eventId) {
    setErr("");
    setBusy(true);
    try {
      const d = await apiFetch(`/events/active${eventId ? `?event_id=${eventId}` : ""}`);
      setData(d);
      if (d?.event?.id) setSelectedEventId(d.event.id);
      if (!selectedCourtId && d?.courts?.[0]?.court_id) setSelectedCourtId(d.courts[0].court_id);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function load(eventIdOverride) {
    setErr("");
    setBusy(true);
    try {
      const evts = await loadEventsList();
      // Determine which event to load:
      // 1. Explicit override passed to function
      // 2. URL query param (?event_id=...)
      // 3. Current selection if still listed, else the next match (pickNextEvent)
      // 4. Fall back to nothing
      let targetId = null;
      if (typeof eventIdOverride === "string" && eventIdOverride) {
        targetId = eventIdOverride;
      } else {
        const queryId = new URLSearchParams(window.location.search).get("event_id") || "";
        if (queryId) targetId = queryId;
      }
      if (!targetId && evts.length > 0) {
        // Check if current selectedEventId is still in the list
        const currentStillExists = selectedEventId && evts.some(e => e.id === selectedEventId);
        targetId = currentStillExists ? selectedEventId : pickNextEvent(evts)?.id;
      }
      if (targetId) {
        await loadEventDetail(targetId);
      } else {
        setData(null);
      }
      await refreshNotifications();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  function selectEvent(eventId) {
    setSelectedEventId(eventId);
    setSelectedCourtId("");
    loadEventDetail(eventId);
  }

  useEffect(() => {
    if (canUse) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canUse]);

  // Fetch current user info (admin status, avatar, etc.)
  useEffect(() => {
    async function fetchCurrentUser() {
      if (!canUse) {
        setIsAdmin(false);
        setPermissions([]);
        setCurrentUser(null);
        return;
      }
      try {
        const me = await apiFetch('/me');
        setIsAdmin(me.is_admin || false);
        setPermissions(Array.isArray(me.permissions) ? me.permissions : []);
        setCurrentUser(me.user || null);
      } catch {
        setIsAdmin(false);
        setPermissions([]);
        setCurrentUser(null);
      }
    }
    fetchCurrentUser();
  }, [canUse]);

  // Flags públicas (tope de invitados, etc.)
  useEffect(() => {
    if (!canUse) return;
    let alive = true;
    apiFetch("/config")
      .then((c) => { if (alive) setAppConfig(c); })
      .catch(() => { if (alive) setAppConfig(null); });
    return () => { alive = false; };
  }, [canUse]);

  // Votos pendientes (para el banner). Los avisos viven en la pantalla Avisos.
  useEffect(() => {
    async function fetchPendingRatings() {
      if (!canUse) {
        setPendingRatingsCount(0);
        return;
      }
      try {
        const res = await apiFetch("/notifications");
        setPendingRatingsCount(res.pending_ratings_count || 0);
      } catch {
        setPendingRatingsCount(0);
      }
    }
    fetchPendingRatings();
  }, [canUse]);

  async function refreshNotifications() {
    if (!canUse) return;
    try {
      const res = await apiFetch("/notifications");
      setPendingRatingsCount(res.pending_ratings_count || 0);
    } catch {
      // no-op
    }
  }

  async function onSaveActor() {
    const candidate = actorDraft.trim();

    setErr("");
    if (!candidate) {
      setErr("Pegá tu token de sesión.");
      return;
    }

    setBusy(true);
    try {
      // Validación: si /events/active responde, lo damos por válido.
      await apiFetch("/events/active", { actorOverride: candidate });

      setActorId(candidate);
      setActorUserId(candidate); // canUse => true
      await load();
    } catch (e) {
      clearActorId();
      setErr(e.message || "Actor ID inválido o sin acceso.");
    } finally {
      setBusy(false);
    }
  }

  async function registerSelf(courtId) {
    // Optimistic: show the user in the slot immediately
    setData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        courts: prev.courts.map((c) =>
          c.court_id !== courtId ? c : {
            ...c,
            occupied: c.occupied + 1,
            available: Math.max(0, c.available - 1),
            players: [
              ...c.players,
              {
                registration_id: `__opt_${Date.now()}`,
                name: currentUser?.full_name || "Yo",
                type: "USER",
                player_level: null,
                avatar_url: currentUser?.avatar_url || null,
              },
            ],
          }
        ),
      };
    });

    setErr("");
    try {
      const r = await apiFetch(`/events/${data.event.id}/register`, {
        method: "POST",
        body: { court_id: courtId },
      });
      const courtName = data.courts.find((c) => c.court_id === courtId)?.name;
      toast(
        r?.status === "WAITLIST"
          ? { kind: "info", title: "En espera", text: `Te anotamos en espera (puesto ${r.waitlist_position || "?"}).` }
          : { kind: "success", title: "¡Adentro!", text: courtName ? `Estás en ${courtName}.` : "Tu lugar quedó confirmado." }
      );
      await load();
    } catch (e) {
      await load(); // revert optimistic state
      setErr(e.message);
    }
  }

  // Partido completo: el alta a una cancha llena y abierta queda en WAITLIST.
  async function joinWaitlist(courtId) {
    setErr("");
    setBusy(true);
    try {
      const r = await apiFetch(`/events/${data.event.id}/register`, {
        method: "POST",
        body: { court_id: courtId },
      });
      toast(
        r?.status === "WAITLIST"
          ? { kind: "info", title: "En espera", text: `Te anotamos en espera (puesto ${r.waitlist_position || "?"}).` }
          : { kind: "success", title: "¡Adentro!", text: "Justo se liberó un lugar y quedaste confirmado." }
      );
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function registerGuest() {
    setErr("");
    setBusy(true);
    try {
      await apiFetch(`/events/${data.event.id}/guests`, {
        method: "POST",
        body: { guest_name: guestName, court_id: selectedCourtId },
      });
      setGuestName("");
      toast({ kind: "success", title: "Invitado confirmado", text: "Quedó registrado en la cancha." });
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  // Devuelve true si el server pide que la baja se pida (409 DROP_NEEDS_APPROVAL): en
  // ese caso no muestra el error, y quien llama abre la hoja.
  async function cancelReg(registrationId, successText = "Se dio de baja la inscripción.") {
    setErr("");
    setBusy(true);
    try {
      await apiFetch(`/registrations/${registrationId}/cancel`, { method: "POST" });
      toast({ kind: "success", title: "Listo", text: successText });
      await load();
      return false;
    } catch (e) {
      if (isDropNeedsApproval(e)) return true;
      setErr(e.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  // Hoja "¿No podés ir el {día}?" / "¿{Invitado} no puede ir?".
  function askDrop(reg, isMe) {
    drops.ask({
      registrationId: reg.registration_id,
      startsAt: data?.event?.starts_at,
      guestName: isMe ? null : shortName(reg.name),
    });
  }

  // "No puedo ir" / "Quitar" en una fila de cancha. Dentro de la ventana (y sin una
  // pedida abierta) abre la hoja de pedir la baja en vez de la confirmación.
  function askCancel(reg, { court, isMe }) {
    const drop = dropStateOf(reg);
    if (drop.needsApproval && !isPending(drop.request)) {
      askDrop(reg, isMe);
      return;
    }
    setPendingCancel({ reg, court, isMe, inWaitlist: false });
  }

  async function confirmPendingCancel() {
    const pc = pendingCancel;
    if (!pc) return;
    const text = pc.isMe
      ? (pc.inWaitlist ? "Saliste de la lista de espera." : "Liberaste tu lugar.")
      : `Sacaste a ${shortName(pc.reg.name)}.`;
    const needsApproval = await cancelReg(pc.reg.registration_id, text);
    setPendingCancel(null);
    if (needsApproval) {
      // Dato viejo: la baja ya hay que pedirla. Se abre la hoja y se refrescan las filas.
      askDrop(pc.reg, pc.isMe);
      load();
    }
  }

  async function moveReg(registrationId, toCourtId) {
    const courts = data?.courts || [];
    const player = courts.flatMap((c) => c.players).find((p) => p.registration_id === registrationId);
    const to = courts.find((c) => c.court_id === toCourtId);
    setErr("");
    setBusy(true);
    try {
      await apiFetch(`/registrations/${registrationId}/move`, {
        method: "POST",
        body: { to_court_id: toCourtId },
      });
      toast({ title: `${shortName(player?.name) || "El jugador"} pasó a ${to?.name || "la otra cancha"}` });
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenPlayerCard(courtId, player) {
    setSelectedPlayer({
      court_id: courtId,
      registration_id: player.registration_id,
      type: player.type,
      name: player.name,
      player_level: player.player_level || null,
      avatar_url: player.avatar_url || null,
    });
    setPlayerCardOpen(true);
    await playerCards.load(courtId, { registrationId: player.registration_id });
  }

  // Otro partido: se cierra la ficha (el caché de usePlayerCards se vacía solo).
  useEffect(() => {
    setPlayerCardOpen(false);
    setSelectedPlayer(null);
  }, [data?.event?.id]);

  // -------- Login screen --------
  if (!canUse) {
    if (authHydrating) {
      return (
        <div className="app-page px-4 py-8">
          <div className="mx-auto max-w-6xl">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.05fr_1fr]">
              <div className="app-card h-80 animate-pulse bg-white/[0.06]" />
              <div className="app-card h-80 animate-pulse bg-white/[0.06]" />
            </div>
          </div>
        </div>
      );
    }

    return (
      <AuthLayout
        hero={<BrandHero onUnlockDebug={() => setShowDebug(true)} />}
        card={
          <AuthFlowCard
            busy={busy}
            err={err}
            clearError={() => setErr("")}
            loginMode={loginMode}
            setLoginMode={setLoginMode}
            phone={phone}
            setPhone={setPhone}
            pin={pin}
            setPin={setPin}
            fullName={fullName}
            setFullName={setFullName}
            onLogin={onPinLogin}
            onRegister={onPinRegister}
            authState={authState}
            onPhoneContinue={onPhoneContinue}
            onRequestUnlock={onRequestUnlock}
            unlockRequested={unlockRequested}
            resetPin={resetPin}
            setResetPin={setResetPin}
            onResetPin={onResetPin}
            actorDraft={actorDraft}
            setActorDraft={setActorDraft}
            onSaveActor={onSaveActor}
            showDebug={showDebug}
          />
        }
        footer="Work in progress • Tercer Tiempo FC (Canchas)"
      />
    );
  }

  // -------- Main screen --------
  const event = data?.event;
  const courts = data?.courts || [];
  const totalCap = courts.reduce((a, c) => a + (c.capacity || 0), 0);
  const totalOcc = courts.reduce((a, c) => a + (c.occupied || 0), 0);
  const waitlist = data?.waitlist || [];
  const viewer = data?.viewer || {};
  // currentUser.id es el uuid; actorUserId es el token de sesión.
  const viewerId = currentUser?.id ? String(currentUser.id) : "";
  const canManageCourt = (courtId) =>
    canManageReg || !!viewer.is_event_captain || (viewer.captain_court_ids || []).includes(courtId);
  const myCourtReg = viewerId
    ? courts.some((c) => c.players.some((p) => p.type === "USER" && p.user_id === viewerId))
    : false;
  const myWaitIndex = viewerId ? waitlist.findIndex((w) => w.type === "USER" && w.user_id === viewerId) : -1;
  const viewerRegistered = myCourtReg || myWaitIndex >= 0;
  const openCourts = courts.filter((c) => c.is_open);
  const canJoinWaitlist =
    event?.status === "OPEN" && !viewerRegistered && openCourts.length > 0 && openCourts.every((c) => c.available <= 0);
  const guestLimit = appConfig?.guestLimitPerUser ?? 5;
  const myGuestCount = viewerId
    ? courts.reduce((n, c) => n + c.players.filter((p) => p.type === "GUEST" && p.created_by_user_id === viewerId).length, 0)
    : 0;
  const guestLimitReached = !canManageReg && myGuestCount >= guestLimit;
  const selectedCard = selectedPlayer
    ? playerCards.view(selectedPlayer.court_id, selectedPlayer.registration_id)
    : null;

  return (
    <>
    <div className="page-enter app-page">
      <div className="mx-auto max-w-6xl px-4 py-6">
        <header className="flex items-center gap-3">
          <img src={BRAND_LOGO_URL} alt="" className="h-10 w-10 shrink-0 rounded-2xl bg-white/10 object-cover p-1" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-semibold">Tercer Tiempo FC</h1>
            {showDebug && (
              <div className="mt-0.5 break-all text-xs text-white/60 sm:text-sm">
                Actor: <code className="text-white/80">{actorUserId}</code>
              </div>
            )}
          </div>
          <InstallPwaButton className="shrink-0" />
          <button
            type="button"
            onClick={load}
            disabled={busy}
            aria-label={busy ? "Actualizando" : "Actualizar"}
            title="Actualizar"
            data-testid="app-refresh-btn"
            className="focus-ring -mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white/75 hover:bg-white/10 hover:text-white disabled:opacity-60"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={cn("h-5 w-5", busy && "motion-safe:animate-spin")}
            >
              <path d="M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7" />
            </svg>
          </button>
        </header>

        {err ? (
          <Banner kind="error" title="Error" onClose={() => setErr("")}>
            {err}
          </Banner>
        ) : null}

        <VotesNotice count={pendingRatingsCount} className="mt-4" />

        {/* Con un solo partido abierto no hay nada que elegir. */}
        {openEvents.some((ev) => ev.id !== selectedEventId) && (
          <nav aria-label="Partidos" className="mt-4 flex flex-wrap gap-2">
            {openEvents.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => selectEvent(ev.id)}
                aria-pressed={ev.id === selectedEventId}
                data-testid={`app-event-select-${ev.id}`}
                className={cn(
                  "focus-ring min-h-[44px] max-w-full break-words rounded-xl border px-3 py-2 text-left text-sm font-semibold leading-snug transition-colors",
                  ev.id === selectedEventId
                    ? "border-emerald-400/60 bg-emerald-400/10 text-white"
                    : "border-white/10 bg-white/5 text-white/80 hover:bg-white/10"
                )}
              >
                {ev.title}
                {ev.status !== "OPEN" && <span className="ml-2 font-normal text-amber-300">Cerrado</span>}
              </button>
            ))}
          </nav>
        )}

        {!event ? (
          <Banner kind="info" title="Sin evento abierto">
            No hay evento OPEN en este momento.
          </Banner>
        ) : (
          <>
            {/* 0e: "Tu baja del jueves fue aceptada." mientras el partido no se finalice. */}
            <DropAcceptedNotice
              resolutions={viewer.drop_resolutions}
              startsAt={event.starts_at}
              className="mt-5"
            />

            <section className="mt-5" data-testid="event-active-header">
              <h2 className="break-words text-2xl font-semibold leading-tight" data-testid="event-active-title">{event.title}</h2>
              <p className="mt-1 text-base text-white/75">
                {[dateTimeLabel(event.starts_at), event.location_name].filter(Boolean).join(" · ")}
              </p>
              <p className="mt-1 text-base font-semibold tabular-nums">
                {totalOcc}/{totalCap} anotados
                {waitlist.length > 0 && <span className="font-normal text-white/75"> · {waitlist.length} en espera</span>}
              </p>
              {event.description && (
                <p
                  className="mt-2 max-w-prose whitespace-pre-line text-sm text-white/75"
                  data-testid="event-active-description"
                >
                  {event.description}
                </p>
              )}
            </section>

            {event.status === "CLOSED" && (
              <div className="mt-5 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200" data-testid="event-closed-banner">
                Este partido está cerrado para nuevas inscripciones. Si necesitás un cambio, hablá con quien organiza.
              </div>
            )}

            {/* PTR indicator */}
            {pulling && pullY > 20 && (
              <div
                className="flex justify-center py-2 transition-all"
                style={{ height: pullY * 0.6 }}
              >
                <div className="ptr-spinner h-5 w-5 rounded-full border-2 border-white/20 border-t-white/70" />
              </div>
            )}

            {/* Skeleton during initial load */}
            {!event && busy && (
              <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                <SkeletonCourtCard />
                <SkeletonCourtCard />
              </div>
            )}

            {courts.some((c) => c.players.length > 0 && canManageCourt(c.court_id)) && (
              <p className="mt-4 text-sm text-white/65">Tocá a un jugador para moverlo o quitarlo.</p>
            )}

            {/* Canchas: una debajo de la otra, cada una con su alto. De costado se veía una sola
                y las cortas quedaban estiradas hasta la más larga. */}
            <div
              className="mt-3 grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3"
              {...ptrHandlers}
            >
              {courts.map((c) => (
                <CourtCard
                  key={c.court_id}
                  court={c}
                  courts={courts}
                  busy={busy}
                  eventStatus={event.status}
                  onRegisterSelf={setConfirmCourtId}
                  onCancel={askCancel}
                  onMove={moveReg}
                  onPlayerClick={handleOpenPlayerCard}
                  canManage={canManageCourt(c.court_id)}
                  dragRef={dragRef}
                  viewerId={viewerId}
                  viewerRegistered={viewerRegistered}
                  dropBusy={drops.busy}
                  onAskDrop={askDrop}
                  onWithdrawDrop={(reg, isMe) => drops.withdraw(reg.registration_id, isMe ? null : shortName(reg.name))}
                />
              ))}
            </div>

            {(waitlist.length > 0 || canJoinWaitlist) && (
              <div className="mt-5 rounded-3xl border border-white/10 bg-white/5 p-5 shadow-xl shadow-black/10" data-testid="waitlist-section">
                <div className="text-base font-semibold">
                  Lista de espera{waitlist.length > 0 ? ` (${waitlist.length})` : ""}
                </div>

                {canJoinWaitlist && (
                  <div className="mt-3">
                    <div className="text-sm text-white/70">No quedan lugares. Si alguien se baja, entrás solo.</div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => joinWaitlist(openCourts[0].court_id)}
                      data-testid="waitlist-join-btn"
                      className="mt-3 w-full rounded-2xl bg-emerald-500 px-4 py-3 text-base font-semibold text-black hover:bg-emerald-400 disabled:opacity-40"
                    >
                      Anotarme en espera
                    </button>
                  </div>
                )}

                {myWaitIndex >= 0 && (
                  <div className="mt-3 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100" data-testid="waitlist-my-position">
                    Estás {myWaitIndex + 1}.º en la espera. Entrás solo si alguien se baja.
                  </div>
                )}

                {waitlist.length > 0 && (
                  <ol className="mt-3">
                    {waitlist.map((w, i) => {
                      const isMe = !!viewerId && w.type === "USER" && w.user_id === viewerId;
                      return (
                        <li
                          key={w.registration_id}
                          data-testid={`waitlist-row-${w.registration_id}`}
                          className="flex min-h-[44px] items-center gap-3 border-t border-white/10 py-2 first:border-t-0"
                        >
                          <span className="w-6 shrink-0 text-sm tabular-nums text-white/60">{i + 1}.º</span>
                          <span className="min-w-0 flex-1 break-words text-base">
                            {w.name}{isMe ? " (vos)" : ""}
                          </span>
                          {(isMe || canManageReg) && (
                            <button
                              type="button"
                              disabled={busy}
                              data-testid={`waitlist-cancel-${w.registration_id}`}
                              onClick={() => setPendingCancel({ reg: w, court: null, isMe, inWaitlist: true })}
                              className={cn(BTN_SECONDARY, "shrink-0 px-3 text-sm")}
                            >
                              {isMe ? "Salir" : "Quitar"}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            )}

            {event.status === "OPEN" && (
              <div className="mt-5 rounded-3xl border border-white/10 bg-white/5 p-5 shadow-xl shadow-black/10">
                <div>
                  <div className="text-base font-semibold">Anotar invitado</div>
                  <div className="mt-1 text-sm text-white/60" data-testid="guest-limit-hint">
                    {canManageReg
                      ? "Sin límite, mientras haya lugar en la cancha."
                      : guestLimitReached
                        ? `Llegaste al máximo de ${guestLimit} invitados para este partido.`
                        : `Podés sumar hasta ${guestLimit} invitados. Te quedan ${guestLimit - myGuestCount}.`}
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="md:col-span-1">
                    <label className="text-xs font-semibold uppercase tracking-wide text-white/50">Nombre</label>
                    <input
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      placeholder="Ej: Franco"
                      data-testid="guest-name-input"
                      className={cn(
                        "mt-2 w-full rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-base text-white",
                        "placeholder:text-white/30",
                        "focus:outline-none focus:ring-2 focus:ring-white/20"
                      )}
                    />
                  </div>

                  <div className="md:col-span-1">
                    <label className="text-xs font-semibold uppercase tracking-wide text-white/50">Cancha</label>
                    <select
                      value={selectedCourtId}
                      onChange={(e) => setSelectedCourtId(e.target.value)}
                      data-testid="guest-court-select"
                      aria-label="Cancha"
                      className={cn(
                        "mt-2 w-full rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-base text-white",
                        "focus:outline-none focus:ring-2 focus:ring-white/20"
                      )}
                    >
                      {courts.map((c) => (
                        <option key={c.court_id} value={c.court_id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="md:col-span-1 md:flex md:items-end">
                    <button
                      disabled={busy || guestName.trim().length < 2 || guestLimitReached}
                      onClick={registerGuest}
                      data-testid="guest-submit-btn"
                      className={cn(
                        "w-full rounded-2xl bg-emerald-500 px-4 py-3 text-base font-semibold text-black",
                        "hover:bg-emerald-400",
                        "disabled:cursor-not-allowed disabled:opacity-40"
                      )}
                    >
                      Confirmar invitado
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        <div className="pb-10" />
      </div>
    </div>

    {/* Hojas y diálogos: van por portal a #overlay-root (src/design/ui/overlay) */}
    <PlayerCardSheet
      open={playerCardOpen}
      onClose={() => setPlayerCardOpen(false)}
      loading={selectedCard?.loading || false}
      error={selectedCard?.error || ""}
      selectedPlayer={selectedPlayer}
      cardData={selectedCard?.cardData || null}
    />

    {/* Confirmar baja (propia, de un invitado o de otro jugador) */}
    {(() => {
      const pc = pendingCancel;
      if (!pc) return null;
      const name = shortName(pc.reg.name);
      const next = waitlist.find((w) => w.registration_id !== pc.reg.registration_id);
      const takesIt = !pc.inWaitlist && next && pc.court?.is_open ? shortName(next.name) : "";
      let title, body, confirmLabel, cancelLabel;
      if (pc.isMe && pc.inWaitlist) {
        title = "¿Salís de la lista de espera?";
        body = "Si después querés volver, entrás al final.";
        confirmLabel = "Sí, salir";
        cancelLabel = "Me quedo";
      } else if (pc.isMe) {
        title = "¿Liberás tu lugar?";
        body = takesIt
          ? `Lo toma ${takesIt}, que está primero en la espera. Si después querés volver, entrás al final.`
          : "Tu lugar queda libre para otro.";
        confirmLabel = "Sí, liberar mi lugar";
        cancelLabel = "Me quedo";
      } else if (pc.inWaitlist) {
        title = `¿Sacás a ${name} de la lista de espera?`;
        body = "";
        confirmLabel = "Sí, sacar";
        cancelLabel = "Cancelar";
      } else {
        title = `¿Sacás a ${name} del partido?`;
        body = takesIt ? `Su lugar lo toma ${takesIt}, que está primero en la espera.` : "Su lugar queda libre.";
        confirmLabel = "Sí, sacar";
        cancelLabel = "Cancelar";
      }
      return (
        <Dialog
          open
          title={title}
          confirmLabel={confirmLabel}
          cancelLabel={cancelLabel}
          tone={pc.isMe ? "default" : "danger"}
          busy={busy}
          onConfirm={confirmPendingCancel}
          onCancel={() => setPendingCancel(null)}
        >
          {body}
        </Dialog>
      );
    })()}

    {/* 0e: "Pedir la baja" (dentro de la ventana) */}
    {drops.sheet}

    {/* Confirm registration modal */}
    {(() => {
      const confirmCourt = confirmCourtId ? courts.find((c) => c.court_id === confirmCourtId) : null;
      return (
        <Dialog
          open={!!confirmCourt}
          title="¿Estás seguro de anotarte?"
          confirmLabel="Confirmar"
          onConfirm={() => { const id = confirmCourtId; setConfirmCourtId(null); registerSelf(id); }}
          onCancel={() => setConfirmCourtId(null)}
          confirmTestId="register-confirm-btn"
          cancelTestId="register-cancel-btn"
        >
          <p>Te vas a inscribir en la siguiente cancha:</p>
          <div className="mt-3 rounded-2xl border border-white/10 bg-white/5 p-4 text-left">
            <div className="text-base font-semibold text-white">{confirmCourt?.name}</div>
            <div className="mt-1 flex items-center gap-3 text-sm text-white/60">
              <span>{confirmCourt?.occupied}/{confirmCourt?.capacity} anotados</span>
              <span className="text-emerald-400">
                {confirmCourt?.available} lugar{confirmCourt?.available !== 1 ? "es" : ""} libre{confirmCourt?.available !== 1 ? "s" : ""}
              </span>
            </div>
          </div>
        </Dialog>
      );
    })()}
  </>
  );
}

