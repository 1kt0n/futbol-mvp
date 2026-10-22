"""
Bajas pedidas (rediseño UX 0e, docs/ux/iteracion-0e-plan.md).

A menos de DROP_APPROVAL_HOURS del inicio, la baja propia, la de un invitado propio y la de
un externo con su link no se ejecutan: quedan pedidas en event_drop_requests y el jugador
sigue anotado (CONFIRMED) hasta que alguien con registrations.manage la acepta en Gestión.

Siguen libres:
- salir de la lista de espera (no libera un lugar);
- la baja dentro de los DROP_APPROVAL_GRACE_MINUTES (10) de anotarse (el "Deshacer", o
  un toque equivocado);
- la baja de una pseudo-cancha ("Suplentes", "espera") de un partido con canchas reales:
  no deja un hueco (pseudo_exempt);
- quien ya puede bajar a otros (registrations.manage, capitán de esa cancha o capitán
  legacy): ellos aprueban, no piden.

Acá están las piezas que comparten events.py, events_public.py, calendar.py, el admin y las
finalizaciones. Todo lo que toca la tabla pasa por table_exists(): si se deploya antes de
correr la 024, la regla queda apagada en vez de tirar la Home.
"""
import time
from datetime import datetime, timedelta, timezone

from fastapi.responses import JSONResponse
from sqlalchemy import text

from app import settings
from app.utils.audit import write_audit
from app.utils.courts import is_pseudo_court

CODE = "DROP_NEEDS_APPROVAL"

_table_ok = False
_table_checked_at = 0.0
_RECHECK_SECONDS = 60


def table_exists(conn) -> bool:
    """¿Está la migración 024? Un sí se recuerda; un no se vuelve a mirar cada minuto."""
    global _table_ok, _table_checked_at
    if _table_ok:
        return True
    now = time.monotonic()
    if _table_checked_at and now - _table_checked_at < _RECHECK_SECONDS:
        return False
    _table_checked_at = now
    _table_ok = bool(conn.execute(text(
        "select to_regclass('public.event_drop_requests') is not null"
    )).scalar())
    return _table_ok


def rule_enabled(conn) -> bool:
    return settings.DROP_APPROVAL_ENABLED and table_exists(conn)


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def pseudo_exempt(conn, event_id, court_name: str | None) -> bool:
    """
    ¿La inscripción está en una pseudo-cancha ("Suplentes", "sala de espera") de un partido
    que además tiene canchas reales? Bajarse de ahí no deja un hueco. Imita a
    courts.eligible_courts: si todas las canchas son "pseudo", cuentan como reales.
    """
    if not is_pseudo_court(court_name):
        return False
    names = conn.execute(text("select name from public.event_courts where event_id = :e"),
                         {"e": event_id}).scalars().all()
    return any(not is_pseudo_court(n) for n in names)


def check(*, source: str | None, reg_status: str, starts_at: datetime, created_at: datetime | None,
          pseudo: bool, exemption: str | None, rule_on: bool,
          now: datetime | None = None) -> tuple[bool, dict]:
    """
    ¿Esta baja la tiene que aceptar un organizador? Devuelve (necesita, metadata para el
    audit de la baja libre). Función pura: la usan la baja, /events/active, el calendario
    y el link del externo, siempre con los mismos datos.

    - source: el de can_cancel_registration ('self', 'guest_owner', 'admin', ...); el
      externo con su link entra como 'self'.
    - pseudo: pseudo_exempt(...) de la cancha de la inscripción.
    - exemption: 'admin' | 'captain' | 'legacy_captain' | None (ver events.drop_exemption).
    """
    if not rule_on or source not in ("self", "guest_owner") or reg_status != "CONFIRMED":
        return False, {}
    now = now or datetime.now(timezone.utc)
    starts_at = _aware(starts_at)
    if now < starts_at - timedelta(hours=settings.DROP_APPROVAL_HOURS):
        return False, {}
    # Dentro de la ventana: las salidas libres quedan marcadas para la métrica (BAJAS-0E).
    created_at = _aware(created_at)
    if created_at is not None and now - created_at < timedelta(minutes=settings.DROP_APPROVAL_GRACE_MINUTES):
        return False, {"undo_window": True}
    if pseudo:
        return False, {"pseudo_court": True}
    if exemption:
        return False, {"drop_approval_exempt": exemption}
    return True, {}


