"""
Gestión › Bajas pedidas (rediseño UX 0e, docs/ux/iteracion-0e-plan.md).

Las ve y las resuelve quien tiene registrations.manage (el mismo permiso que da de baja a
cualquiera). El molde es el de los desbloqueos de PIN (admin_users.py).
"""
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.routers.events import _do_cancel, _load_registration, _registration_brief, lock_event_occupancy
from app.schemas import DropRequestDeny
from app.settings import engine
from app.utils import drop_requests
from app.utils.audit import write_audit
from app.utils.deps import get_actor_user_id
from app.utils.permissions import require_permission

router = APIRouter()

PERMISSION = "registrations.manage"


def _iso(value):
    return value.isoformat() if value else None


@router.get("/drop-requests")
def list_drop_requests(actor_user_id: str = Depends(get_actor_user_id)):
    """
    Bajas pedidas abiertas, el partido más cercano primero. Solo las de la inscripción
    actual (una pedida de antes de re-anotarse no cuenta) y de partidos sin finalizar.
    `requests` va como en /admin/unlock-requests: el contador de Gestión lee su largo.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, PERMISSION)
        if not drop_requests.table_exists(conn):
            return {"requests": []}
        rows = conn.execute(text("""
            select d.id, d.reason, d.created_at, d.registration_id,
                   r.registration_type, r.guest_name, r.court_id,
                   u.full_name as player_name, u.phone_e164 as player_phone,
                   cb.full_name as created_by_name, cb.phone_e164 as created_by_phone,
                   e.id as event_id, e.title as event_title, e.starts_at,
                   (e.starts_at <= now()) as started,
                   c.name as court_name, c.is_open as court_is_open,
                   (select w.registration_id
                      from (select wr.id as registration_id
                              from public.event_registrations wr
                             where wr.event_id = e.id and wr.status = 'WAITLIST' and wr.court_id is null
                             order by wr.created_at asc
                             limit 1) w) as next_waitlist_id
            from public.event_drop_requests d
            join public.event_registrations r on r.id = d.registration_id
            join public.events e on e.id = d.event_id
            left join public.users u on u.id = r.user_id
            left join public.users cb on cb.id = r.created_by_user_id
            left join public.event_courts c on c.id = r.court_id
            where d.status = 'PENDING'
              and r.status = 'CONFIRMED'
              and d.created_at >= r.created_at
              and e.status <> 'FINALIZED'
            order by e.starts_at asc, d.created_at asc
        """)).mappings().all()

        requests = []
        for x in rows:
            kind = x["registration_type"]
            if kind == "USER":
                name, phone = x["player_name"], x["player_phone"]
            elif kind == "GUEST":
                # Para hablar de un invitado, se le escribe a quien lo cargó.
                name, phone = x["guest_name"], x["created_by_phone"]
            else:  # EXTERNAL: su contacto va cifrado y no se expone acá.
                name, phone = x["guest_name"], None
            # Quién entraría desde la espera (promote_first_waitlist necesita la cancha abierta).
            takes_spot = None
            if x["next_waitlist_id"] and x["court_is_open"]:
                brief = _registration_brief(conn, x["next_waitlist_id"])
                takes_spot = brief["name"] if brief else None
            requests.append({
                "id": str(x["id"]),
                "registration_id": str(x["registration_id"]),
                "registration_type": kind,
                "name": name,
                "created_by_name": x["created_by_name"] if kind == "GUEST" else None,
                "phone": phone,
                "reason": x["reason"],
                "created_at": _iso(x["created_at"]),
                "event_id": str(x["event_id"]),
                "event_title": x["event_title"],
                "starts_at": _iso(x["starts_at"]),
                "started": bool(x["started"]),
                "court_name": x["court_name"],
                "takes_spot": takes_spot,
            })
    return {"requests": requests}


def _pending_for_update(conn, request_id: str):
    return conn.execute(text("""
        select id, event_id, registration_id, requested_by_user_id, status, created_at
        from public.event_drop_requests
        where id = CAST(:id AS uuid)
        for update
    """), {"id": request_id}).mappings().first()


def _event_of(conn, request_id: str):
    return conn.execute(text("""
        select event_id from public.event_drop_requests where id = CAST(:id AS uuid)
    """), {"id": request_id}).scalar()


@router.post("/drop-requests/{request_id}/approve")
def approve_drop_request(request_id: str, actor_user_id: str = Depends(get_actor_user_id)):
    """
    Acepta la baja: cancela la inscripción con la misma lógica que la baja directa
    (audit CANCEL_REGISTRATION con source='drop_request') y, si hay espera, entra el
    primero. Todo en una transacción.
    """
    with engine.begin() as conn:
        require_permission(conn, actor_user_id, PERMISSION)
        if not drop_requests.table_exists(conn):
            raise HTTPException(status_code=404, detail="Solicitud no encontrada.")
        event_id = _event_of(conn, request_id)
        if not event_id:
            raise HTTPException(status_code=404, detail="Solicitud no encontrada.")
        lock_event_occupancy(conn, event_id)

        req = _pending_for_update(conn, request_id)
        if not req or req["status"] != "PENDING":
            raise HTTPException(status_code=409, detail="Ya la resolvió otra persona.")

        reg = _load_registration(conn, req["registration_id"], for_update=True)
        stale = (not reg or reg["status"] != "CONFIRMED"
                 or req["created_at"] < reg["created_at"] or reg["event_status"] == "FINALIZED")
        if stale:
            # La inscripción ya no está (o es otra vida de la fila): la pedida vence. Se
            # devuelve la respuesta en vez de lanzar, para que el EXPIRED se commitee.
            drop_requests.close_pending(conn, event_id=event_id, registration_id=req["registration_id"],
                                        status="EXPIRED", actor_user_id=actor_user_id, via="stale")
            detail = ("El partido ya se finalizó." if reg and reg["event_status"] == "FINALIZED"
                      else "La inscripción ya no está activa.")
            return JSONResponse(status_code=409, content={"detail": detail})

        metadata = {
            "reason": "manual_cancel",
            "source": "drop_request",
            "drop_request_id": str(req["id"]),
            "requested_by": str(req["requested_by_user_id"]) if req["requested_by_user_id"] else None,
        }
        conn.execute(text("""
            update public.event_drop_requests
            set status = 'APPROVED', resolved_at = now(), resolved_by_user_id = :actor
            where id = :id
        """), {"id": req["id"], "actor": actor_user_id})
        write_audit(conn, event_id=event_id, actor_user_id=actor_user_id, action="DROP_REQUEST_APPROVED",
                    target_registration_id=req["registration_id"],
                    metadata={"drop_request_id": str(req["id"]), "via": "gestion"})
        promoted_id = _do_cancel(conn, reg, actor_user_id, metadata, close_as=None)

        return {
            "ok": True,
            "promoted": _registration_brief(conn, promoted_id) if promoted_id else None,
        }


@router.post("/drop-requests/{request_id}/deny")
def deny_drop_request(request_id: str, body: DropRequestDeny | None = None,
                      actor_user_id: str = Depends(get_actor_user_id)):
    """Rechaza la baja: el jugador sigue anotado y ve la nota. La puede volver a pedir."""
    with engine.begin() as conn:
        require_permission(conn, actor_user_id, PERMISSION)
        if not drop_requests.table_exists(conn):
            raise HTTPException(status_code=404, detail="Solicitud no encontrada.")
        event_id = _event_of(conn, request_id)
        if not event_id:
            raise HTTPException(status_code=404, detail="Solicitud no encontrada.")
        # Mismo orden de locks que aceptar, retirar y la baja directa (sin esto se pueden trabar).
        lock_event_occupancy(conn, event_id)
        row = conn.execute(text("""
            update public.event_drop_requests
            set status = 'DENIED', resolved_at = now(), resolved_by_user_id = :actor,
                resolution_note = :note
            where id = CAST(:id AS uuid) and status = 'PENDING'
            returning id, event_id, registration_id
        """), {"id": request_id, "actor": actor_user_id,
               "note": body.note if body else None}).mappings().first()
        if not row:
            raise HTTPException(status_code=409, detail="Ya la resolvió otra persona.")
        write_audit(conn, event_id=row["event_id"], actor_user_id=actor_user_id, action="DROP_REQUEST_DENIED",
                    target_registration_id=row["registration_id"],
                    metadata={"drop_request_id": str(row["id"]), "has_note": bool(body and body.note)})
    return {"ok": True}
