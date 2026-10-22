import { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { cn } from '../../../design/cn.js'
import { Dialog } from '../../../design/ui/overlay/index.js'
import { DropRequestStatus } from '../../drops/DropParts.jsx'
import { dropStateOf, isDropNeedsApproval, isPending } from '../../drops/dropRule.js'
import { useDropFlow } from '../../drops/useDropFlow.jsx'

const API_BASE = import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL || ''

function participationUrl(token, suffix = '') {
  return `${API_BASE}/public/participations/${encodeURIComponent(token)}${suffix}`
}

// Error con status/code/detail del backend (mismo molde que los apiFetch de la app),
// así isDropNeedsApproval() reconoce el 409 de "esta baja hay que pedirla".
async function errorFrom(res, fallback) {
  let body = null
  try { body = await res.json() } catch { /* sin cuerpo JSON */ }
  // El 404 trae un código (INVALID_MANAGEMENT_TOKEN), no un texto para mostrar.
  const detail = res.status === 404
    ? 'Este link de gestión no es válido o expiró.'
    : typeof body?.detail === 'string' ? body.detail : ''
  const err = new Error(detail || fallback)
  err.status = res.status
  err.code = body?.code
  err.detail = detail
  return err
}

// Rediseño UX 0e: a menos de N h del partido la baja se pide con el token y la acepta
// un organizador; mientras tanto el externo sigue anotado.
async function requestExternalDrop(token, reason) {
  const res = await fetch(participationUrl(token, '/drop-request'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: reason?.trim() || null }),
  })
  if (!res.ok) throw await errorFrom(res, 'Reintentá en un rato.')
  return res.json()
}

async function withdrawExternalDrop(token) {
  const res = await fetch(participationUrl(token, '/drop-request'), { method: 'DELETE' })
  if (!res.ok) throw await errorFrom(res, 'Reintentá en un rato.')
  return res.json()
}

function fmtDateTime(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso)
  return d.toLocaleString()
}

function Shell({ children }) {
  return (
    <main className="min-h-screen bg-gradient-to-b from-zinc-950 via-zinc-950 to-black text-white">
      <div className="mx-auto max-w-lg px-4 py-6">{children}</div>
    </main>
  )
}

const STATUS_LABEL = {
  CONFIRMED: { text: 'Confirmada', cls: 'bg-emerald-500/20 text-emerald-200' },
  WAITLIST: { text: 'En lista de espera', cls: 'bg-amber-500/20 text-amber-200' },
  CANCELLED: { text: 'Cancelada', cls: 'bg-white/10 text-white/50' },
}

