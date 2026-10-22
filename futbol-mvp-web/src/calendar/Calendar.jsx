import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiFetch, cn } from "./api.js";
import CalendarItem from "./CalendarItem.jsx";
import CalendarItemSheet from "./CalendarItemSheet.jsx";
import AdminCreateMenu from "./AdminCreateMenu.jsx";
import AdminAnnouncementForm from "./AdminAnnouncementForm.jsx";
import { usePermissions } from "../permissions/usePermissions.js";
import Fab from "../shell/Fab.jsx";
import { toast } from "../design/ui/overlay/index.js";

function getActorId() {
  return localStorage.getItem("actorUserId") || localStorage.getItem("actor_id") || "";
}

export default function Calendar() {
  const navigate = useNavigate();
  const [tab, setTab] = useState("upcoming"); // "upcoming" | "past"
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [openItem, setOpenItem] = useState(null);
  const [adminMenuOpen, setAdminMenuOpen] = useState(false);
  const [announcementFormOpen, setAnnouncementFormOpen] = useState(false);

  const { can } = usePermissions();
  // El boton flotante de "agregar" requiere gestionar calendario o crear eventos.
  const canCreate = can("calendar.manage") || can("events.create");

  const load = useCallback(async () => {
    setErr("");
    setLoading(true);
    try {
      const includePast = tab === "past";
      const res = await apiFetch(`/me/calendar?include_past=${includePast}`);
      setData(res);
    } catch (e) {
      setErr(e.message || "No se pudo cargar el calendario.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    if (!getActorId()) {
      navigate("/");
      return;
    }
    load();
  }, [load, navigate]);

  const groupedByDay = useMemo(() => {
    const items = data?.items || [];
    const map = new Map();
    for (const it of items) {
      const key = it.day_label || "Sin fecha";
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(it);
    }
    return Array.from(map.entries()); // preserves order
  }, [data]);

  // La hoja muestra la versión recargada del ítem: después de pedir o retirar una baja
  // (0e) sigue abierta y tiene que reflejar el estado nuevo.
  const shownItem = useMemo(() => {
    if (!openItem) return null;
    if (!data) return openItem; // cargando o con error: se muestra lo que había
    return (
      (data.items || []).find((it) => it.type === openItem.type && it.source_id === openItem.source_id) ||
      null
    );
  }, [openItem, data]);

  // Si después de recargar el ítem ya no está (p. ej. un organizador aceptó la baja), la
  // hoja no muestra el estado viejo: se cierra y avisa.
  useEffect(() => {
    if (openItem && data && !shownItem) {
      setOpenItem(null);
      toast({ kind: "info", title: "Ya no estás anotado en este partido." });
    }
  }, [openItem, data, shownItem]);

  return (
    <div className="page-enter min-h-screen bg-gradient-to-br from-gray-900 via-gray-800 to-gray-900 px-4 py-6">
      <div className="mx-auto max-w-lg">
        {/* Header */}
        <div className="mb-4 flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-white">Mi Calendario</h1>
        </div>

        {/* Tabs */}
        <div className="mb-5 inline-flex rounded-xl border border-white/10 bg-white/5 p-1">
          {[
            { key: "upcoming", label: "Proximos" },
            { key: "past", label: "Pasados" },
          ].map((t) => (
            <button
              key={t.key}
              onClick={() => {
                if (t.key === tab) return;
                setData(null);
                setTab(t.key);
              }}
              className={cn(
                "rounded-lg px-4 py-1.5 text-sm font-semibold transition",
                tab === t.key
                  ? "bg-white text-black"
                  : "text-white/70 hover:text-white",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {err && (
          <div className="mb-4 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">
            {err}
          </div>
        )}

        {/* Al refrescar (después de una baja, por ejemplo) la lista queda montada: así el
            foco puede volver al ítem que abrió la hoja. "Cargando" solo sin datos. */}
        {loading && !data ? (
          <div className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center text-white/50">
            Cargando...
          </div>
        ) : groupedByDay.length === 0 ? (
          <EmptyState tab={tab} />
        ) : (
          <div className="space-y-5 pb-24">
            {groupedByDay.map(([day, items]) => (
              <section key={day}>
                <div className="mb-2 text-[11px] font-bold uppercase tracking-widest text-white/40">
                  {day}
                </div>
                <div className="space-y-2">
                  {items.map((it) => (
                    <CalendarItem
                      key={`${it.type}:${it.source_id}`}
                      item={it}
                      onClick={setOpenItem}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {/* Admin FAB */}
      {canCreate && (
        <Fab onClick={() => setAdminMenuOpen(true)} label="Agregar al calendario" testId="calendar-fab">
          +
        </Fab>
      )}

      {/* Sheets / Modals */}
      <CalendarItemSheet
        item={shownItem}
        onClose={() => setOpenItem(null)}
        onAfterAction={load}
      />
      <AdminCreateMenu
        open={adminMenuOpen}
        onClose={() => setAdminMenuOpen(false)}
        onCreateAnnouncement={() => setAnnouncementFormOpen(true)}
      />
      <AdminAnnouncementForm
        open={announcementFormOpen}
        onClose={() => setAnnouncementFormOpen(false)}
        onSaved={load}
      />
    </div>
  );
}

function EmptyState({ tab }) {
  if (tab === "past") {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center">
        <div className="mb-2 text-3xl">📭</div>
        <div className="text-sm font-semibold text-white">Sin historial reciente</div>
        <div className="mt-1 text-xs text-white/50">
          Aca van a aparecer los partidos y eventos pasados.
        </div>
      </div>
    );
  }
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center">
      <div className="mb-2 text-3xl">📅</div>
      <div className="text-sm font-semibold text-white">No tenes nada agendado</div>
      <div className="mt-1 text-xs text-white/50">
        Cuando te anotes a un evento o a un torneo, lo vas a ver aca.
      </div>
    </div>
  );
}
