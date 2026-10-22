import { useState, useEffect, useId, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { cn, apiFetch, Banner, StatPill } from './App.jsx'
import TournamentsAdminTab from './TournamentsAdminTab.jsx'
import AdminAnnouncementForm from './calendar/AdminAnnouncementForm.jsx'
import AuditoriaTab from './audit/AuditoriaTab.jsx'
import RolesPermisosTab from './admin/RolesPermisosTab.jsx'
import EventAccessPanel from './features/events/admin/EventAccessPanel.jsx'
import { buildEventShareMessage, shareUrlFromPath, whatsAppHref } from './features/events/admin/shareMessage.js'
import { can, canAccessAdmin } from './permissions/can.js'
import { Dialog, Sheet, SheetFooter, toast, useSheetDirty } from './design/ui/overlay/index.js'
import { approveDropRequest, denyDropRequest, listDropRequests } from './features/drops/api.js'
import { agoLabel, shortDateTime } from './features/drops/dropRule.js'
import { AVISOS_CHANGED_EVENT } from './shell/events.js'

// Tabs del panel: cada una se muestra si el usuario tiene su permiso.
const ADMIN_TABS = [
  { key: 'eventos', label: 'Eventos', perm: 'events.view', testid: 'admin-tab-eventos' },
  { key: 'usuarios', label: 'Usuarios', perm: 'users.view', testid: 'admin-tab-usuarios' },
  { key: 'desbloqueos', label: 'Desbloqueos', perm: 'users.unlock', testid: 'admin-tab-desbloqueos' },
  { key: 'solicitudes', label: 'Solicitudes', perm: 'accounts.review', testid: 'admin-tab-solicitudes' },
  { key: 'bajas', label: 'Bajas', perm: 'registrations.manage', testid: 'admin-tab-bajas' },
  { key: 'auditoria', label: 'Auditoria', perm: 'audit.view', testid: 'admin-tab-auditoria' },
  { key: 'notificaciones', label: 'Notificaciones', perm: 'notifications.view', testid: 'admin-tab-notificaciones' },
  { key: 'torneos', label: 'Torneos', perm: 'tournaments.view', testid: 'admin-tab-torneos' },
  { key: 'calendario', label: 'Calendario', perm: 'calendar.view', testid: 'admin-tab-calendario' },
  { key: 'roles', label: 'Roles y Permisos', perm: 'roles.manage', testid: 'admin-tab-roles' },
]

function localDateTimeToIso(value) {
  const raw = String(value || '').trim()
  if (!raw) return null
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

// Inverso de localDateTimeToIso: llena un <input type="datetime-local"> con hora local.
function isoToLocalDateTime(value) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const WEEKDAYS_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const pad2 = (n) => String(n).padStart(2, '0')

// El backend manda "2026-10-29 22:00:00+00:00": con la "T" también lo entiende Safari.
function parseApiDate(value) {
  if (!value) return null
  const date = new Date(String(value).replace(' ', 'T'))
  return Number.isNaN(date.getTime()) ? null : date
}

// Repetir: misma franja (día y hora) que el evento, la próxima semana que todavía no pasó.
function nextSlotDate(startsAt, now = new Date()) {
  const next = parseApiDate(startsAt)
  if (!next) return null
  do {
    next.setDate(next.getDate() + 7)
  } while (next <= now)
  return next
}

function isPastDate(date, now = new Date()) {
  return !!date && date < now
}

// "jue 29/10"
function slotLabel(date) {
  return `${WEEKDAYS_SHORT[date.getDay()]} ${date.getDate()}/${date.getMonth() + 1}`
}

// Los avisos de éxito del panel van al Toaster global (encima de la barra inferior).
// Los hijos siguen recibiendo `setToast(msg)`.
function notify(msg) {
  if (msg) toast({ title: msg })
}

// Formularios del panel: no se cierran con el fondo si hay cambios, y Esc o la cruz
// preguntan antes de descartar. Mientras hay un request en curso no se cierran.
function FormSheet({ open, onClose, title, busy, children }) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      dismiss="guarded"
      busy={busy}
      width="lg"
      closeTestId="admin-modal-close-btn"
    >
      {children}
    </Sheet>
  )
}

// Dirty genérico: el estado del form contra el inicial.
function useFormDirty(initial, current) {
  useSheetDirty(JSON.stringify(initial) !== JSON.stringify(current))
}

// Botón principal de un formulario del panel, fijo en el footer de la hoja.
// Va fuera del <form> en el DOM: se asocia con form={formId}.
function SubmitFooter({ formId, busy, label, busyLabel = 'Guardando...', testId }) {
  return (
    <SheetFooter>
      <button
        type="submit"
        form={formId}
        disabled={busy}
        data-testid={testId}
        className="min-h-[44px] w-full rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-3 text-base font-semibold text-black disabled:opacity-50"
      >
        {busy ? busyLabel : label}
      </button>
    </SheetFooter>
  )
}

