import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { clearSession, handleAuthFailure } from "./authSession.js";
import { cn } from "./design/cn.js";
import Switch from "./design/ui/Switch.jsx";
import { BTN_PRIMARY, BTN_SECONDARY } from "./design/ui/buttons.js";
import { Dialog, toast } from "./design/ui/overlay/index.js";
import { AVISOS_CHANGED_EVENT } from "./shell/events.js";
import VotesNotice from "./features/avisos/VotesNotice.jsx";
import GameProfile from "./features/playerCard/GameProfile.jsx";
import { PLAYER_LEVEL_LABELS, initials } from "./features/playerCard/playerLabels.js";

const API_BASE = (
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_API_BASE_URL ||
  ""
).trim();
const AVATAR_MAX_MB = Number(import.meta.env.VITE_AVATAR_MAX_MB || 8);
const AVATAR_MAX_BYTES = Math.max(1, AVATAR_MAX_MB) * 1024 * 1024;

const ROLE_LABELS = { super_admin: "Super admin", admin: "Admin", captain: "Capitán", user: "Jugador" };

const FIELD =
  "w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-base text-white placeholder:text-white/40 focus:border-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400/25";

function getActorId() {
  return localStorage.getItem("actorUserId") || localStorage.getItem("actor_id") || "";
}

async function apiFetch(path, { method = "GET", body } = {}) {
  const actor = getActorId();
  if (!actor) throw new Error("No autenticado.");

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      "X-Actor-User-Id": actor,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401) {
    handleAuthFailure();
    throw new Error("Sesión expirada.");
  }

  const contentType = res.headers.get("content-type") || "";
  const isJson = contentType.includes("application/json");
  const data = isJson ? await res.json().catch(() => null) : await res.text().catch(() => "");

  if (!res.ok) {
    const detail = data?.detail ?? data?.message ?? data;
    throw new Error(typeof detail === "string" ? detail : `HTTP ${res.status}`);
  }
  return data;
}

async function apiUpload(path, file) {
  const actor = getActorId();
  if (!actor) throw new Error("No autenticado.");

  const formData = new FormData();
  formData.append("file", file);

  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "X-Actor-User-Id": actor },
    body: formData,
  });

  if (res.status === 401) {
    handleAuthFailure();
    throw new Error("Sesión expirada.");
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.detail || `HTTP ${res.status}`);
  }
  return data;
}

function Field({ id, label, hint, children }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-white/75">{label}</label>
      {children}
      {hint ? <p id={`${id}-hint`} className="mt-1.5 text-sm text-white/60">{hint}</p> : null}
    </div>
  );
}