export default function ExternalParticipationPage() {
  const { token } = useParams()
  const [data, setData] = useState(null)
  const [status, setStatus] = useState('loading') // loading | ok | notfound | error
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [confirmOpen, setConfirmOpen] = useState(false)

  // silent: recarga después de una acción; si falla, se queda con lo que ya mostraba.
  const load = useCallback(async ({ silent = false } = {}) => {
    if (!token) return
    try {
      const res = await fetch(participationUrl(token))
      if (res.status === 404) { setStatus('notfound'); return }
      if (!res.ok) { if (!silent) setStatus('error'); return }
      setData(await res.json())
      setStatus('ok')
    } catch {
      if (!silent) setStatus('error')
    }
  }, [token])

  // Fetch-on-mount; el estado inicial ya es 'loading'.
  useEffect(() => { load() }, [load])

  const reload = useCallback(() => load({ silent: true }), [load])

  // Sin sesión, la config de /config llega vacía y la hoja dice "Falta poco para el partido".
  const drops = useDropFlow({
    ui: 'external',
    onChanged: reload,
    request: (_registrationId, reason) => requestExternalDrop(token, reason),
    withdraw: () => withdrawExternalDrop(token),
  })

  function askDrop() {
    setMsg('')
    drops.ask({ registrationId: data?.participation_id, startsAt: data?.event?.starts_at })
  }

  async function cancel() {
    if (busy) return
    setBusy(true)
    setMsg('')
    try {
      const res = await fetch(participationUrl(token, '/cancel'), { method: 'POST' })
      if (!res.ok) {
        const err = await errorFrom(res, '')
        if (isDropNeedsApproval(err)) {
          // El dato estaba viejo: ya entró en la ventana, así que la baja se pide.
          setConfirmOpen(false)
          askDrop()
          reload()
          return
        }
        setMsg(err.detail || 'No se pudo cancelar. Reintentá.')
        return
      }
      const body = await res.json()
      setData((d) => (d ? { ...d, status: 'CANCELLED' } : d))
      setMsg(body.promoted
        ? 'Inscripción cancelada. Se liberó tu lugar y entró alguien de la lista de espera.'
        : 'Inscripción cancelada.')
    } catch {
      setMsg('Sin conexión. Reintentá.')
    } finally {
      setBusy(false)
      setConfirmOpen(false)
    }
  }

  if (status === 'loading') return <Shell><div className="app-card p-6 text-white/70">Cargando…</div></Shell>

  if (status === 'notfound') {
    return (
      <Shell>
        <div className="app-card p-6" data-testid="participation-notfound">
          <h1 className="text-lg font-semibold">Link no válido</h1>
          <p className="mt-1 text-sm text-white/60">Este link de gestión no es válido o expiró.</p>
        </div>
      </Shell>
    )
  }

  if (status === 'error') {
    return (
      <Shell>
        <div className="app-card p-6">
          <p className="text-sm text-rose-200" role="alert">No se pudo cargar. Reintentá.</p>
          <button onClick={() => { setStatus('loading'); load() }} className="mt-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm">Reintentar</button>
        </div>
      </Shell>
    )
  }

  const st = STATUS_LABEL[data.status] || { text: data.status, cls: 'bg-white/10 text-white/60' }
  const cancelled = data.status === 'CANCELLED'
  const { needsApproval, request: dropRequest } = dropStateOf(data)
  const anyBusy = busy || drops.busy
  // Con una baja pedida (o rechazada) dentro de la ventana, las acciones son las del
  // estado ("Al final voy" / "Volver a pedirla"); sin pedida, el botón abre la hoja.
  const showMainBtn = !cancelled && !(needsApproval && dropRequest)
  return (
    <Shell>
      <div className="app-card p-5" data-testid="participation-detail">
        <div className="text-xs font-semibold uppercase tracking-wide text-white/50">Tu inscripción</div>
        <h1 className="mt-1 text-xl font-semibold">{data.event?.title}</h1>
        <p className="mt-1 text-sm text-white/70">📍 {data.event?.location_name}</p>
        <p className="mt-1 text-sm text-white/70">🗓️ {fmtDateTime(data.event?.starts_at)}</p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-sm text-white/70">{data.display_name}</span>
          <span className={cn('rounded-full px-3 py-1 text-xs font-semibold', st.cls)} data-testid="participation-status">{st.text}</span>
          {data.court_name && !cancelled && <span className="rounded-full bg-white/10 px-3 py-1 text-xs text-white/70">{data.court_name}</span>}
        </div>

        {cancelled && data.drop_resolution?.status === 'APPROVED' && (
          <div className="mt-4 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-100"
            role="status" data-testid="drop-accepted-notice">
            Un organizador aceptó tu baja.
          </div>
        )}

        {!cancelled && dropRequest && (
          <DropRequestStatus
            request={dropRequest}
            busy={anyBusy}
            onWithdraw={isPending(dropRequest) ? () => drops.withdraw(data.participation_id) : undefined}
            onAskAgain={needsApproval ? askDrop : undefined}
            className="mt-4"
          />
        )}

        {msg && <div className="mt-4 rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-sm text-white/80">{msg}</div>}

        {showMainBtn && (needsApproval ? (
          <button onClick={askDrop} disabled={anyBusy} data-testid="participation-request-drop-btn"
            className="mt-5 w-full rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-2 text-sm font-semibold text-rose-100 hover:bg-rose-500/25 disabled:opacity-40">
            Pedir la baja
          </button>
        ) : (
          <button onClick={() => setConfirmOpen(true)} disabled={anyBusy} data-testid="participation-cancel-btn"
            className="mt-5 w-full rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-2 text-sm font-semibold text-rose-100 hover:bg-rose-500/25 disabled:opacity-40">
            {busy ? 'Cancelando…' : 'Cancelar mi inscripción'}
          </button>
        ))}
      </div>

      {/* §7.2: liberar el lugar afecta a la espera, así que se confirma. */}
      <Dialog
        open={confirmOpen}
        title="¿Liberás tu lugar?"
        confirmLabel="Sí, liberar mi lugar"
        cancelLabel="Me quedo"
        busy={busy}
        onConfirm={cancel}
        onCancel={() => setConfirmOpen(false)}
        confirmTestId="participation-cancel-confirm-btn"
      >
        Tu lugar queda libre para otro.
      </Dialog>

      {/* 0e: "Pedir la baja" cerca del partido (la acepta un organizador). */}
      {drops.sheet}
    </Shell>
  )
}