export default function AdminPanel() {
  const navigate = useNavigate()
  const [tab, setTab] = useState('eventos')
  const [err, setErr] = useState('')
  const setToast = notify
  // Los errores de una hoja o un diálogo abiertos: el Banner de la pantalla queda
  // debajo (inerte, tapado por el fondo), así que también van en un toast.
  const showOverlayError = (msg) => {
    setErr(msg)
    toast({ kind: 'error', title: 'No se pudo completar', text: msg })
  }
  const [busy, setBusy] = useState(false)
  const [permissions, setPermissions] = useState(null) // null = cargando, [] = sin permisos
  const has = (code) => can(permissions || [], code)

  // Estado para Eventos
  const [eventsList, setEventsList] = useState([])
  const [activeEvent, setActiveEvent] = useState(null)
  const [showCreateEvent, setShowCreateEvent] = useState(false)
  const [showEditEvent, setShowEditEvent] = useState(false)
  const [showCreateCourt, setShowCreateCourt] = useState(false)
  const [showEditCourt, setShowEditCourt] = useState(false)
  const [selectedEventId, setSelectedEventId] = useState(null)
  const [selectedCourt, setSelectedCourt] = useState(null)
  // Finalizados más recientes: el partido de la semana pasada, para poder repetirlo.
  const [recentPlayed, setRecentPlayed] = useState([])
  // Repetir partido: { source } con el form abierto; { source, created } en el paso Compartir.
  const [repeat, setRepeat] = useState(null)

  // Estado para Usuarios
  const [users, setUsers] = useState([])
  const [searchQuery, setSearchQuery] = useState('')
  const [showCreateUser, setShowCreateUser] = useState(false)
  const [selectedUser, setSelectedUser] = useState(null)
  const [showResetPin, setShowResetPin] = useState(false)
  const [showEditRoles, setShowEditRoles] = useState(false)

  // Modal de confirmación
  const [confirmModal, setConfirmModal] = useState(null)

  // Check access on mount
  useEffect(() => {
    async function checkAccess() {
      try {
        const me = await apiFetch('/me')
        const perms = Array.isArray(me.permissions) ? me.permissions : []

        if (!canAccessAdmin(perms)) {
          setErr('Acceso denegado. No tenés permisos para el panel.')
          setTimeout(() => navigate('/'), 2000)
          return
        }

        setPermissions(perms)

        // Tab inicial: respetar ?focus=calendar|eventos si puede; si no, la primera visible.
        // ?create=1 (el "+" del Calendario) abre además el alta de evento.
        const params = new URLSearchParams(window.location.search)
        const focus = params.get('focus')
        if (focus === 'calendar' && can(perms, 'calendar.view')) {
          setTab('calendario')
          return
        }
        if (focus === 'eventos' && can(perms, 'events.view')) {
          setTab('eventos')
          if (params.get('create') === '1' && can(perms, 'events.create')) {
            setShowCreateEvent(true)
            // Que recargar la página no vuelva a abrir el formulario.
            window.history.replaceState(window.history.state, '', window.location.pathname)
          }
          return
        }
        const firstVisible = ADMIN_TABS.find((t) => can(perms, t.perm))
        if (firstVisible) setTab(firstVisible.key)
      } catch {
        setErr('Acceso denegado. Requiere permisos de administrador.')
        setTimeout(() => navigate('/'), 2000)
      }
    }
    checkAccess()
  }, [])

  // Load lista de eventos (admin). preferEventId (p. ej. el recién creado) gana
  // sobre ?event_id y sobre la selección actual.
  async function loadEvents({ preferEventId } = {}) {
    setBusy(true)
    try {
      const [data, played] = await Promise.all([
        apiFetch('/admin/events'),
        apiFetch('/admin/events?status=FINALIZED&limit=8').catch(() => ({ events: [] })),
      ])
      setEventsList(data.events || [])
      setRecentPlayed(played.events || [])
      const urlEventId = new URLSearchParams(window.location.search).get('event_id') || null
      // Si no hay evento seleccionado, seleccionar el primero (o el último jugado, para repetirlo)
      const firstId = data.events?.[0]?.id || played.events?.[0]?.id
      if (preferEventId) {
        setSelectedEventId(preferEventId)
        await loadEventDetail(preferEventId)
      } else if (urlEventId) {
        setSelectedEventId(urlEventId)
        await loadEventDetail(urlEventId)
      } else if (!selectedEventId && firstId) {
        setSelectedEventId(firstId)
        await loadEventDetail(firstId)
      } else if (selectedEventId) {
        await loadEventDetail(selectedEventId)
      } else {
        setActiveEvent(null)
      }
    } catch (err) {
      setErr(err.message)
    } finally {
      setBusy(false)
    }
  }

  // Load detalle de un evento específico
  async function loadEventDetail(eventId) {
    setBusy(true)
    try {
      const data = await apiFetch(`/admin/events/${eventId}/detail`)
      setActiveEvent(data)
      setSelectedEventId(eventId)
    } catch (err) {
      setErr(err.message)
    } finally {
      setBusy(false)
    }
  }

  // Load usuarios
  async function loadUsers() {
    setBusy(true)
    try {
      const data = await apiFetch(`/admin/users${searchQuery ? `?query=${encodeURIComponent(searchQuery)}` : ''}`)
      setUsers(data.users || [])
    } catch (err) {
      setErr(err.message)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (tab === 'eventos' && has('events.view')) loadEvents()
    if (tab === 'usuarios' && has('users.view')) loadUsers()
    // eslint-disable-next-line
  }, [tab, permissions])

  // Handler: Crear evento
  async function handleCreateEvent(formData) {
    setBusy(true)
    try {
      // Convertir strings vacíos a null para campos opcionales
      const payload = {
        ...formData,
        starts_at: localDateTimeToIso(formData.starts_at),
        close_at: localDateTimeToIso(formData.close_at),
      }
      const created = await apiFetch('/admin/events', {
        method: 'POST',
        body: payload
      })
      setToast('Evento creado exitosamente')
      setShowCreateEvent(false)
      // El evento nuevo queda seleccionado: "+ Crear Cancha" va a él y no al anterior.
      await loadEvents({ preferEventId: created?.event_id })
    } catch (err) {
      showOverlayError(err.message)
    } finally {
      setBusy(false)
    }
  }

  // Handler: Repetir evento (misma franja, acceso y canchas). Los errores los muestra el form.
  async function handleRepeatEvent(sourceEventId, payload) {
    setBusy(true)
    try {
      const created = await apiFetch(`/admin/events/${sourceEventId}/duplicate`, {
        method: 'POST',
        body: payload,
      })
      setRepeat((prev) => ({ ...prev, created }))
      // El evento nuevo queda seleccionado, como al crearlo a mano.
      await loadEvents({ preferEventId: created?.event_id })
    } finally {
      setBusy(false)
    }
  }

  // Handler: Editar evento (titulo, descripcion, fecha, lugar y cierre)
  async function handleUpdateEvent(eventId, formData) {
    setBusy(true)
    try {
      const startsAtIso = localDateTimeToIso(formData.starts_at)
      if (!startsAtIso) {
        showOverlayError('La fecha de inicio no es válida.')
        return
      }
      // Mandamos siempre los 5 campos: null en description/close_at los limpia.
      const payload = {
        title: formData.title.trim(),
        description: formData.description?.trim() || null,
        location_name: formData.location_name.trim(),
        starts_at: startsAtIso,
        close_at: localDateTimeToIso(formData.close_at),
      }
      await apiFetch(`/admin/events/${eventId}`, {
        method: 'PATCH',
        body: payload,
      })
      setToast('Evento actualizado')
      setShowEditEvent(false)
      await loadEvents()
    } catch (err) {
      showOverlayError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function handleToggleVisibility(eventId, nextVisibility) {
    setBusy(true)
    try {
      await apiFetch(`/admin/events/${eventId}/visibility`, {
        method: 'PATCH',
        body: { visibility: nextVisibility },
      })
      setToast(nextVisibility === 'GLOBAL'
        ? 'Evento visible en el calendario de todos.'
        : 'Evento oculto del calendario general.')
      await loadEventDetail(eventId)
    } catch (err) {
      setErr(err.message)
    } finally {
      setBusy(false)
    }
  }

  // Handler: Cerrar evento
  async function handleCloseEvent(eventId) {
    setConfirmModal({
      title: '¿Cerrar evento?',
      message: 'El evento se cerrará y no se podrán agregar más inscripciones desde usuarios regulares.',
      onConfirm: async () => {
        setBusy(true)
        try {
          await apiFetch(`/admin/events/${eventId}/close`, { method: 'POST' })
          setToast('Evento cerrado')
          setConfirmModal(null)
          await loadEvents()
        } catch (err) {
          showOverlayError(err.message)
        } finally {
          setBusy(false)
        }
      }
    })
  }

  // Handler: Reabrir evento
  async function handleReopenEvent(eventId) {
    setConfirmModal({
      title: '¿Reabrir evento?',
      tone: 'default',
      message: 'El evento volverá a estar disponible para inscripciones.',
      onConfirm: async () => {
        setBusy(true)
        try {
          await apiFetch(`/admin/events/${eventId}/open`, { method: 'POST' })
          setToast('Evento reabierto')
          setConfirmModal(null)
          await loadEvents()
        } catch (err) {
          showOverlayError(err.message)
        } finally {
          setBusy(false)
        }
      }
    })
  }

  // Handler: Finalizar evento
  async function handleFinalizeEvent(eventId) {
    setConfirmModal({
      title: '¿Finalizar evento?',
      message: 'El evento será archivado y no aparecerá más en la lista principal. Esta acción puede revertirse.',
      onConfirm: async () => {
        setBusy(true)
        try {
          await apiFetch(`/admin/events/${eventId}/finalize`, { method: 'POST' })
          setToast('Evento finalizado')
          setConfirmModal(null)
          await loadEvents()
        } catch (err) {
          showOverlayError(err.message)
        } finally {
          setBusy(false)
        }
      }
    })
  }

  // Handler: Abrir cancha
  async function handleOpenCourt(eventId, courtId) {
    setBusy(true)
    try {
      await apiFetch(`/admin/events/${eventId}/courts/${courtId}/open`, { method: 'POST' })
      setToast('Cancha abierta')
      await loadEvents()
    } catch (err) {
      setErr(err.message)
    } finally {
      setBusy(false)
    }
  }

  // Handler: Cerrar cancha
  async function handleCloseCourt(eventId, courtId) {
    setConfirmModal({
      title: '¿Cerrar cancha?',
      message: 'La cancha se cerrará y no se podrán agregar más jugadores.',
      onConfirm: async () => {
        setBusy(true)
        try {
          await apiFetch(`/admin/events/${eventId}/courts/${courtId}/close`, { method: 'POST' })
          setToast('Cancha cerrada')
          setConfirmModal(null)
          await loadEvents()
        } catch (err) {
          showOverlayError(err.message)
        } finally {
          setBusy(false)
        }
      }
    })
  }

  // Handler: Crear cancha
  async function handleCreateCourt(eventId, formData) {
    setBusy(true)
    try {
      await apiFetch(`/admin/events/${eventId}/courts`, {
        method: 'POST',
        body: formData
      })
      setToast('Cancha creada')
      setShowCreateCourt(false)
      await loadEvents()
    } catch (err) {
      showOverlayError(err.message)
    } finally {
      setBusy(false)
    }
  }

  // Handler: Editar cancha
  async function handleUpdateCourt(eventId, courtId, formData) {
    setBusy(true)
    try {
      await apiFetch(`/admin/events/${eventId}/courts/${courtId}`, {
        method: 'PATCH',
        body: formData
      })
      setToast('Cancha actualizada')
      setShowEditCourt(false)
      setSelectedCourt(null)
      await loadEvents()
    } catch (err) {
      showOverlayError(err.message)
    } finally {
      setBusy(false)
    }
  }

  // Handler: Eliminar cancha
  async function handleDeleteCourt(eventId, court) {
    setConfirmModal({
      title: 'Eliminar cancha',
      message: `Se eliminara '${court.name}'. Esta accion no se puede deshacer.`,
      onConfirm: async () => {
        setBusy(true)
        try {
          await apiFetch(`/admin/events/${eventId}/courts/${court.court_id}`, { method: 'DELETE' })
          setToast('Cancha eliminada')
          setConfirmModal(null)
          if (selectedCourt?.court_id === court.court_id) {
            setShowEditCourt(false)
            setSelectedCourt(null)
          }
          await loadEvents()
        } catch (err) {
          showOverlayError(err.message)
        } finally {
          setBusy(false)
        }
      }
    })
  }

  // Handler: Crear usuario
  async function handleCreateUser(formData) {
    setBusy(true)
    try {
      await apiFetch('/admin/users', {
        method: 'POST',
        body: formData
      })
      setToast('Usuario creado')
      setShowCreateUser(false)
      await loadUsers()
    } catch (err) {
      showOverlayError(err.message)
    } finally {
      setBusy(false)
    }
  }

  // Handler: Reset PIN
  async function handleResetPin(userId, pin) {
    setBusy(true)
    try {
      await apiFetch(`/admin/users/${userId}/pin`, {
        method: 'POST',
        body: { pin }
      })
      setToast('PIN reseteado')
      setShowResetPin(false)
      setSelectedUser(null)
    } catch (err) {
      showOverlayError(err.message)
    } finally {
      setBusy(false)
    }
  }

  // Handler: Toggle usuario activo
  async function handleToggleActive(userId, currentState) {
    setBusy(true)
    try {
      await apiFetch(`/admin/users/${userId}`, {
        method: 'PATCH',
        body: { is_active: !currentState }
      })
      setToast(`Usuario ${!currentState ? 'activado' : 'desactivado'}`)
      await loadUsers()
    } catch (err) {
      setErr(err.message)
    } finally {
      setBusy(false)
    }
  }

  // Handler: Actualizar roles
  async function handleUpdateRoles(userId, roles) {
    setBusy(true)
    try {
      await apiFetch(`/admin/users/${userId}/roles`, {
        method: 'PUT',
        body: { roles }
      })
      setToast('Roles actualizados')
      setShowEditRoles(false)
      setSelectedUser(null)
      await loadUsers()
    } catch (err) {
      showOverlayError(err.message)
    } finally {
      setBusy(false)
    }
  }

  // Si no hay permisos aún, mostrar loading
  if (!permissions) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-zinc-950 via-zinc-950 to-black text-white flex items-center justify-center">
        <div className="text-white/60">Verificando permisos...</div>
      </div>
    )
  }

  const visibleTabs = ADMIN_TABS.filter((t) => has(t.perm))

  return (
    <div className="page-enter min-h-screen bg-gradient-to-b from-zinc-950 via-zinc-950 to-black text-white">
      <div className="mx-auto max-w-7xl px-4 py-6">
        {/* Header */}
        <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-3xl font-bold">Panel de Administración</h1>
            <p className="text-white/60 mt-1">
              Gestión de eventos, usuarios y auditoría
            </p>
          </div>
          <button
            onClick={() => navigate('/')}
            className="self-start rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-sm font-semibold hover:bg-white/10"
          >
            ← Volver
          </button>
        </div>

        {/* Tabs (data-driven por permisos) */}
        <div className="mb-6 flex gap-2 overflow-x-auto border-b border-white/10 pb-1">
          {visibleTabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              data-testid={t.testid}
              className={cn(
                "whitespace-nowrap px-4 py-3 rounded-t-lg font-semibold transition-colors",
                tab === t.key
                  ? "bg-white/10 border-b-2 border-emerald-400 text-white"
                  : "text-white/60 hover:bg-white/5 hover:text-white"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Error banner */}
        {err && (
          <Banner kind="error" title="Error" onClose={() => setErr('')}>
            {err}
          </Banner>
        )}

        {/* Tab Content */}
        <div className="mt-6">
          {tab === 'eventos' && has('events.view') && (
            <EventosTab
              eventsList={eventsList}
              recentPlayed={recentPlayed}
              selectedEventId={selectedEventId}
              onSelectEvent={(id) => loadEventDetail(id)}
              activeEvent={activeEvent}
              busy={busy}
              perms={{
                canCreateEvent: has('events.create'),
                canManageEvent: has('events.manage'),
                canManageCourts: has('courts.manage'),
                // Repetir crea el evento y sus canchas: pide los dos permisos, igual que el backend.
                canRepeatEvent: has('events.create') && has('courts.manage'),
              }}
              onCreateEvent={() => setShowCreateEvent(true)}
              onRepeatEvent={() => setRepeat({ source: activeEvent })}
              onEditEvent={() => setShowEditEvent(true)}
              onCloseEvent={handleCloseEvent}
              onReopenEvent={handleReopenEvent}
              onFinalizeEvent={handleFinalizeEvent}
              onOpenCourt={handleOpenCourt}
              onCloseCourt={handleCloseCourt}
              onEditCourt={(court) => {
                setSelectedCourt(court)
                setShowEditCourt(true)
              }}
              onDeleteCourt={handleDeleteCourt}
              onCreateCourt={() => setShowCreateCourt(true)}
              onRefresh={loadEvents}
              onToggleVisibility={handleToggleVisibility}
              onAccessChanged={() => loadEventDetail(selectedEventId)}
              setToast={setToast}
              setErr={setErr}
            />
          )}

          {tab === 'usuarios' && has('users.view') && (
            <UsuariosTab
              users={users}
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              busy={busy}
              onSearch={loadUsers}
              onCreate={() => setShowCreateUser(true)}
              onResetPin={(user) => {
                setSelectedUser(user)
                setShowResetPin(true)
              }}
              onToggleActive={handleToggleActive}
              onEditRoles={(user) => {
                setSelectedUser(user)
                setShowEditRoles(true)
              }}
            />
          )}

          {tab === 'desbloqueos' && has('users.unlock') && (
            <UnlockRequestsTab setToast={setToast} setErr={setErr} />
          )}

          {tab === 'solicitudes' && has('accounts.review') && (
            <AccountRequestsTab setToast={setToast} setErr={setErr} />
          )}

          {tab === 'bajas' && has('registrations.manage') && (
            <DropRequestsTab setToast={setToast} setErr={setErr} />
          )}

          {tab === 'auditoria' && has('audit.view') && (
            <AuditoriaTab />
          )}

          {tab === 'notificaciones' && has('notifications.view') && (
            <NotificationsTab />
          )}

          {tab === 'torneos' && has('tournaments.view') && (
            <TournamentsAdminTab />
          )}

          {tab === 'calendario' && has('calendar.view') && (
            <CalendarAdminTab setToast={setToast} setErr={setErr} />
          )}

          {tab === 'roles' && has('roles.manage') && (
            <RolesPermisosTab setToast={setToast} setErr={setErr} />
          )}
        </div>

        {/* Hojas y confirmaciones (src/design/ui/overlay) */}
        <FormSheet open={showCreateEvent} onClose={() => setShowCreateEvent(false)} title="Crear Evento" busy={busy}>
          <EventForm onSubmit={handleCreateEvent} busy={busy} />
        </FormSheet>

        {/* Repetir: con el form, guarda los cambios; en el paso Compartir, cierra con el fondo. */}
        <Sheet
          open={!!repeat}
          onClose={() => setRepeat(null)}
          dismiss={repeat?.created ? 'auto' : 'guarded'}
          busy={busy}
          width="lg"
          closeTestId="admin-modal-close-btn"
          testId="repeat-sheet"
          title={repeat?.created ? 'Compartí el partido' : 'Repetir partido'}
        >
          {repeat?.created ? (
            <QuickRepeatShare created={repeat.created} onDone={() => setRepeat(null)} />
          ) : repeat?.source ? (
            <QuickRepeatForm
              source={repeat.source}
              locations={uniqueLocations([...eventsList, ...recentPlayed])}
              activeEvents={eventsList}
              busy={busy}
              onSubmit={(payload) => handleRepeatEvent(repeat.source.event.id, payload)}
            />
          ) : null}
        </Sheet>

        <FormSheet open={showEditEvent} onClose={() => setShowEditEvent(false)} title="Editar Evento" busy={busy}>
          <EventForm
            key={activeEvent?.event?.id || 'edit-event'}
            onSubmit={(data) => handleUpdateEvent(activeEvent?.event?.id, data)}
            busy={busy}
            initialData={activeEvent?.event || null}
            submitLabel="Guardar cambios"
            busyLabel="Guardando..."
            testIdPrefix="admin-edit-event"
          />
        </FormSheet>

        <FormSheet open={showCreateCourt} onClose={() => setShowCreateCourt(false)} title="Crear Cancha" busy={busy}>
          <CreateCourtForm
            onSubmit={(data) => handleCreateCourt(selectedEventId, data)}
            busy={busy}
            defaultSortOrder={nextCourtSortOrder(activeEvent?.courts)}
            testIdPrefix="create-court"
            submitLabel="Crear Cancha"
          />
        </FormSheet>

        <FormSheet
          open={showEditCourt}
          onClose={() => {
            setShowEditCourt(false)
            setSelectedCourt(null)
          }}
          title="Editar Cancha"
          busy={busy}
        >
          <CreateCourtForm
            key={selectedCourt?.court_id || 'edit-court'}
            onSubmit={(data) => handleUpdateCourt(selectedEventId, selectedCourt?.court_id, data)}
            busy={busy}
            initialData={selectedCourt}
            testIdPrefix="edit-court"
            submitLabel="Guardar cambios"
          />
        </FormSheet>

        <FormSheet open={showCreateUser} onClose={() => setShowCreateUser(false)} title="Crear Usuario" busy={busy}>
          <CreateUserForm onSubmit={handleCreateUser} busy={busy} />
        </FormSheet>

        <FormSheet
          open={showResetPin}
          onClose={() => {
            setShowResetPin(false)
            setSelectedUser(null)
          }}
          title="Reset PIN"
          busy={busy}
        >
          <ResetPinForm
            user={selectedUser}
            onSubmit={(pin) => handleResetPin(selectedUser?.id, pin)}
            busy={busy}
          />
        </FormSheet>

        <FormSheet
          open={showEditRoles}
          onClose={() => {
            setShowEditRoles(false)
            setSelectedUser(null)
          }}
          title="Editar Roles"
          busy={busy}
        >
          <EditRolesForm
            user={selectedUser}
            onSubmit={(roles) => handleUpdateRoles(selectedUser?.id, roles)}
            busy={busy}
          />
        </FormSheet>

        <Dialog
          open={!!confirmModal}
          title={confirmModal?.title || 'Confirmar'}
          tone={confirmModal?.tone || 'danger'}
          confirmLabel="Confirmar"
          busy={busy}
          onConfirm={confirmModal?.onConfirm}
          onCancel={() => setConfirmModal(null)}
          confirmTestId="admin-confirm-modal-confirm-btn"
          cancelTestId="admin-confirm-modal-cancel-btn"
        >
          {confirmModal?.message}
        </Dialog>
      </div>
    </div>
  )
}

// ==================== TAB COMPONENTS ====================

// Mismo criterio que en la app: un invitado siempre se muestra con quien lo anoto.
function InvitedByChip({ name }) {
  return (
    <span
      className="ml-1 inline-flex max-w-full items-center gap-1 rounded-full border border-sky-400/25 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-200 align-middle"
      title={name ? `Invitado de ${name}` : 'Invitado'}
    >
      <span className="opacity-60">Invitado de</span>
      <span className="truncate">{name || 'alguien sin registrar'}</span>
    </span>
  )
}

function EventosTab({
  eventsList,
  recentPlayed,
  selectedEventId,
  onSelectEvent,
  activeEvent,
  busy,
  perms,
  onCreateEvent,
  onRepeatEvent,
  onEditEvent,
  onCloseEvent,
  onReopenEvent,
  onFinalizeEvent,
  onOpenCourt,
  onCloseCourt,
  onEditCourt,
  onDeleteCourt,
  onCreateCourt,
  onRefresh,
  onToggleVisibility,
  onAccessChanged,
  setToast,
  setErr,
}) {
  const event = activeEvent?.event
  const courts = activeEvent?.courts || []
  const waitlist = activeEvent?.waitlist || []
  const repeatDate = event ? nextSlotDate(event.starts_at) : null

  // Helper para determinar el badge de estado
  function getStatusBadge(status) {
    if (status === 'OPEN') {
      return <span className="px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-sm font-semibold border border-emerald-500/30">ABIERTO</span>
    }
    if (status === 'CLOSED') {
      return <span className="px-3 py-1 rounded-full bg-rose-500/20 text-rose-300 text-sm font-semibold border border-rose-500/30">CERRADO</span>
    }
    if (status === 'FINALIZED') {
      return <span className="px-3 py-1 rounded-full bg-zinc-500/20 text-zinc-300 text-sm font-semibold border border-zinc-500/30">FINALIZADO</span>
    }
    return null
  }

  function renderEventChip(ev) {
    return (
      <button
        key={ev.id}
        onClick={() => onSelectEvent(ev.id)}
        data-testid={`admin-event-select-${ev.id}`}
        className={cn(
          "px-4 py-2 rounded-xl text-sm font-semibold transition-colors border",
          selectedEventId === ev.id
            ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-300"
            : "bg-white/5 border-white/10 text-white/70 hover:bg-white/10 hover:text-white"
        )}
      >
        {ev.title}
        <span className={cn(
          "ml-2 px-2 py-0.5 rounded-full text-xs",
          ev.status === 'OPEN' ? "bg-emerald-500/20 text-emerald-300" :
          ev.status === 'CLOSED' ? "bg-rose-500/20 text-rose-300" :
          "bg-zinc-500/20 text-zinc-300"
        )}>
          {ev.status === 'OPEN' ? 'Abierto' : ev.status === 'CLOSED' ? 'Cerrado' : 'Finalizado'}
        </span>
      </button>
    )
  }

  return (
    <div className="space-y-6" data-testid="admin-events-tab">
      {/* Botones de acción (cada uno segun permiso) */}
      <div className="flex gap-2 flex-wrap">
        {perms.canCreateEvent && (
          <button
            onClick={onCreateEvent}
            data-testid="admin-event-create-btn"
            className="rounded-xl bg-emerald-500 hover:bg-emerald-600 px-4 py-2 font-semibold"
          >
            + Crear Evento
          </button>
        )}
        {event && (
          <>
            {perms.canRepeatEvent && repeatDate && (
              <button
                onClick={onRepeatEvent}
                data-testid="admin-event-repeat-btn"
                className="rounded-xl border border-emerald-400/50 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-100 px-4 py-2 font-semibold"
              >
                Repetir para el {slotLabel(repeatDate)}
              </button>
            )}
            {perms.canManageEvent && (
              <button
                onClick={onEditEvent}
                data-testid="admin-event-edit-btn"
                className="rounded-xl border border-sky-400/30 bg-sky-500/10 hover:bg-sky-500/20 text-sky-200 px-4 py-2 font-semibold"
              >
                ✏️ Editar Evento
              </button>
            )}
            {perms.canManageCourts && (
              <button
                onClick={onCreateCourt}
                data-testid="admin-event-create-court-btn"
                className="rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 px-4 py-2 font-semibold"
              >
                + Crear Cancha
              </button>
            )}
            {perms.canManageEvent && event.status === 'OPEN' && (
              <button
                onClick={() => onCloseEvent(event.id)}
                data-testid="admin-event-close-btn"
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 px-4 py-2 font-semibold"
              >
                Cerrar Evento
              </button>
            )}
            {perms.canManageEvent && event.status === 'CLOSED' && (
              <>
                <button
                  onClick={() => onReopenEvent(event.id)}
                  data-testid="admin-event-reopen-btn"
                  className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 px-4 py-2 font-semibold"
                >
                  Reabrir Evento
                </button>
                <button
                  onClick={() => onFinalizeEvent(event.id)}
                  data-testid="admin-event-finalize-btn"
                  className="rounded-xl border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 px-4 py-2 font-semibold"
                >
                  Finalizar / Archivar
                </button>
              </>
            )}
            {perms.canManageEvent && event.status === 'FINALIZED' && (
              <button
                onClick={() => onReopenEvent(event.id)}
                data-testid="admin-event-reactivate-btn"
                className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 px-4 py-2 font-semibold"
              >
                Reactivar Evento
              </button>
            )}
          </>
        )}
        <button
          onClick={onRefresh}
          disabled={busy}
          data-testid="admin-events-refresh-btn"
          className="rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 px-4 py-2 font-semibold disabled:opacity-50"
        >
          {busy ? 'Actualizando...' : 'Actualizar'}
        </button>
      </div>

      {/* Selector de eventos */}
      {(eventsList.length > 0 || recentPlayed.length > 0) && (
        <div className="rounded-2xl border border-white/10 bg-white/5 p-4">
          <h3 className="text-sm font-semibold text-white/60 mb-3">Eventos ({eventsList.length})</h3>
          <div className="flex gap-2 flex-wrap">
            {eventsList.map(renderEventChip)}
          </div>
          {recentPlayed.length > 0 && (
            <div className="mt-4" data-testid="admin-events-recent-played">
              <h3 className="text-sm font-semibold text-white/60 mb-3">Jugados hace poco</h3>
              <div className="flex gap-2 flex-wrap">
                {recentPlayed.map(renderEventChip)}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Evento seleccionado - detalle */}
      {!event ? (
        <Banner kind="info" title="Sin evento seleccionado">
          {eventsList.length === 0 && recentPlayed.length === 0 ? 'No hay eventos creados.' : 'Seleccioná un evento para ver su detalle.'}
        </Banner>
      ) : (
        <div className="rounded-3xl border border-white/10 bg-white/5 p-6">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="text-2xl font-bold" data-testid="admin-event-active-title">{event.title}</h2>
              <p className="text-white/60 mt-1">{event.location_name}</p>
              <p className="text-white/50 text-sm mt-1">
                Inicia: {new Date(event.starts_at).toLocaleString()}
              </p>
              {event.close_at && (
                <p className="text-white/50 text-sm mt-1">
                  Cierra inscripciones: {new Date(event.close_at).toLocaleString()}
                </p>
              )}
              {event.description && (
                <p
                  className="mt-3 max-w-prose whitespace-pre-line text-sm text-white/70"
                  data-testid="admin-event-active-description"
                >
                  {event.description}
                </p>
              )}
            </div>
            <div className="flex flex-col items-end gap-2">
              {getStatusBadge(event.status)}
              {perms.canManageEvent && (
                <button
                  onClick={() => onToggleVisibility?.(event.id, event.visibility === 'GLOBAL' ? 'PRIVATE' : 'GLOBAL')}
                  data-testid="admin-event-visibility-toggle"
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-semibold",
                    event.visibility === 'GLOBAL'
                      ? "border-sky-400/40 bg-sky-500/20 text-sky-200 hover:bg-sky-500/30"
                      : "border-white/10 bg-white/5 text-white/60 hover:bg-white/10",
                  )}
                  title="Mostrar/ocultar en el calendario de todos"
                >
                  {event.visibility === 'GLOBAL' ? '🌐 Visible para todos' : 'Solo anotados'}
                </button>
              )}
            </div>
          </div>

          {perms.canManageEvent && (
            <EventAccessPanel
              event={event}
              access={activeEvent?.access}
              onChanged={onAccessChanged}
              setToast={setToast}
              setErr={setErr}
            />
          )}

          {/* Canchas */}
          <div className="mt-6 space-y-4">
            <h3 className="text-lg font-semibold">Canchas ({courts.length})</h3>
            <div className="grid gap-4 md:grid-cols-2">
              {courts.map(court => (
                <div key={court.court_id} className="rounded-2xl border border-white/10 bg-black/20 p-4" data-testid={`admin-court-card-${court.court_id}`}>
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="font-semibold flex items-center gap-2">
                      {court.name}
                      {!court.is_open && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 text-xs border border-amber-500/30">
                          CERRADA
                        </span>
                      )}
                      {court.is_open && court.occupied >= court.capacity && (
                        <span className="px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 text-xs border border-rose-500/30">
                          LLENA
                        </span>
                      )}
                    </h4>
                    <StatPill
                      label="Ocupación"
                      value={`${court.occupied}/${court.capacity}`}
                      tone={court.occupied >= court.capacity ? 'warn' : 'good'}
                    />
                  </div>
                  <div className="text-sm text-white/60">
                    {court.players.length} jugadores confirmados
                  </div>

                  {/* Botones de gestión de cancha */}
                  {perms.canManageCourts && event.status !== 'FINALIZED' && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {court.is_open ? (
                        <button
                          onClick={() => onCloseCourt(event.id, court.court_id)}
                          data-testid={`admin-court-close-${court.court_id}`}
                          className="text-xs rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 px-3 py-1.5"
                        >
                          Cerrar Cancha
                        </button>
                      ) : (
                        <button
                          onClick={() => onOpenCourt(event.id, court.court_id)}
                          data-testid={`admin-court-open-${court.court_id}`}
                          className="text-xs rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 px-3 py-1.5"
                        >
                          Abrir Cancha
                        </button>
                      )}
                      <button
                        onClick={() => onEditCourt(court)}
                        data-testid={`admin-court-edit-${court.court_id}`}
                        className="text-xs rounded-lg border border-blue-500/30 bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 px-3 py-1.5"
                      >
                        Editar
                      </button>
                      <button
                        onClick={() => onDeleteCourt(event.id, court)}
                        data-testid={`admin-court-delete-${court.court_id}`}
                        className="text-xs rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 px-3 py-1.5"
                      >
                        Eliminar
                      </button>
                    </div>
                  )}

                  {/* Lista de jugadores - simplificada */}
                  <div className="mt-3 space-y-1 max-h-40 overflow-y-auto">
                    {court.players.slice(0, 5).map((p, i) => (
                      <div key={i} className="text-xs text-white/50">
                        {p.name}
                        {p.type === 'GUEST' && <InvitedByChip name={p.created_by_name} />}
                        {p.type === 'USER' && ' (USER)'}
                        {p.type === 'EXTERNAL' && (
                          <span className="ml-1">
                            <span className="rounded bg-sky-500/20 px-1 text-[10px] font-semibold text-sky-200">EXTERNO</span>
                            {p.contact && <span className="ml-1 text-white/40">{p.contact}</span>}
                          </span>
                        )}
                      </div>
                    ))}
                    {court.players.length > 5 && (
                      <div className="text-xs text-white/40">
                        ... y {court.players.length - 5} más
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Waitlist */}
          {waitlist.length > 0 && (
            <div className="mt-6" data-testid="admin-waitlist-section">
              <h3 className="text-lg font-semibold mb-3">Lista de Espera ({waitlist.length})</h3>
              <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 p-4">
                {waitlist.slice(0, 10).map((w, i) => (
                  <div key={i} className="text-sm text-white/70">
                    {w.name}
                    {w.type === 'GUEST'
                      ? <InvitedByChip name={w.created_by_name} />
                      : ' (USER)'}
                  </div>
                ))}
                {waitlist.length > 10 && (
                  <div className="text-sm text-white/50 mt-2">
                    ... y {waitlist.length - 10} más
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function UsuariosTab({ users, searchQuery, setSearchQuery, busy, onSearch, onCreate, onResetPin, onToggleActive, onEditRoles }) {
  return (
    <div className="space-y-6">
      {/* Búsqueda y acciones */}
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyPress={(e) => e.key === 'Enter' && onSearch()}
          placeholder="Buscar por nombre o teléfono..."
          className="flex-1 rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-white/20"
        />
        <button
          onClick={onSearch}
          disabled={busy}
          className="rounded-xl bg-white/10 hover:bg-white/20 px-4 py-2 font-semibold disabled:opacity-50"
        >
          Buscar
        </button>
        <button
          onClick={onCreate}
          className="rounded-xl bg-emerald-500 hover:bg-emerald-600 px-4 py-2 font-semibold"
        >
          + Crear Usuario
        </button>
      </div>

      {/* Lista de usuarios — tarjetas en mobile, tabla en sm+ */}
      {users.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center text-white/50">
          No se encontraron usuarios
        </div>
      ) : (
        <>
          {/* Mobile: tarjetas */}
          <div className="space-y-3 sm:hidden">
            {users.map((user) => (
              <div key={user.id} className="rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold">{user.full_name}</div>
                    <div className="mt-0.5 text-sm text-white/60">{user.phone_e164}</div>
                  </div>
                  <span className={cn(
                    "shrink-0 rounded-lg px-2 py-1 text-xs font-semibold",
                    user.is_active
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-rose-500/20 text-rose-300"
                  )}>
                    {user.is_active ? 'Activo' : 'Inactivo'}
                  </span>
                </div>
                <div className="mt-2 text-sm text-white/60">
                  Roles: {user.roles.length > 0 ? user.roles.join(', ') : 'Sin roles'}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    onClick={() => onResetPin(user)}
                    className="text-xs px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10"
                  >
                    Reset PIN
                  </button>
                  <button
                    onClick={() => onToggleActive(user.id, user.is_active)}
                    className="text-xs px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10"
                  >
                    {user.is_active ? 'Desactivar' : 'Activar'}
                  </button>
                  <button
                    onClick={() => onEditRoles(user)}
                    className="text-xs px-3 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
                  >
                    Roles
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop: tabla */}
          <div className="hidden overflow-x-auto rounded-2xl border border-white/10 bg-white/5 sm:block">
            <table className="w-full">
              <thead className="border-b border-white/10 bg-black/20">
                <tr>
                  <th className="text-left p-4 font-semibold">Nombre</th>
                  <th className="text-left p-4 font-semibold">Teléfono</th>
                  <th className="text-left p-4 font-semibold">Estado</th>
                  <th className="text-left p-4 font-semibold">Roles</th>
                  <th className="text-left p-4 font-semibold">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id} className="border-b border-white/5 hover:bg-white/5">
                    <td className="p-4">{user.full_name}</td>
                    <td className="p-4 text-white/60">{user.phone_e164}</td>
                    <td className="p-4">
                      <span className={cn(
                        "px-2 py-1 rounded-lg text-xs font-semibold",
                        user.is_active
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-rose-500/20 text-rose-300"
                      )}>
                        {user.is_active ? 'Activo' : 'Inactivo'}
                      </span>
                    </td>
                    <td className="p-4 text-sm text-white/60">
                      {user.roles.length > 0 ? user.roles.join(', ') : 'Sin roles'}
                    </td>
                    <td className="p-4">
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() => onResetPin(user)}
                          className="text-xs px-3 py-1 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10"
                        >
                          Reset PIN
                        </button>
                        <button
                          onClick={() => onToggleActive(user.id, user.is_active)}
                          className="text-xs px-3 py-1 rounded-lg border border-white/10 bg-white/5 hover:bg-white/10"
                        >
                          {user.is_active ? 'Desactivar' : 'Activar'}
                        </button>
                        <button
                          onClick={() => onEditRoles(user)}
                          className="text-xs px-3 py-1 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
                        >
                          Roles
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

function AccountRequestsTab({ setToast, setErr }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [actingId, setActingId] = useState(null)
  // Rechazar: confirmación con el motivo interno opcional (antes, confirm + prompt nativos).
  const [rejecting, setRejecting] = useState(null)
  const [rejectReason, setRejectReason] = useState('')
  const reasonId = useId()

  async function load() {
    setLoading(true)
    try {
      const data = await apiFetch('/admin/account-requests?status=PENDING')
      setItems(Array.isArray(data?.requests) ? data.requests : [])
    } catch (e) {
      setErr?.(e.message || 'No se pudieron cargar las solicitudes.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  async function approve(userId) {
    setActingId(userId)
    try {
      await apiFetch(`/admin/account-requests/${userId}/approve`, { method: 'POST' })
      setToast?.('Cuenta aprobada')
      setItems((prev) => prev.filter((x) => x.user_id !== userId))
    } catch (e) {
      setErr?.(e.message || 'No se pudo aprobar.')
    } finally {
      setActingId(null)
    }
  }

  async function reject(userId, reason) {
    setActingId(userId)
    try {
      await apiFetch(`/admin/account-requests/${userId}/reject`, { method: 'POST', body: { reason } })
      setToast?.('Solicitud rechazada')
      setItems((prev) => prev.filter((x) => x.user_id !== userId))
      setRejecting(null)
    } catch (e) {
      setRejecting(null)
      setErr?.(e.message || 'No se pudo rechazar.')
    } finally {
      setActingId(null)
    }
  }

  if (loading) {
    return <div className="py-10 text-center text-sm text-white/40">Cargando solicitudes…</div>
  }

  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center text-sm text-white/50">
        No hay solicitudes de cuenta pendientes.
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="text-sm text-white/60">
        {items.length} solicitud{items.length !== 1 ? 'es' : ''} de cuenta pendiente{items.length !== 1 ? 's' : ''}.
      </div>
      {items.map((r) => (
        <div
          key={r.user_id}
          data-testid="account-request-row"
          className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-white/5 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <div className="font-semibold text-white">{r.full_name || 'Sin nombre'}</div>
            <div className="text-sm text-white/50">{r.phone || 'Sin teléfono'}</div>
            {r.created_at && (
              <div className="mt-0.5 text-xs text-white/40">{new Date(r.created_at).toLocaleString()}</div>
            )}
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => approve(r.user_id)}
              disabled={actingId === r.user_id}
              data-testid="account-approve-btn"
              className="focus-ring rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-black transition-colors hover:bg-emerald-400 disabled:opacity-40"
            >
              {actingId === r.user_id ? '...' : 'Aprobar'}
            </button>
            <button
              onClick={() => {
                setRejectReason('')
                setRejecting(r)
              }}
              disabled={actingId === r.user_id}
              data-testid="account-reject-btn"
              className="focus-ring rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 py-2 text-sm font-semibold text-rose-200 transition-colors hover:bg-rose-500/20 disabled:opacity-40"
            >
              Rechazar
            </button>
          </div>
        </div>
      ))}

      <Dialog
        open={!!rejecting}
        title="¿Rechazar esta solicitud de cuenta?"
        tone="danger"
        confirmLabel="Rechazar"
        busy={!!rejecting && actingId === rejecting.user_id}
        onConfirm={() => reject(rejecting.user_id, rejectReason.trim() || null)}
        onCancel={() => setRejecting(null)}
        confirmTestId="account-reject-confirm-btn"
        cancelTestId="account-reject-cancel-btn"
      >
        <p>{rejecting?.full_name || 'Sin nombre'}</p>
        <div className="mt-3 text-left">
          <label htmlFor={reasonId} className="mb-1 block text-sm font-semibold text-white/80">
            Motivo interno (opcional)
          </label>
          <textarea
            id={reasonId}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            rows={2}
            maxLength={500}
            data-testid="account-reject-reason-input"
            className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-base text-white focus:outline-none focus:ring-2 focus:ring-white/20"
          />
          <p className="mt-1 text-xs text-white/60">No se le envía a quien pidió la cuenta.</p>
        </div>
      </Dialog>
    </div>
  )
}


function UnlockRequestsTab({ setToast, setErr }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [actingId, setActingId] = useState(null)

  async function load() {
    setLoading(true)
    try {
      const data = await apiFetch('/admin/unlock-requests')
      setItems(Array.isArray(data?.requests) ? data.requests : [])
    } catch (e) {
      setErr?.(e.message || 'No se pudieron cargar las solicitudes.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  async function resolve(id, action) {
    setActingId(id)
    try {
      await apiFetch(`/admin/unlock-requests/${id}/${action}`, { method: 'POST' })
      if (action === 'approve') {
        setToast?.('PIN desbloqueado')
        // No quitamos la fila: la marcamos como aprobada para ofrecer avisar por WhatsApp.
        setItems((prev) => prev.map((x) => (x.id === id ? { ...x, _approved: true } : x)))
      } else {
        setToast?.('Solicitud rechazada')
        setItems((prev) => prev.filter((x) => x.id !== id))
      }
    } catch (e) {
      setErr?.(e.message || 'No se pudo resolver la solicitud.')
    } finally {
      setActingId(null)
    }
  }

  function dismiss(id) {
    setItems((prev) => prev.filter((x) => x.id !== id))
  }

  // Link click-to-chat de WhatsApp con el mensaje listo (producto A).
  function waLink(r) {
    const digits = String(r.phone || '').replace(/\D+/g, '')
    const msg = `Hola ${r.full_name || ''}, ya te desbloqueamos el PIN en Tercer Tiempo FC. Entrá a la app y definí un PIN nuevo para ingresar. 🔓`
    return `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`
  }

  if (loading) {
    return <div className="py-10 text-center text-sm text-white/40">Cargando solicitudes…</div>
  }

  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center text-sm text-white/50">
        No hay solicitudes de desbloqueo pendientes.
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="text-sm text-white/60">
        {items.length} solicitud{items.length !== 1 ? 'es' : ''} pendiente{items.length !== 1 ? 's' : ''} de desbloqueo.
      </div>
      {items.map((r) => (
        <div
          key={r.id}
          data-testid="unlock-request-row"
          className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-white/5 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <div className="font-semibold text-white">{r.full_name || 'Sin nombre'}</div>
            <div className="text-sm text-white/50">{r.phone || 'Sin teléfono'}</div>
            {r._approved && (
              <div className="mt-1 text-xs font-semibold text-emerald-300">Desbloqueado ✅ — avisale que defina un PIN nuevo</div>
            )}
          </div>
          {r._approved ? (
            <div className="flex gap-2">
              <a
                href={waLink(r)}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="unlock-whatsapp-link"
                className="focus-ring rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-black transition-colors hover:bg-emerald-400"
              >
                Avisar por WhatsApp
              </a>
              <button
                type="button"
                onClick={() => dismiss(r.id)}
                className="focus-ring rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/10"
              >
                Listo
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                data-testid="unlock-approve-btn"
                onClick={() => resolve(r.id, 'approve')}
                disabled={actingId === r.id}
                className="focus-ring rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-black transition-colors hover:bg-emerald-400 disabled:opacity-40"
              >
                {actingId === r.id ? '…' : 'Desbloquear pin'}
              </button>
              <button
                type="button"
                data-testid="unlock-deny-btn"
                onClick={() => resolve(r.id, 'deny')}
                disabled={actingId === r.id}
                className="focus-ring rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/10 disabled:opacity-40"
              >
                No desbloquear
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

// Gestión › Bajas pedidas (rediseño UX 0e, docs/ux/iteracion-0e-plan.md): a menos de
// 48 h del partido la baja propia la acepta un organizador. Molde: los desbloqueos.
const DROP_NOTE_MAX = 200

const firstName = (full) => String(full || '').trim().split(/\s+/)[0] || ''

// "Hablarle": WhatsApp con el mensaje listo, como "Avisar por WhatsApp" del desbloqueo.
// De un invitado se habla con quien lo cargó (el backend ya manda ese teléfono).
function dropWaLink(r) {
  const digits = String(r.phone || '').replace(/\D+/g, '')
  if (!digits) return null
  const when = shortDateTime(r.starts_at)
  const hola = (name) => (firstName(name) ? `Hola ${firstName(name)}` : 'Hola')
  const msg =
    r.registration_type === 'GUEST'
      ? `${hola(r.created_by_name)}, vi que pediste la baja de ${r.name} del ${when}. ¿Conseguiste a alguien que vaya en su lugar?`
      : `${hola(r.name)}, vi que pediste la baja del ${when}. ¿Conseguiste a alguien que vaya en tu lugar?`
  return `https://wa.me/${digits}?text=${encodeURIComponent(msg)}`
}

function DropRequestsTab({ setToast, setErr }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [actingId, setActingId] = useState(null)
  const [approving, setApproving] = useState(null)
  const [denying, setDenying] = useState(null)
  const [denyNote, setDenyNote] = useState('')
  const noteId = useId()

  // Las recargas no vuelven a "Cargando…": la lista queda hasta que llega la nueva.
  const load = useCallback(
    () =>
      listDropRequests()
        .then(setItems)
        .catch((e) => setErr?.(e.message || 'No se pudieron cargar las bajas pedidas.'))
        .finally(() => setLoading(false)),
    [setErr],
  )

  useEffect(() => {
    load()
  }, [load])

  // Después de resolver: la lista y el contador de Gestión de la barra inferior.
  function refresh() {
    window.dispatchEvent(new Event(AVISOS_CHANGED_EVENT))
    load()
  }

  async function resolve(r, action) {
    setActingId(r.id)
    try {
      if (action === 'approve') {
        const res = await approveDropRequest(r.id)
        const promoted = res?.promoted?.name
        setToast?.(promoted ? `Baja aceptada. Entra ${promoted}.` : 'Baja aceptada')
        setApproving(null)
      } else {
        await denyDropRequest(r.id, denyNote)
        setToast?.('Baja rechazada: sigue anotado')
        setDenying(null)
      }
      setItems((prev) => prev.filter((x) => x.id !== r.id))
      refresh()
    } catch (e) {
      if (e?.status === 409) {
        // La resolvió otra persona (o la inscripción ya no está): se avisa y se recarga.
        setApproving(null)
        setDenying(null)
        toast({ kind: 'info', title: e.message || 'Ya la resolvió otra persona.' })
        refresh()
      } else {
        // El diálogo queda abierto para reintentar; el Banner queda tapado, así que también va en un toast.
        const msg = e?.message || 'No se pudo resolver la baja.'
        setErr?.(msg)
        toast({ kind: 'error', title: 'No se pudo completar', text: msg })
      }
    } finally {
      setActingId(null)
    }
  }

  if (loading) {
    return <div className="py-10 text-center text-sm text-white/40">Cargando bajas pedidas…</div>
  }

  if (items.length === 0) {
    return (
      <div
        data-testid="drop-requests-empty"
        className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center text-sm text-white/50"
      >
        No hay bajas pedidas.
      </div>
    )
  }

  const btn = 'focus-ring flex-1 whitespace-nowrap rounded-xl px-3 py-2 text-center text-sm font-semibold transition-colors disabled:opacity-40 sm:flex-none sm:px-4'

  return (
    <div className="space-y-3">
      <div className="text-sm text-white/60">
        {items.length === 1 ? '1 baja pedida' : `${items.length} bajas pedidas`} esperando respuesta.
      </div>
      {items.map((r) => {
        const wa = dropWaLink(r)
        const busy = actingId === r.id
        return (
          <div
            key={r.id}
            data-testid="drop-request-row"
            className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-white/5 p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <div className="text-white/70">
                <span className="font-semibold text-white">{r.name || 'Sin nombre'}</span>
                {r.registration_type === 'GUEST' && <> (invitado de {r.created_by_name || 'otro jugador'})</>}
                {r.registration_type === 'EXTERNAL' && (
                  <span className="ml-1 rounded bg-sky-500/20 px-1 align-middle text-[10px] font-semibold text-sky-200">
                    EXTERNO
                  </span>
                )}
                {' · '}
                {shortDateTime(r.starts_at)}
                {r.court_name && <> · {r.court_name}</>}
                {r.started && (
                  <span
                    data-testid="drop-request-started"
                    className="ml-2 inline-block rounded-full border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 align-middle text-[11px] font-semibold text-amber-200"
                  >
                    Ya empezó
                  </span>
                )}
              </div>
              {r.reason && (
                <p data-testid="drop-request-reason" className="mt-1 break-words text-sm italic text-white/60">
                  “{r.reason}”
                </p>
              )}
              {r.created_at && <p className="mt-1 text-xs text-white/40">Pedida {agoLabel(r.created_at)}</p>}
            </div>
            <div className="flex flex-wrap gap-2 sm:shrink-0 sm:flex-nowrap">
              <button
                type="button"
                data-testid="drop-approve-btn"
                onClick={() => setApproving(r)}
                disabled={busy}
                className={cn(btn, 'bg-emerald-500 text-black hover:bg-emerald-400')}
              >
                Aceptar baja
              </button>
              <button
                type="button"
                data-testid="drop-deny-btn"
                onClick={() => {
                  setDenyNote('')
                  setDenying(r)
                }}
                disabled={busy}
                className={cn(btn, 'border border-rose-400/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20')}
              >
                Rechazar
              </button>
              {wa && (
                <a
                  href={wa}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="drop-whatsapp-link"
                  className={cn(btn, 'border border-white/15 bg-white/5 text-white hover:bg-white/10')}
                >
                  Hablarle
                </a>
              )}
            </div>
          </div>
        )
      })}

      <Dialog
        open={!!approving}
        title={`¿Aceptás la baja de ${approving?.name || 'este jugador'}?`}
        confirmLabel="Aceptar baja"
        cancelLabel="Volver"
        busy={!!approving && actingId === approving.id}
        onConfirm={() => resolve(approving, 'approve')}
        onCancel={() => setApproving(null)}
        testId="drop-approve-dialog"
        confirmTestId="drop-approve-confirm-btn"
        cancelTestId="drop-approve-cancel-btn"
      >
        <p>
          {approving?.court_name ? `Se libera su lugar en ${approving.court_name}.` : 'Se libera su lugar.'}
          {approving?.takes_spot ? ` Entra ${approving.takes_spot} de la espera.` : ''}
        </p>
      </Dialog>

      <Dialog
        open={!!denying}
        title={`¿Rechazás la baja de ${denying?.name || 'este jugador'}?`}
        tone="danger"
        confirmLabel="Rechazar"
        cancelLabel="Volver"
        busy={!!denying && actingId === denying.id}
        onConfirm={() => resolve(denying, 'deny')}
        onCancel={() => setDenying(null)}
        testId="drop-deny-dialog"
        confirmTestId="drop-deny-confirm-btn"
        cancelTestId="drop-deny-cancel-btn"
      >
        <p>Sigue anotado. Va a ver que no se aceptó y la puede volver a pedir.</p>
        <div className="mt-3 text-left">
          <label htmlFor={noteId} className="mb-1 block text-sm font-semibold text-white/80">
            Nota (opcional)
          </label>
          <textarea
            id={noteId}
            value={denyNote}
            onChange={(e) => setDenyNote(e.target.value)}
            rows={2}
            maxLength={DROP_NOTE_MAX}
            placeholder="Ej.: conseguí a alguien que vaya en tu lugar"
            data-testid="drop-deny-note-input"
            className="w-full rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-base text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-white/20"
          />
          <p className="mt-1 flex justify-between gap-2 text-xs text-white/60">
            <span>La ve quien pidió la baja.</span>
            <span>
              {denyNote.length}/{DROP_NOTE_MAX}
            </span>
          </p>
        </div>
      </Dialog>
    </div>
  )
}

function NotificationsTab() {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [deactivatingId, setDeactivatingId] = useState(null)
  const [localErr, setLocalErr] = useState('')
  const [successMsg, setSuccessMsg] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [expanded, setExpanded] = useState({})
  const [confirmTarget, setConfirmTarget] = useState(null)

  const [formData, setFormData] = useState({
    title: '',
    message: '',
    action_url: '',
    expires_in_days: 7,
  })

  useEffect(() => {
    loadNotifications()
  }, [])

  useEffect(() => {
    if (!successMsg) return
    const t = setTimeout(() => setSuccessMsg(''), 2600)
    return () => clearTimeout(t)
  }, [successMsg])

  function statusOf(item) {
    if (!item.is_active) return 'DISABLED'
    if (item.expires_at && new Date(item.expires_at).getTime() <= Date.now()) return 'EXPIRED'
    return 'ACTIVE'
  }

  function statusChip(status) {
    if (status === 'ACTIVE') {
      return <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[10px] font-semibold text-emerald-300">ACTIVA</span>
    }
    if (status === 'EXPIRED') {
      return <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] font-semibold text-amber-300">EXPIRADA</span>
    }
    return <span className="rounded-full border border-zinc-500/30 bg-zinc-500/10 px-2 py-1 text-[10px] font-semibold text-zinc-300">DESACTIVADA</span>
  }

  function normalizeDays(value) {
    const n = parseInt(value, 10)
    if (Number.isNaN(n)) return 7
    return Math.min(30, Math.max(1, n))
  }

  function formatDate(value) {
    if (!value) return '-'
    return new Date(value).toLocaleString()
  }

  async function loadNotifications() {
    setLoading(true)
    setLocalErr('')
    try {
      const data = await apiFetch('/admin/notifications?include_inactive=true&limit=200')
      setItems(data.items || [])
    } catch (err) {
      setLocalErr(err.message || 'No se pudo cargar notificaciones.')
    } finally {
      setLoading(false)
    }
  }

  async function handleCreate(e) {
    e.preventDefault()
    setLocalErr('')
    setSuccessMsg('')

    const title = formData.title.trim()
    const message = formData.message.trim()
    if (!title || !message) return

    setSubmitting(true)
    try {
      await apiFetch('/admin/notifications', {
        method: 'POST',
        body: {
          title,
          message,
          action_url: formData.action_url.trim() ? formData.action_url.trim() : null,
          expires_in_days: normalizeDays(formData.expires_in_days),
        },
      })

      setSuccessMsg('Notificacion creada')
      setFormData((prev) => ({
        ...prev,
        title: '',
        message: '',
        action_url: '',
      }))
      await loadNotifications()
    } catch (err) {
      setLocalErr(err.message || 'No se pudo crear la notificacion.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDeactivate(notificationId) {
    setDeactivatingId(notificationId)
    setLocalErr('')
    setSuccessMsg('')
    try {
      await apiFetch(`/admin/notifications/${notificationId}`, { method: 'DELETE' })
      setSuccessMsg('Notificacion desactivada')
      setConfirmTarget(null)
      await loadNotifications()
    } catch (err) {
      setLocalErr(err.message || 'No se pudo desactivar la notificacion.')
      // El diálogo sigue abierto (para reintentar): el error también va arriba, a la vista.
      toast({ kind: 'error', title: 'No se pudo desactivar', text: err.message })
    } finally {
      setDeactivatingId(null)
    }
  }

  const filteredItems = items.filter((item) => {
    if (statusFilter === 'all') return true
    return statusOf(item).toLowerCase() === statusFilter
  })

  const previewDays = normalizeDays(formData.expires_in_days)

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
        Esta tab administra solo notificaciones informativas globales.
        Las de votos pendientes son dinamicas y se generan automaticamente.
      </div>

      {localErr && (
        <Banner kind="error" title="Error" onClose={() => setLocalErr('')}>
          {localErr}
        </Banner>
      )}

      {successMsg && (
        <Banner kind="success" title="Listo" onClose={() => setSuccessMsg('')}>
          {successMsg}
        </Banner>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="rounded-3xl border border-white/10 bg-white/5 p-5">
          <h3 className="text-lg font-semibold">Crear Notificacion</h3>
          <p className="mt-1 text-sm text-white/60">Se mostrara en la campana de todos los usuarios.</p>

          <form onSubmit={handleCreate} className="mt-4 space-y-4">
            <div>
              <label className="block text-sm font-semibold mb-2">Titulo</label>
              <input
                type="text"
                value={formData.title}
                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                required
                maxLength={140}
                className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-white/20"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold mb-2">Mensaje</label>
              <textarea
                value={formData.message}
                onChange={(e) => setFormData({ ...formData, message: e.target.value })}
                required
                maxLength={1200}
                rows={4}
                className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-white/20"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold mb-2">Action URL (opcional)</label>
              <input
                type="url"
                value={formData.action_url}
                onChange={(e) => setFormData({ ...formData, action_url: e.target.value })}
                placeholder="https://..."
                maxLength={500}
                className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-white/20"
              />
            </div>

            <div>
              <label className="block text-sm font-semibold mb-2">Expira en (dias)</label>
              <input
                type="number"
                min={1}
                max={30}
                value={formData.expires_in_days}
                onChange={(e) => setFormData({ ...formData, expires_in_days: e.target.value })}
                className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
              />
            </div>

            <div className="rounded-2xl border border-white/10 bg-black/20 p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-white/50">Preview</div>
              <div className="mt-2 rounded-xl border border-white/10 bg-black/30 p-3">
                <div className="text-sm font-semibold text-white">{formData.title.trim() || 'Titulo de ejemplo'}</div>
                <div className="mt-1 whitespace-pre-line text-xs text-white/70">
                  {formData.message.trim() || 'Mensaje de ejemplo para la campana.'}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  {formData.action_url.trim() && (
                    <span className="rounded-lg border border-amber-400/30 bg-amber-500/20 px-2 py-1 text-[11px] font-semibold text-amber-200">
                      Abrir
                    </span>
                  )}
                  <span className="text-[11px] text-white/50">Expira en {previewDays} dias</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="submit"
                disabled={submitting || !formData.title.trim() || !formData.message.trim()}
                className="rounded-xl bg-emerald-500 px-4 py-3 font-semibold hover:bg-emerald-600 disabled:opacity-40"
              >
                {submitting ? 'Creando...' : 'Crear'}
              </button>
              <button
                type="button"
                onClick={() => setFormData({ title: '', message: '', action_url: '', expires_in_days: 7 })}
                className="rounded-xl border border-white/10 bg-white/5 px-4 py-3 font-semibold hover:bg-white/10"
              >
                Limpiar
              </button>
            </div>
          </form>
        </div>

        <div className="rounded-3xl border border-white/10 bg-white/5 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-semibold">Historial</h3>
            <div className="flex items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-white/20"
              >
                <option value="all">Todas</option>
                <option value="active">Activas</option>
                <option value="expired">Expiradas</option>
                <option value="disabled">Desactivadas</option>
              </select>
              <button
                onClick={loadNotifications}
                disabled={loading}
                className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm font-semibold hover:bg-white/10 disabled:opacity-40"
              >
                {loading ? 'Cargando...' : 'Actualizar'}
              </button>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            {!loading && filteredItems.length === 0 && (
              <div className="rounded-2xl border border-white/10 bg-black/20 p-6 text-center text-sm text-white/50">
                No hay notificaciones en este filtro.
              </div>
            )}

            {filteredItems.map((item) => {
              const status = statusOf(item)
              const isExpanded = !!expanded[item.id]
              const longMessage = (item.message || '').length > 120
              const messagePreview = isExpanded || !longMessage ? item.message : `${item.message.slice(0, 120)}...`

              return (
                <div key={item.id} className="rounded-2xl border border-white/10 bg-black/20 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-white">{item.title}</div>
                      <div className="mt-1 whitespace-pre-line text-xs text-white/70">{messagePreview}</div>
                      {longMessage && (
                        <button
                          onClick={() => setExpanded((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                          className="mt-1 text-[11px] font-semibold text-amber-300 hover:text-amber-200"
                        >
                          {isExpanded ? 'Ver menos' : 'Ver mas'}
                        </button>
                      )}
                    </div>
                    {statusChip(status)}
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-white/50">
                    <span>Creada: {formatDate(item.created_at)}</span>
                    <span>Expira: {formatDate(item.expires_at)}</span>
                    {item.action_url && (
                      <a href={item.action_url} target="_blank" rel="noreferrer" className="text-amber-300 hover:text-amber-200">
                        Link
                      </a>
                    )}
                  </div>

                  <div className="mt-3">
                    {item.is_active ? (
                      <button
                        onClick={() => setConfirmTarget(item)}
                        disabled={deactivatingId === item.id}
                        className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
                      >
                        {deactivatingId === item.id ? 'Desactivando...' : 'Desactivar'}
                      </button>
                    ) : (
                      <span className="text-xs text-white/40">Sin acciones</span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      <Dialog
        open={!!confirmTarget}
        title="Desactivar notificacion"
        tone="danger"
        confirmLabel="Confirmar"
        busy={!!deactivatingId}
        onConfirm={() => handleDeactivate(confirmTarget?.id)}
        onCancel={() => setConfirmTarget(null)}
        confirmTestId="notification-deactivate-confirm-btn"
        cancelTestId="notification-deactivate-cancel-btn"
      >
        <p>¿Seguro que queres desactivar esta notificacion?</p>
        <div className="mt-3 rounded-xl border border-white/10 bg-black/20 p-3 text-left">
          <div className="text-sm font-semibold text-white">{confirmTarget?.title}</div>
          <div className="mt-1 whitespace-pre-line text-xs text-white/70">{confirmTarget?.message}</div>
        </div>
      </Dialog>
    </div>
  )
}

// ==================== FORM COMPONENTS ====================

function eventFormValues(event) {
  return {
    title: event?.title || '',
    description: event?.description || '',
    starts_at: isoToLocalDateTime(event?.starts_at),
    location_name: event?.location_name || '',
    close_at: isoToLocalDateTime(event?.close_at),
    visibility: event?.visibility || 'PRIVATE',
  }
}

// Formulario compartido para crear y editar eventos.
// En modo edición la visibilidad no se toca acá (tiene su propio toggle en el detalle).
function EventForm({
  onSubmit,
  busy,
  initialData = null,
  submitLabel = 'Crear Evento',
  busyLabel = 'Creando...',
  testIdPrefix = 'admin-create-event',
}) {
  const isEdit = Boolean(initialData)
  const formId = useId()
  // La hoja desmonta el form al cerrarse, asi que alcanza con inicializar el estado.
  const [initial] = useState(() => eventFormValues(initialData))
  const [formData, setFormData] = useState(initial)
  useFormDirty(initial, formData)

  function handleSubmit(e) {
    e.preventDefault()
    onSubmit(formData)
  }

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor={`${formId}-title`} className="block text-sm font-semibold mb-2">Título</label>
        <input
          id={`${formId}-title`}
          type="text"
          value={formData.title}
          onChange={(e) => setFormData({ ...formData, title: e.target.value })}
          data-testid={`${testIdPrefix}-title-input`}
          required
          minLength={3}
          maxLength={120}
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
        />
      </div>
      <div>
        <label htmlFor={`${formId}-description`} className="block text-sm font-semibold mb-2">
          Descripción <span className="font-normal text-white/60">(opcional)</span>
        </label>
        <textarea
          id={`${formId}-description`}
          value={formData.description}
          onChange={(e) => setFormData({ ...formData, description: e.target.value })}
          data-testid={`${testIdPrefix}-description-input`}
          rows={3}
          maxLength={1200}
          placeholder="Detalles del partido: qué llevar, cómo se arman los equipos, etc."
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
        />
        <p className="mt-1 text-xs text-white/60">
          Se muestra en el detalle del evento y en "Mi Calendario".
        </p>
      </div>
      <div>
        <label htmlFor={`${formId}-starts`} className="block text-sm font-semibold mb-2">Fecha/Hora de inicio</label>
        <input
          id={`${formId}-starts`}
          type="datetime-local"
          value={formData.starts_at}
          onChange={(e) => setFormData({ ...formData, starts_at: e.target.value })}
          data-testid={`${testIdPrefix}-starts-at-input`}
          required
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
        />
      </div>
      <div>
        <label htmlFor={`${formId}-location`} className="block text-sm font-semibold mb-2">Ubicación</label>
        <input
          id={`${formId}-location`}
          type="text"
          value={formData.location_name}
          onChange={(e) => setFormData({ ...formData, location_name: e.target.value })}
          data-testid={`${testIdPrefix}-location-input`}
          required
          minLength={2}
          maxLength={120}
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
        />
      </div>
      <div>
        <label htmlFor={`${formId}-close`} className="block text-sm font-semibold mb-2">
          Cierre de inscripciones <span className="font-normal text-white/60">(opcional)</span>
        </label>
        <input
          id={`${formId}-close`}
          type="datetime-local"
          value={formData.close_at}
          onChange={(e) => setFormData({ ...formData, close_at: e.target.value })}
          data-testid={`${testIdPrefix}-close-at-input`}
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
        />
      </div>
      {!isEdit && (
        <label className="flex items-start gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 cursor-pointer">
          <input
            type="checkbox"
            checked={formData.visibility === 'GLOBAL'}
            onChange={(e) => setFormData({ ...formData, visibility: e.target.checked ? 'GLOBAL' : 'PRIVATE' })}
            data-testid={`${testIdPrefix}-visibility-input`}
            className="mt-1 h-4 w-4"
          />
          <span className="text-sm text-white/80">
            <span className="font-semibold">Mostrar en el calendario de todos</span>
            <span className="block text-xs text-white/60 mt-0.5">
              Aparecera en "Mi Calendario" de todos los jugadores con boton para anotarse.
            </span>
          </span>
        </label>
      )}
      <SubmitFooter formId={formId} busy={busy} label={submitLabel} busyLabel={busyLabel} testId={`${testIdPrefix}-submit-btn`} />
    </form>
  )
}

const ACCESS_LABELS = {
  MEMBERS_ONLY: 'Solo miembros',
  LINK_ACCESS: 'Con enlace',
  LINK_PASSWORD: 'Con enlace + clave',
}

// Lugares ya usados, sin repetir (sin importar mayúsculas): gana la escritura más reciente.
function uniqueLocations(events) {
  const seen = new Map()
  for (const ev of events) {
    const name = (ev.location_name || '').trim()
    const key = name.toLowerCase()
    if (name && !seen.has(key)) seen.set(key, name)
  }
  return [...seen.values()]
}

const MAX_REPEAT_COURTS = 12

// "Repetir partido": misma franja +7, con canchas, cupo, lugar y título editables.
function QuickRepeatForm({ source, locations, activeEvents, busy, onSubmit }) {
  const event = source.event
  const access = source.access
  const formId = useId()
  const [initial] = useState(() => {
    const date = nextSlotDate(event.starts_at)
    const courts = (source.courts || []).length > 0
      ? source.courts.slice(0, MAX_REPEAT_COURTS).map((c, i) => ({ key: i, name: c.name, capacity: c.capacity }))
      : [{ key: 0, name: 'Cancha 1', capacity: 10 }]
    return {
      date: date ? `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}` : '',
      time: date ? `${pad2(date.getHours())}:${pad2(date.getMinutes())}` : '',
      title: event.title || '',
      location_name: event.location_name || '',
      courts,
      nextKey: courts.length,
    }
  })
  const [form, setForm] = useState(initial)
  const [localErr, setLocalErr] = useState('')
  useFormDirty(initial, form)

  const startsLocal = form.date && form.time ? `${form.date}T${form.time}` : ''
  const startsAt = startsLocal ? new Date(startsLocal) : null
  const clash = startsAt && activeEvents.find((ev) => parseApiDate(ev.starts_at)?.getTime() === startsAt.getTime())

  function setCourt(index, patch) {
    setForm((f) => ({ ...f, courts: f.courts.map((c, i) => (i === index ? { ...c, ...patch } : c)) }))
  }

  function stepCapacity(index, delta) {
    const current = Number(form.courts[index].capacity) || 0
    setCourt(index, { capacity: Math.min(50, Math.max(1, current + delta)) })
  }

  // "Cancha N" con un número que no esté usado (las canchas suelen ser físicas: 5, 11, 13).
  function nextCourtName(courts) {
    const used = new Set(courts.map((c) => c.name.trim().toLowerCase()))
    let n = courts.length + 1
    while (used.has(`cancha ${n}`)) n += 1
    return `Cancha ${n}`
  }

  function addCourt() {
    setForm((f) => ({
      ...f,
      courts: [...f.courts, {
        key: f.nextKey,
        name: nextCourtName(f.courts),
        capacity: Number(f.courts[f.courts.length - 1]?.capacity) || 10,
      }],
      nextKey: f.nextKey + 1,
    }))
  }

  function removeCourt(index) {
    setForm((f) => ({ ...f, courts: f.courts.filter((_, i) => i !== index) }))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setLocalErr('')
    const startsAtIso = localDateTimeToIso(startsLocal)
    const courts = form.courts.map((c) => ({ name: c.name.trim(), capacity: Number(c.capacity) }))
    if (!startsAtIso) return setLocalErr('Elegí la fecha y la hora.')
    if (form.title.trim().length < 3) return setLocalErr('El título necesita al menos 3 letras.')
    if (form.location_name.trim().length < 2) return setLocalErr('Falta el lugar.')
    if (courts.some((c) => c.name.length < 2)) return setLocalErr('Cada cancha necesita un nombre.')
    if (courts.some((c) => !Number.isInteger(c.capacity) || c.capacity < 1 || c.capacity > 50)) {
      return setLocalErr('El cupo de cada cancha va de 1 a 50.')
    }
    try {
      await onSubmit({
        starts_at: startsAtIso,
        title: form.title.trim(),
        location_name: form.location_name.trim(),
        courts,
      })
    } catch (err) {
      setLocalErr(err.message || 'No se pudo repetir el partido.')
    }
  }

  const fieldClass = 'w-full rounded-xl border border-white/10 bg-black/20 py-2 text-base text-white focus:outline-none focus:ring-2 focus:ring-white/20'
  const inputClass = `${fieldClass} px-4`
  const stepClass = 'h-11 w-11 shrink-0 rounded-xl border border-white/10 bg-white/5 text-xl font-semibold hover:bg-white/10 disabled:opacity-30'

  return (
    <form
      id={formId}
      onSubmit={handleSubmit}
      // Enter (o "Ir" en el teclado del celular) en un campo no crea el partido: solo el botón.
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault()
      }}
      className="space-y-4"
      data-testid="quick-repeat-form"
    >
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="block text-sm font-semibold mb-2" htmlFor="quick-repeat-date">Fecha</label>
          <input
            id="quick-repeat-date"
            type="date"
            value={form.date}
            onChange={(e) => setForm({ ...form, date: e.target.value })}
            data-testid="quick-repeat-date-input"
            required
            className={`${fieldClass} px-3`}
          />
        </div>
        <div>
          <label className="block text-sm font-semibold mb-2" htmlFor="quick-repeat-time">Hora</label>
          <input
            id="quick-repeat-time"
            type="time"
            value={form.time}
            onChange={(e) => setForm({ ...form, time: e.target.value })}
            data-testid="quick-repeat-time-input"
            required
            className={`${fieldClass} px-3`}
          />
        </div>
      </div>
      {isPastDate(startsAt) && (
        <p className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100" data-testid="quick-repeat-past-warning">
          Esa fecha ya pasó.
        </p>
      )}
      {clash && (
        <p className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100" data-testid="quick-repeat-clash-warning">
          Ya hay un partido ese día a esa hora: {clash.title}
        </p>
      )}

      <div>
        <div className="mb-2 text-sm font-semibold">Canchas ({form.courts.length})</div>
        <div className="space-y-2">
          {form.courts.map((court, i) => (
            <div key={court.key} className="rounded-2xl border border-white/10 bg-black/20 p-3" data-testid={`quick-repeat-court-${i}`}>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={court.name}
                  onChange={(e) => setCourt(i, { name: e.target.value })}
                  aria-label={`Nombre de la cancha ${i + 1}`}
                  data-testid={`quick-repeat-court-name-${i}`}
                  required
                  maxLength={60}
                  className={inputClass}
                />
                {form.courts.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeCourt(i)}
                    aria-label={`Quitar ${court.name || `la cancha ${i + 1}`}`}
                    data-testid={`quick-repeat-court-remove-${i}`}
                    className="h-11 w-11 shrink-0 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xl text-rose-200 hover:bg-rose-500/20"
                  >
                    ×
                  </button>
                )}
              </div>
              <div className="mt-2 flex items-center gap-2">
                <span className="mr-auto text-sm text-white/60">Cupo</span>
                <button
                  type="button"
                  onClick={() => stepCapacity(i, -1)}
                  disabled={Number(court.capacity) <= 1}
                  aria-label="Un lugar menos"
                  data-testid={`quick-repeat-court-minus-${i}`}
                  className={stepClass}
                >
                  −
                </button>
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max="50"
                  value={court.capacity}
                  onChange={(e) => setCourt(i, { capacity: e.target.value })}
                  aria-label={`Cupo de la cancha ${i + 1}`}
                  data-testid={`quick-repeat-court-capacity-${i}`}
                  required
                  className="h-11 w-16 rounded-xl border border-white/10 bg-black/20 text-center text-base text-white focus:outline-none focus:ring-2 focus:ring-white/20"
                />
                <button
                  type="button"
                  onClick={() => stepCapacity(i, 1)}
                  disabled={Number(court.capacity) >= 50}
                  aria-label="Un lugar más"
                  data-testid={`quick-repeat-court-plus-${i}`}
                  className={stepClass}
                >
                  +
                </button>
              </div>
            </div>
          ))}
        </div>
        {form.courts.length < MAX_REPEAT_COURTS && (
          <button
            type="button"
            onClick={addCourt}
            data-testid="quick-repeat-add-court-btn"
            className="mt-2 w-full rounded-xl border border-dashed border-white/20 px-4 py-2 text-sm font-semibold text-white/70 hover:bg-white/5"
          >
            + Agregar cancha
          </button>
        )}
      </div>

      <div>
        <label className="block text-sm font-semibold mb-2" htmlFor="quick-repeat-location">Lugar</label>
        <input
          id="quick-repeat-location"
          type="text"
          list="quick-repeat-locations"
          value={form.location_name}
          onChange={(e) => setForm({ ...form, location_name: e.target.value })}
          data-testid="quick-repeat-location-input"
          required
          maxLength={120}
          autoComplete="off"
          className={inputClass}
        />
        <datalist id="quick-repeat-locations">
          {locations.map((name) => <option key={name} value={name} />)}
        </datalist>
      </div>
      <div>
        <label className="block text-sm font-semibold mb-2" htmlFor="quick-repeat-title">Título</label>
        <input
          id="quick-repeat-title"
          type="text"
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          data-testid="quick-repeat-title-input"
          required
          maxLength={120}
          className={inputClass}
        />
      </div>

      <div className="space-y-1 text-xs text-white/60">
        <p>
          Se copian la descripción, la visibilidad y el acceso
          {access?.access_mode ? ` (${ACCESS_LABELS[access.access_mode] || access.access_mode})` : ''}.
          {access?.share_path ? ' El link es nuevo.' : ''}
        </p>
        {access?.password_set && (
          <p className="text-amber-200/80" data-testid="quick-repeat-password-note">
            Se usa la misma clave de la semana pasada. Si querés cambiarla, hacelo después en Acceso y compartir.
          </p>
        )}
      </div>

      {localErr && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-100" role="alert">{localErr}</div>
      )}

      <SubmitFooter formId={formId} busy={busy} label="Crear y compartir" busyLabel="Creando..." testId="quick-repeat-submit-btn" />
    </form>
  )
}

// Paso Compartir de "Repetir partido": el mismo mensaje de WhatsApp que "Acceso y compartir".
function QuickRepeatShare({ created, onDone }) {
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const access = created.access || {}
  // Solo miembros no tiene link público: va el de la app, que pide iniciar sesión.
  const url = shareUrlFromPath(access.share_path || `/p/${created.event_id}`)
  const message = buildEventShareMessage(created, url)
  const date = parseApiDate(created.starts_at)
  const courts = created.courts || []

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setCopyFailed(false)
    } catch {
      setCopied(false)
      setCopyFailed(true)
    }
  }

  return (
    <div className="space-y-4" data-testid="quick-repeat-share">
      <div>
        <div className="font-semibold">{created.title}</div>
        <div className="mt-1 text-sm text-white/60">
          {date ? `${slotLabel(date)} · ${pad2(date.getHours())}:${pad2(date.getMinutes())}` : ''}
          {` · ${created.location_name}`}
          {` · ${courts.length} ${courts.length === 1 ? 'cancha' : 'canchas'}`}
        </div>
      </div>

      <div
        className="whitespace-pre-line break-words rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white/80"
        data-testid="quick-repeat-share-message"
      >
        {message}
      </div>

      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={copy}
          data-testid="quick-repeat-copy-btn"
          className="w-full rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 px-4 py-3 font-semibold"
        >
          {copied ? 'Link copiado' : 'Copiar link'}
        </button>
        {copyFailed && (
          <p role="status" className="text-xs text-amber-200/80">
            No se pudo copiar. Mantené apretado el link del mensaje para copiarlo.
          </p>
        )}
      </div>

      {access.password_set && (
        <p className="text-xs text-amber-200/80">
          La clave es la misma de la semana pasada. Compartila por separado: nunca va en el link ni en el mensaje.
        </p>
      )}
      {!access.share_path && (
        <p className="text-xs text-white/60">Es solo para miembros: el link abre la app y pide iniciar sesión.</p>
      )}

      <SheetFooter>
        <div className="flex flex-col gap-2">
          <a
            href={whatsAppHref(message)}
            target="_blank"
            rel="noreferrer"
            data-testid="quick-repeat-whatsapp-link"
            className="min-h-[44px] w-full rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-3 text-center text-base font-semibold text-black"
          >
            Enviar por WhatsApp
          </a>
          <button
            type="button"
            onClick={onDone}
            data-testid="quick-repeat-done-btn"
            className="min-h-[44px] w-full rounded-xl px-4 py-2 text-base font-semibold text-white/70 hover:text-white"
          >
            Listo
          </button>
        </div>
      </SheetFooter>
    </div>
  )
}

// La cancha nueva va al final: max(sort_order) + 1, así no se repite el orden.
function nextCourtSortOrder(courts) {
  return Math.max(0, ...(courts || []).map(c => Number(c.sort_order) || 0)) + 1
}

function CreateCourtForm({ onSubmit, busy, initialData = null, defaultSortOrder = 1, submitLabel = 'Crear Cancha', testIdPrefix = 'court-form' }) {
  const formId = useId()
  // La hoja monta el form al abrirse (y Editar lo re-monta por cancha con `key`), así
  // que se inicializa una vez: si la lista de canchas se recarga, no pisa lo tipeado.
  const [initial] = useState(() => (initialData
    ? {
        name: initialData.name || '',
        capacity: initialData.capacity ?? 10,
        sort_order: initialData.sort_order ?? 1,
        is_open: initialData.is_open ?? true
      }
    : { name: '', capacity: 10, sort_order: defaultSortOrder, is_open: true }))
  const [formData, setFormData] = useState(initial)
  useFormDirty(initial, formData)

  function handleSubmit(e) {
    e.preventDefault()
    onSubmit({
      name: formData.name,
      capacity: Number(formData.capacity),
      sort_order: Number(formData.sort_order),
      is_open: !!formData.is_open
    })
  }

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor={`${formId}-name`} className="block text-sm font-semibold mb-2">Nombre</label>
        <input
          id={`${formId}-name`}
          type="text"
          value={formData.name}
          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
          data-testid={`${testIdPrefix}-name-input`}
          required
          placeholder="Cancha 1"
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
        />
      </div>
      <div>
        <label htmlFor={`${formId}-capacity`} className="block text-sm font-semibold mb-2">Capacidad</label>
        <input
          id={`${formId}-capacity`}
          type="number"
          value={formData.capacity}
          onChange={(e) => setFormData({ ...formData, capacity: e.target.value })}
          data-testid={`${testIdPrefix}-capacity-input`}
          required
          min="1"
          max="50"
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
        />
      </div>
      <div>
        <label htmlFor={`${formId}-order`} className="block text-sm font-semibold mb-2">Orden</label>
        <input
          id={`${formId}-order`}
          type="number"
          value={formData.sort_order}
          onChange={(e) => setFormData({ ...formData, sort_order: e.target.value })}
          data-testid={`${testIdPrefix}-sort-order-input`}
          required
          min="1"
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
        />
      </div>
      <div>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={formData.is_open}
            onChange={(e) => setFormData({ ...formData, is_open: e.target.checked })}
            data-testid={`${testIdPrefix}-is-open-input`}
            className="rounded"
          />
          <span className="text-sm">Cancha abierta</span>
        </label>
      </div>
      <SubmitFooter formId={formId} busy={busy} label={submitLabel} testId={`${testIdPrefix}-submit-btn`} />
    </form>
  )
}

const EMPTY_USER = { full_name: '', phone: '', email: '', pin: '', roles: [] }

function CreateUserForm({ onSubmit, busy }) {
  const formId = useId()
  const [formData, setFormData] = useState(EMPTY_USER)
  useFormDirty(EMPTY_USER, formData)

  function toggleRole(role) {
    setFormData(prev => ({
      ...prev,
      roles: prev.roles.includes(role)
        ? prev.roles.filter(r => r !== role)
        : [...prev.roles, role]
    }))
  }

  function handleSubmit(e) {
    e.preventDefault()
    const payload = { ...formData }
    if (payload.roles.length === 0) delete payload.roles
    onSubmit(payload)
  }

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-4">
      <div>
        <label htmlFor={`${formId}-name`} className="block text-sm font-semibold mb-2">Nombre completo</label>
        <input
          id={`${formId}-name`}
          type="text"
          value={formData.full_name}
          onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
          required
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
        />
      </div>
      <div>
        <label htmlFor={`${formId}-phone`} className="block text-sm font-semibold mb-2">Teléfono</label>
        <input
          id={`${formId}-phone`}
          type="tel"
          value={formData.phone}
          onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
          required
          placeholder="11 1234 5678"
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
        />
      </div>
      <div>
        <label htmlFor={`${formId}-email`} className="block text-sm font-semibold mb-2">Email (opcional)</label>
        <input
          id={`${formId}-email`}
          type="email"
          value={formData.email}
          onChange={(e) => setFormData({ ...formData, email: e.target.value })}
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
        />
      </div>
      <div>
        <label htmlFor={`${formId}-pin`} className="block text-sm font-semibold mb-2">PIN (4 o 6 dígitos, opcional)</label>
        <input
          id={`${formId}-pin`}
          type="text"
          value={formData.pin}
          onChange={(e) => setFormData({ ...formData, pin: e.target.value.replace(/\D/g, '').slice(0, 6) })}
          placeholder="1234"
          inputMode="numeric"
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
        />
      </div>
      <div>
        <div id={`${formId}-roles`} className="block text-sm font-semibold mb-2">Roles (opcional)</div>
        <div className="flex gap-3" role="group" aria-labelledby={`${formId}-roles`}>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={formData.roles.includes('admin')}
              onChange={() => toggleRole('admin')}
              className="w-4 h-4 rounded border-white/20 bg-black/20 text-emerald-500 focus:ring-emerald-500/30"
            />
            <span className="text-sm">Admin</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={formData.roles.includes('super_admin')}
              onChange={() => toggleRole('super_admin')}
              className="w-4 h-4 rounded border-white/20 bg-black/20 text-emerald-500 focus:ring-emerald-500/30"
            />
            <span className="text-sm">Super Admin</span>
          </label>
        </div>
        <p className="text-xs text-white/60 mt-1">Sin roles = usuario regular (jugador)</p>
      </div>
      <SubmitFooter formId={formId} busy={busy} label="Crear Usuario" busyLabel="Creando..." testId="create-user-submit-btn" />
    </form>
  )
}

function ResetPinForm({ user, onSubmit, busy }) {
  const formId = useId()
  const [pin, setPin] = useState('')
  const [pinErr, setPinErr] = useState('')
  useSheetDirty(pin !== '')

  function handleSubmit(e) {
    e.preventDefault()
    if (!/^\d{4}$|^\d{6}$/.test(pin)) {
      setPinErr('El PIN tiene que tener 4 o 6 dígitos.')
      return
    }
    setPinErr('')
    onSubmit(pin)
  }

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-4">
      <p className="text-white/70">
        Resetear PIN para <strong>{user?.full_name}</strong>
      </p>
      <div>
        <label htmlFor={`${formId}-pin`} className="block text-sm font-semibold mb-2">Nuevo PIN (4 o 6 dígitos)</label>
        <input
          id={`${formId}-pin`}
          type="text"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
          required
          placeholder="1234"
          inputMode="numeric"
          aria-invalid={pinErr ? true : undefined}
          aria-describedby={pinErr ? `${formId}-pin-err` : undefined}
          data-testid="reset-pin-input"
          className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-2 text-white focus:outline-none focus:ring-2 focus:ring-white/20"
        />
        {pinErr && (
          <p id={`${formId}-pin-err`} role="alert" className="mt-2 text-sm text-rose-200">{pinErr}</p>
        )}
      </div>
      <SubmitFooter formId={formId} busy={busy} label="Resetear PIN" testId="reset-pin-submit-btn" />
    </form>
  )
}

function EditRolesForm({ user, onSubmit, busy }) {
  const formId = useId()
  const [initialRoles] = useState(() => (user?.roles || []).map((r) => r.toLowerCase()))
  const [selectedRoles, setSelectedRoles] = useState(initialRoles)
  useFormDirty([...initialRoles].sort(), [...selectedRoles].sort())
  const [roles, setRoles] = useState([])
  const [loadingRoles, setLoadingRoles] = useState(true)

  useEffect(() => {
    let alive = true
    apiFetch('/admin/roles')
      .then((data) => { if (alive) setRoles(data.items || []) })
      .catch(() => { if (alive) setRoles([]) })
      .finally(() => { if (alive) setLoadingRoles(false) })
    return () => { alive = false }
  }, [])

  function toggleRole(code) {
    const c = code.toLowerCase()
    setSelectedRoles(prev =>
      prev.includes(c) ? prev.filter(r => r !== c) : [...prev, c]
    )
  }

  function handleSubmit(e) {
    e.preventDefault()
    onSubmit(selectedRoles)
  }

  return (
    <form id={formId} onSubmit={handleSubmit} className="space-y-4">
      <p className="text-white/70">
        Editar roles de <strong>{user?.full_name}</strong>
      </p>
      {loadingRoles ? (
        <p className="text-white/60 text-sm">Cargando roles...</p>
      ) : (
        <div className="space-y-3">
          {roles.map((role) => (
            <label
              key={role.id}
              className="flex items-center gap-3 p-3 rounded-xl border border-white/10 bg-black/20 cursor-pointer hover:bg-white/5"
            >
              <input
                type="checkbox"
                checked={selectedRoles.includes(role.code.toLowerCase())}
                onChange={() => toggleRole(role.code)}
                className="w-4 h-4 rounded border-white/20 bg-black/20 text-emerald-500 focus:ring-emerald-500/30"
              />
              <div>
                <span className="text-sm font-semibold">{role.name}</span>
                {role.description && (
                  <p className="text-xs text-white/60">{role.description}</p>
                )}
              </div>
            </label>
          ))}
        </div>
      )}
      <p className="text-xs text-white/60">Sin roles seleccionados = usuario regular (jugador)</p>
      <SubmitFooter formId={formId} busy={busy} label="Guardar Roles" testId="edit-roles-submit-btn" />
    </form>
  )
}

function CalendarAdminTab({ setToast, setErr }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState(null)
  const [includePast, setIncludePast] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const data = await apiFetch(`/admin/calendar/announcements?include_past=${includePast}`)
      setItems(data.items || [])
    } catch (e) {
      setErr?.(e.message || 'No se pudo cargar la lista de anuncios.')
      setItems([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [includePast])

  // Eliminar: confirmación propia (antes, confirm nativo).
  const [deleting, setDeleting] = useState(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  async function handleDelete(id) {
    setDeleteBusy(true)
    try {
      await apiFetch(`/admin/calendar/announcements/${id}`, { method: 'DELETE' })
      setDeleting(null)
      setToast?.('Anuncio eliminado')
      await load()
    } catch (e) {
      setDeleting(null)
      setErr?.(e.message || 'No se pudo eliminar.')
    } finally {
      setDeleteBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-bold text-white">Anuncios del calendario</h3>
          <p className="text-sm text-white/50">
            Entradas informativas visibles para todos en "Mi Calendario".
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-white/60">
            <input
              type="checkbox"
              checked={includePast}
              onChange={(e) => setIncludePast(e.target.checked)}
            />
            Incluir pasados
          </label>
          <button
            onClick={() => {
              setEditing(null)
              setShowForm(true)
            }}
            className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold hover:bg-emerald-400"
          >
            + Nuevo anuncio
          </button>
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center text-white/50">
          Cargando...
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-white/5 p-8 text-center text-white/60">
          No hay anuncios{includePast ? '' : ' próximos'}.
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((it) => (
            <div
              key={it.id}
              className="rounded-2xl border border-white/10 bg-white/5 p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-white">{it.title}</div>
                  <div className="mt-0.5 text-xs text-white/50">
                    {new Date(it.starts_at).toLocaleString()}
                    {it.location_name ? ` · ${it.location_name}` : ''}
                  </div>
                  {it.description && (
                    <div className="mt-1 line-clamp-2 text-xs text-white/70">{it.description}</div>
                  )}
                </div>
                <div className="flex shrink-0 gap-1">
                  <button
                    onClick={() => {
                      setEditing(it)
                      setShowForm(true)
                    }}
                    className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-xs text-white/70 hover:bg-white/10"
                  >
                    Editar
                  </button>
                  <button
                    onClick={() => setDeleting(it)}
                    data-testid="announcement-delete-btn"
                    className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-2 py-1 text-xs text-rose-200 hover:bg-rose-500/20"
                  >
                    Eliminar
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <AdminAnnouncementForm
        open={showForm}
        editing={editing}
        onClose={() => {
          setShowForm(false)
          setEditing(null)
        }}
        onSaved={() => {
          setToast?.(editing ? 'Anuncio actualizado' : 'Anuncio creado')
          load()
        }}
      />

      <Dialog
        open={!!deleting}
        title="¿Eliminar este anuncio?"
        tone="danger"
        confirmLabel="Eliminar"
        busy={deleteBusy}
        onConfirm={() => handleDelete(deleting.id)}
        onCancel={() => setDeleting(null)}
        confirmTestId="announcement-delete-confirm-btn"
      >
        {deleting?.title}
      </Dialog>
    </div>
  )
}