def message() -> str:
    # Texto plano: los clientes viejos de la PWA muestran `detail` tal cual.
    return (f"Faltan menos de {settings.DROP_APPROVAL_HOURS} h para el partido: la baja la tiene "
            "que aceptar un organizador. Escribile para pedírsela.")


def conflict_response() -> JSONResponse:
    """409 de la baja que hay que pedir: `detail` para el cliente viejo, `code` para el nuevo."""
    return JSONResponse(status_code=409, content={"detail": message(), "code": CODE})


def _iso(value) -> str | None:
    return value.isoformat() if value else None


def serialize(row) -> dict | None:
    if not row:
        return None
    return {
        "id": str(row["id"]),
        "status": row["status"],
        "reason": row["reason"],
        "resolution_note": row["resolution_note"],
        "created_at": _iso(row["created_at"]),
        "resolved_at": _iso(row["resolved_at"]),
    }


_COLUMNS = "d.id, d.status, d.reason, d.resolution_note, d.created_at, d.resolved_at"


def latest_for_registrations(conn, registration_ids: list[str]) -> dict[str, dict]:
    """
    Última pedida PENDING o DENIED de cada inscripción, solo de su vida actual: re-anotarse
    reusa la fila y le reinicia created_at (events.register_user), así que una pedida
    anterior a eso es de otra vez que estuvo anotado.
    """
    ids = [str(x) for x in registration_ids if x]
    if not ids or not table_exists(conn):
        return {}
    rows = conn.execute(text(f"""
        select distinct on (d.registration_id) d.registration_id::text as registration_id, {_COLUMNS}
        from public.event_drop_requests d
        join public.event_registrations r on r.id = d.registration_id
        where d.registration_id = any(CAST(:ids AS uuid[]))
          and d.created_at >= r.created_at
        order by d.registration_id, d.created_at desc
    """), {"ids": ids}).mappings().all()
    return {r["registration_id"]: serialize(r) for r in rows if r["status"] in ("PENDING", "DENIED")}


def approved_resolution(conn, registration_id) -> dict | None:
    """Para el externo con su link: si un organizador aceptó su baja ("Tu baja fue aceptada")."""
    if not table_exists(conn):
        return None
    row = conn.execute(text("""
        select d.resolved_at
        from public.event_drop_requests d
        join public.event_registrations r on r.id = d.registration_id
        where d.registration_id = :registration_id and d.status = 'APPROVED' and r.status = 'CANCELLED'
          and d.created_at >= r.created_at
        order by d.resolved_at desc
        limit 1
    """), {"registration_id": registration_id}).mappings().first()
    return {"status": "APPROVED", "resolved_at": _iso(row["resolved_at"])} if row else None


def pending_registration_ids(conn, event_id) -> set[str]:
    """Inscripciones activas del partido con una baja pedida (chip "Pidió la baja")."""
    if not table_exists(conn):
        return set()
    rows = conn.execute(text("""
        select d.registration_id::text as registration_id
        from public.event_drop_requests d
        join public.event_registrations r on r.id = d.registration_id
        where d.event_id = :event_id
          and d.status = 'PENDING'
          and r.status = 'CONFIRMED'
          and d.created_at >= r.created_at
    """), {"event_id": event_id}).mappings().all()
    return {r["registration_id"] for r in rows}