export default function Profile() {
  const navigate = useNavigate();
  const fileInputRef = useRef(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // El valor elegido mientras se guarda; null = vale el del usuario.
  const [rankingPending, setRankingPending] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);

  const [user, setUser] = useState(null);
  const [roles, setRoles] = useState([]);

  const [userRating, setUserRating] = useState(null);
  const [ratingFailed, setRatingFailed] = useState(false);
  const [attributesProfile, setAttributesProfile] = useState([]);
  const [pendingCount, setPendingCount] = useState(0);

  const [fullName, setFullName] = useState("");
  const [nickname, setNickname] = useState("");
  const [email, setEmail] = useState("");
  const [playerLevel, setPlayerLevel] = useState("RECREATIVO");

  // Cada pedido por su lado: si uno falla, los otros se muestran igual, y un error no se
  // disfraza de "no tenés votos". attributesProfile null = no se pudo cargar.
  const loadGame = useCallback(async (userId) => {
    const [rating, attrs, pending] = await Promise.allSettled([
      apiFetch(`/users/${userId}/rating`),
      apiFetch(`/users/${userId}/ratings/attributes`),
      apiFetch("/ratings/pending"),
    ]);
    setRatingFailed(rating.status === "rejected");
    setUserRating(rating.value?.participates ? rating.value : null);
    setAttributesProfile(attrs.status === "rejected" ? null : attrs.value?.profile || []);
    setPendingCount(pending.value?.total_pending || 0);
  }, []);

  useEffect(() => {
    async function loadProfile() {
      try {
        const data = await apiFetch("/me");
        setUser(data.user);
        setRoles(data.roles || []);
        setFullName(data.user.full_name || "");
        setNickname(data.user.nickname || "");
        setEmail(data.user.email || "");
        setPlayerLevel(data.user.player_level || "RECREATIVO");

        await loadGame(data.user.id || getActorId());
      } catch (e) {
        toast({ kind: "error", title: "Error", text: e.message });
        if (e.message.includes("No autenticado")) {
          navigate("/");
        }
      } finally {
        setLoading(false);
      }
    }
    loadProfile();
  }, [navigate, loadGame]);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const data = await apiFetch("/me", {
        method: "PATCH",
        body: {
          full_name: fullName,
          nickname,
          email,
          player_level: playerLevel,
        },
      });
      setUser(data.user);
      setPlayerLevel(data.user.player_level || "RECREATIVO");
      toast({ kind: "success", title: "Guardado", text: "Perfil actualizado." });

      await loadGame(data.user.id || getActorId());
    } catch (e) {
      toast({ kind: "error", title: "Error", text: e.message });
    } finally {
      setSaving(false);
    }
  }

  // Se guarda al tocarlo, sin pasar por "Guardar cambios": no toca lo que se esté editando
  // en el formulario. El aviso trae Deshacer por si fue sin querer.
  async function saveRanking(on, { undoable = true } = {}) {
    if (rankingPending !== null) return; // sin `disabled`: le sacaría el foco al switch
    setRankingPending(on);
    try {
      const data = await apiFetch("/me", { method: "PATCH", body: { ranking_opt_in: on } });
      await loadGame(data.user.id || getActorId());
      setUser((prev) => ({ ...prev, ranking_opt_in: data.user.ranking_opt_in }));
      window.dispatchEvent(new Event(AVISOS_CHANGED_EVENT)); // los votos pendientes cuentan como aviso
      toast({
        title: on ? "Participás del ranking" : "Saliste del ranking",
        text: on ? "" : "Los votos que ya recibiste no se borran.",
        action: undoable ? { label: "Deshacer", onClick: () => saveRanking(!on, { undoable: false }) } : null,
      });
    } catch (e) {
      toast({ kind: "error", title: "No se guardó", text: e.message });
    } finally {
      setRankingPending(null);
    }
  }

  async function handleAvatarChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast({ kind: "error", title: "Error", text: "Elegí una imagen." });
      return;
    }
    if (file.size > AVATAR_MAX_BYTES) {
      toast({
        kind: "error",
        title: "Error",
        text: `La imagen no puede superar ${AVATAR_MAX_MB}MB.`,
      });
      return;
    }

    setUploading(true);
    try {
      const data = await apiUpload("/me/avatar", file);
      setUser((u) => ({ ...u, avatar_url: data.avatar_url }));
      toast({ kind: "success", title: "Foto actualizada" });
    } catch (e) {
      toast({ kind: "error", title: "Error", text: e.message });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleDeleteAvatar() {
    if (!user?.avatar_url) return;
    setUploading(true);
    try {
      await apiFetch("/me/avatar", { method: "DELETE" });
      setUser((u) => ({ ...u, avatar_url: null }));
      toast({ kind: "success", title: "Foto eliminada" });
    } catch (e) {
      toast({ kind: "error", title: "Error", text: e.message });
    } finally {
      setUploading(false);
    }
  }

  if (loading) {
    return (
      <div className="app-page flex items-center justify-center">
        <p className="text-white/65">Cargando perfil…</p>
      </div>
    );
  }

  const shownRoles = roles.filter((r) => String(r).toLowerCase() !== "user");

  return (
    <div className="page-enter app-page">
      <div className="mx-auto max-w-lg px-4 py-6">
        <h1 className="text-2xl font-semibold">Perfil</h1>

        {/* Foto, nombre y roles */}
        <section className="mt-5 flex items-center gap-4">
          <div className="relative shrink-0">
            {user?.avatar_url ? (
              <img src={user.avatar_url} alt="Tu foto" className="h-20 w-20 rounded-full object-cover ring-2 ring-white/15" />
            ) : (
              <div aria-hidden="true" className="grid h-20 w-20 place-items-center rounded-full bg-white/10 text-2xl font-semibold">
                {initials(user?.full_name)}
              </div>
            )}
            {uploading && (
              <div className="absolute inset-0 grid place-items-center rounded-full bg-black/60">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-semibold">{user?.nickname || user?.full_name}</p>
            {shownRoles.length > 0 && (
              <p className="truncate text-sm text-white/65">
                {shownRoles.map((r) => ROLE_LABELS[String(r).toLowerCase()] || r).join(" · ")}
              </p>
            )}
            <input ref={fileInputRef} type="file" accept="image/*" onChange={handleAvatarChange} className="hidden" />
            <div className="-ml-2 mt-1 flex flex-wrap">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="focus-ring min-h-[44px] rounded-xl px-2 text-sm font-semibold text-emerald-300 hover:text-emerald-200 disabled:opacity-50"
              >
                {user?.avatar_url ? "Cambiar foto" : "Subir foto"}
              </button>
              {user?.avatar_url && (
                <button
                  type="button"
                  onClick={handleDeleteAvatar}
                  disabled={uploading}
                  className="focus-ring min-h-[44px] rounded-xl px-2 text-sm font-semibold text-rose-300 hover:text-rose-200 disabled:opacity-50"
                >
                  Eliminar foto
                </button>
              )}
            </div>
          </div>
        </section>

        {user?.ranking_opt_in && <VotesNotice count={pendingCount} className="mt-5" />}

        {/* Lo que ya está guardado, no lo que se está editando abajo. */}
        <section className="mt-5 rounded-2xl border border-white/10 bg-white/5 p-4">
          <h2 className="mb-3 text-base font-semibold">Perfil de juego</h2>
          {user?.ranking_opt_in && (
            <GameProfile
              rating={userRating}
              profile={attributesProfile}
              level={user.player_level}
              emptyText={
                ratingFailed
                  ? "No pudimos cargar tu puntaje. Probá de nuevo en un rato."
                  : "Todavía no recibiste votos. Aparecen acá cuando tus compañeros te votan después de un partido."
              }
            />
          )}
          <div
            className={cn(
              "flex items-center justify-between gap-4",
              user?.ranking_opt_in && "mt-4 border-t border-white/10 pt-4"
            )}
          >
            <div className="min-w-0">
              <p id="profile-ranking" className="text-base font-semibold">Participar del ranking</p>
              <p id="profile-ranking-hint" className="mt-0.5 text-sm text-white/65">
                {user?.ranking_opt_in
                  ? "Votás y te votan después de cada partido."
                  : "No votás ni recibís votos."}
              </p>
            </div>
            <Switch
              checked={rankingPending ?? Boolean(user?.ranking_opt_in)}
              onChange={saveRanking}
              labelledBy="profile-ranking"
              describedBy="profile-ranking-hint"
              testId="profile-ranking-switch"
            />
          </div>
        </section>

        <form onSubmit={handleSave} className="mt-8">
          <h2 className="mb-4 text-base font-semibold">Tus datos</h2>
          <div className="space-y-5">
            <Field id="profile-name" label="Nombre completo">
              <input
                id="profile-name"
                type="text"
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                maxLength={120}
                required
                className={FIELD}
              />
            </Field>

            <Field id="profile-nickname" label="Apodo (opcional)">
              <input
                id="profile-nickname"
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                maxLength={30}
                placeholder="Ej: Messi"
                className={FIELD}
              />
            </Field>

            <Field id="profile-email" label="Email (opcional)">
              <input
                id="profile-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                maxLength={120}
                placeholder="tu@email.com"
                className={FIELD}
              />
            </Field>

            <Field id="profile-phone" label="Teléfono" hint="El teléfono no se puede cambiar.">
              <input
                id="profile-phone"
                type="text"
                value={user?.phone || ""}
                readOnly
                aria-describedby="profile-phone-hint"
                className="w-full cursor-not-allowed rounded-xl border border-white/5 bg-transparent px-4 py-3 text-base text-white/60 focus:outline-none"
              />
            </Field>

            <Field id="profile-level" label="Tu nivel" hint="Lo elegís vos. No depende de los votos.">
              <select
                id="profile-level"
                value={playerLevel}
                onChange={(e) => setPlayerLevel(e.target.value)}
                aria-describedby="profile-level-hint"
                className={FIELD}
              >
                {Object.entries(PLAYER_LEVEL_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </Field>
          </div>

          <button type="submit" disabled={saving} className={cn(BTN_PRIMARY, "mt-6 w-full")}>
            {saving ? "Guardando…" : "Guardar cambios"}
          </button>
        </form>

        <button
          type="button"
          onClick={() => setConfirmLogout(true)}
          data-testid="profile-logout-btn"
          className={cn(BTN_SECONDARY, "mt-3 w-full")}
        >
          Cerrar sesión
        </button>
      </div>

      <Dialog
        open={confirmLogout}
        title="¿Cerrás sesión en este teléfono?"
        confirmLabel="Cerrar sesión"
        cancelLabel="Cancelar"
        onConfirm={() => {
          clearSession();
          window.location.assign("/");
        }}
        onCancel={() => setConfirmLogout(false)}
      />
    </div>
  );
}