def resolutions_for_viewer(conn, event_id, actor_user_id) -> list[dict]:
    """
    Bajas que el viewer pidió en este partido y un organizador aceptó, mientras el partido
    no se finalice ("Tu baja fue aceptada"). Sin esto el jugador solo ve que desapareció.
    """
    if not actor_user_id or not table_exists(conn):
        return []
    rows = conn.execute(text("""
        select d.id::text as id, d.registration_id::text as registration_id, d.resolved_at,
               r.registration_type, r.guest_name
        from public.event_drop_requests d
        join public.event_registrations r on r.id = d.registration_id
        join public.events e on e.id = d.event_id
        where d.event_id = :event_id
          and d.requested_by_user_id = :actor_user_id
          and d.status = 'APPROVED'
          and r.status = 'CANCELLED'
          and d.created_at >= r.created_at
          and e.status <> 'FINALIZED'
        order by d.resolved_at desc
    """), {"event_id": event_id, "actor_user_id": actor_user_id}).mappings().all()
    return [{
        "id": r["id"],
        "registration_id": r["registration_id"],
        "guest_name": r["guest_name"] if r["registration_type"] == "GUEST" else None,
        "resolved_at": _iso(r["resolved_at"]),
    } for r in rows]


def get_pending(conn, registration_id):
    return conn.execute(text(f"""
        select {_COLUMNS} from public.event_drop_requests d
        where d.registration_id = :registration_id and d.status = 'PENDING'
    """), {"registration_id": registration_id}).mappings().first()


def create(conn, *, event_id, registration_id, requested_by_user_id, reason: str | None):
    """Crea la pedida (o devuelve la que ya estaba). Llamar con lock_event_occupancy tomado."""
    existing = get_pending(conn, registration_id)
    if existing:
        return existing, False
    row = conn.execute(text("""
        insert into public.event_drop_requests (event_id, registration_id, requested_by_user_id, reason)
        values (:event_id, :registration_id, :requested_by_user_id, :reason)
        returning id, status, reason, resolution_note, created_at, resolved_at
    """), {
        "event_id": event_id,
        "registration_id": registration_id,
        "requested_by_user_id": requested_by_user_id,
        "reason": reason,
    }).mappings().first()
    return row, True


def close_pending(conn, *, event_id, registration_id, status: str, actor_user_id,
                  note: str | None = None, via: str) -> list[str]:
    """
    Cierra la pedida abierta de una inscripción (APPROVED, WITHDRAWN o EXPIRED) y la
    audita. Lo llaman todas las bajas, para que ninguna pedida quede colgada de una
    inscripción que ya no está. Devuelve los ids cerrados (0 o 1).
    """
    if not table_exists(conn):
        return []
    rows = conn.execute(text("""
        update public.event_drop_requests
        set status = :status, resolved_at = now(), resolved_by_user_id = :actor_user_id,
            resolution_note = coalesce(:note, resolution_note)
        where registration_id = :registration_id and status = 'PENDING'
        returning id::text as id
    """), {
        "status": status,
        "actor_user_id": actor_user_id,
        "note": note,
        "registration_id": registration_id,
    }).mappings().all()
    for r in rows:
        write_audit(conn, event_id=event_id, actor_user_id=actor_user_id,
                    action=f"DROP_REQUEST_{status}", target_registration_id=registration_id,
                    metadata={"drop_request_id": r["id"], "via": via})
    return [r["id"] for r in rows]


def expire_for_events(conn, event_ids: list[str], actor_user_id=None) -> int:
    """Al finalizar: las pedidas abiertas vencen y el jugador queda como que fue."""
    ids = [str(x) for x in event_ids if x]
    if not ids or not table_exists(conn):
        return 0
    rows = conn.execute(text("""
        update public.event_drop_requests
        set status = 'EXPIRED', resolved_at = now()
        where event_id = any(CAST(:ids AS uuid[])) and status = 'PENDING'
        returning id::text as id, event_id, registration_id
    """), {"ids": ids}).mappings().all()
    for r in rows:
        write_audit(conn, event_id=r["event_id"], actor_user_id=actor_user_id,
                    action="DROP_REQUEST_EXPIRED", target_registration_id=r["registration_id"],
                    metadata={"drop_request_id": r["id"], "via": "finalize"})
    return len(rows)
