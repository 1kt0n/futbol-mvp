import json
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, Depends
from app.utils.deps import get_actor_user_id
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.settings import (
    engine,
    EVENT_ACCESS_ENABLED,
    EVENT_PASSWORDS_ENABLED,
    EXTERNAL_REGISTRATION_ENABLED,
)
from app.schemas import (
    CreateEventRequest,
    DuplicateEventRequest,
    UpdateEventRequest,
    CreateCourtRequest,
    UpdateCourtRequest,
    AssignCaptainRequest,
    UpdateEventVisibilityRequest,
    UpdateEventAccessRequest,
)
from app.utils.datetime_parser import parse_client_datetime
from app.utils.permissions import require_permission, get_effective_permissions
from app.routers.events import fill_from_waitlist, lock_event_occupancy
from app.utils import drop_requests
from app.utils.security import (
    gen_share_code,
    gen_salt,
    hash_event_password,
    assert_event_password,
    gen_management_token,
    hash_management_token,
)
from app.utils.contact_crypto import decrypt_contact

router = APIRouter()

# Columnas de acceso que se leen para armar el payload (nunca se exponen hash/salt).
_ACCESS_COLS = (
    "access_mode, allow_external_registration, share_code, "
    "password_hash, password_version, public_roster_visibility"
)


def _access_payload(ev) -> dict:
    """Info de acceso sin secretos, para respuestas de admin."""
    code = ev["share_code"]
    return {
        "access_mode": ev["access_mode"],
        "public_roster_visibility": ev["public_roster_visibility"],
        "allow_external_registration": ev["allow_external_registration"],
        "password_set": ev["password_hash"] is not None,
        "password_version": ev["password_version"],
        "share_code": code,
        # Ruta relativa; el frontend arma la URL absoluta con su propio origin.
        "share_path": f"/e/{code}" if code else None,
    }


def _clean_description(value: str | None) -> str | None:
    """Normaliza la descripcion: vacio/espacios -> NULL."""
    cleaned = (value or "").strip()
    return cleaned or None


def _broadcast_global_event_to_bell(conn, event_title: str) -> None:
    """Notificacion best-effort cuando un evento se marca como GLOBAL.

    Va en un SAVEPOINT: si el insert falla, solo se descarta el aviso. Sin esto, la
    transacción que lo llama quedaba abortada y se perdía el evento aunque se respondiera 200.
    """
    try:
        with conn.begin_nested():
            conn.execute(text("""
                INSERT INTO public.notifications (
                    kind, title, message, action_url,
                    starts_at, expires_at, is_active, created_at, updated_at
                )
                VALUES (
                    'INFO',
                    'Nuevo en el calendario',
                    :message,
                    '/calendar',
                    now(),
                    now() + interval '48 hours',
                    true,
                    now(),
                    now()
                )
            """), {"message": event_title})
    except Exception:
        pass


@router.post("/events")
def create_event(body: CreateEventRequest, actor_user_id: str = Depends(get_actor_user_id)):
    """
    Crea un nuevo evento. Solo admin/super_admin.
    El evento arranca con status='OPEN' siempre.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'events.create')

    try:
        starts_at_value = parse_client_datetime(body.starts_at, "starts_at", required=True)
        close_at_value = parse_client_datetime(body.close_at, "close_at")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    with engine.begin() as conn:
        # Crear evento
        event = conn.execute(text("""
            INSERT INTO public.events (
                title,
                description,
                starts_at,
                location_name,
                close_at,
                status,
                visibility,
                created_by_user_id,
                created_at,
                updated_at
            )
            VALUES (
                :title,
                :description,
                :starts_at,
                :location_name,
                :close_at,
                'OPEN',
                :visibility,
                :created_by_user_id,
                now(),
                now()
            )
            RETURNING id, title, description, starts_at, location_name, status, close_at, visibility
        """), {
            "title": body.title,
            "description": _clean_description(body.description),
            "starts_at": starts_at_value,
            "location_name": body.location_name,
            "close_at": close_at_value,
            "visibility": body.visibility,
            "created_by_user_id": actor_user_id
        }).mappings().first()

        # Audit log
        conn.execute(text("""
            INSERT INTO public.event_audit_log (
                event_id, actor_user_id, action, metadata
            )
            VALUES (
                :event_id, :actor_user_id, 'CREATE_EVENT', CAST(:metadata AS jsonb)
            )
        """), {
            "event_id": event["id"],
            "actor_user_id": actor_user_id,
            "metadata": json.dumps({"visibility": event["visibility"]}),
        })

        if event["visibility"] == "GLOBAL":
            _broadcast_global_event_to_bell(conn, event["title"])

        return {
            "event_id": str(event["id"]),
            "title": event["title"],
            "description": event["description"],
            "starts_at": str(event["starts_at"]),
            "location_name": event["location_name"],
            "status": event["status"],
            "visibility": event["visibility"],
            "close_at": str(event["close_at"]) if event["close_at"] else None,
            "message": f"Evento '{event['title']}' creado exitosamente con estado OPEN."
        }


@router.post("/events/{event_id}/duplicate")
def duplicate_event(
    event_id: str,
    body: DuplicateEventRequest,
    actor_user_id: str = Depends(get_actor_user_id),
):
    """
    Repetir un evento (iter 0d). En una sola transacción crea uno nuevo en `starts_at`
    (por defecto, la misma franja +7 días) con el mismo título, lugar, descripción,
    visibilidad y acceso (modo, clave, externos y roster), un share_code nuevo y las
    canchas abiertas con sort_order 1..n. Audita con source='quick_repeat'.
    """
    with engine.connect() as conn:
        # Lo mismo que hace falta para crear el evento y sus canchas a mano.
        require_permission(conn, actor_user_id, 'events.create')
        require_permission(conn, actor_user_id, 'courts.manage')
        # Copiar el acceso (link, clave, externos) pide lo mismo que configurarlo a mano
        # en PATCH /access: events.manage y el flag prendido. Si no, nace "solo miembros".
        perms = get_effective_permissions(conn, actor_user_id)
        can_copy_access = EVENT_ACCESS_ENABLED and ("*" in perms or "events.manage" in perms)

    try:
        starts_at_value = parse_client_datetime(body.starts_at, "starts_at")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    now = datetime.now(timezone.utc)
    if starts_at_value is not None and starts_at_value <= now:
        raise HTTPException(status_code=400, detail="La fecha del partido ya pasó. Elegí una fecha futura.")

    with engine.begin() as conn:
        src = conn.execute(text(f"""
            SELECT id, title, description, starts_at, location_name, visibility,
                   {_ACCESS_COLS}, password_salt
            FROM public.events
            WHERE id = :event_id
        """), {"event_id": event_id}).mappings().first()

        if not src:
            raise HTTPException(status_code=404, detail="Evento no encontrado.")

        if body.courts is not None:
            courts = [(c.name, c.capacity) for c in body.courts]
        else:
            courts = [(c["name"], c["capacity"]) for c in conn.execute(text("""
                SELECT name, capacity
                FROM public.event_courts
                WHERE event_id = :event_id
                ORDER BY sort_order ASC, created_at ASC, id ASC
            """), {"event_id": event_id}).mappings()]

        # Por defecto, la misma franja la próxima semana que todavía no pasó.
        if starts_at_value is None:
            starts_at_value = src["starts_at"] + timedelta(days=7)
            while starts_at_value <= now:
                starts_at_value += timedelta(days=7)

        # Repetir dos veces la misma franja (doble toque, reintento tras un corte) crearía
        # otro partido con otro link: si ya hay uno activo a esa hora en ese lugar, se avisa.
        location_name = body.location_name or src["location_name"]
        clash = conn.execute(text("""
            SELECT title FROM public.events
            WHERE starts_at = :starts_at
              AND lower(trim(location_name)) = lower(trim(:location_name))
              AND status IN ('OPEN', 'CLOSED')
            LIMIT 1
        """), {"starts_at": starts_at_value, "location_name": location_name}).mappings().first()
        if clash:
            raise HTTPException(
                status_code=409,
                detail=f"Ya hay un partido para ese día y hora en {location_name}: '{clash['title']}'.",
            )

        # Acceso: se copia solo si el actor podría configurarlo a mano y los flags lo permiten.
        # Nunca se degrada de LINK_PASSWORD a LINK_ACCESS: quedaría abierto sin clave.
        access_mode = src["access_mode"] if can_copy_access else "MEMBERS_ONLY"
        if access_mode == "LINK_PASSWORD" and not EVENT_PASSWORDS_ENABLED:
            access_mode = "MEMBERS_ONLY"
        has_link = access_mode in ("LINK_ACCESS", "LINK_PASSWORD")
        keep_password = access_mode == "LINK_PASSWORD"
        allow_external = bool(src["allow_external_registration"] and EXTERNAL_REGISTRATION_ENABLED and has_link)

        event = conn.execute(text(f"""
            INSERT INTO public.events (
                title, description, starts_at, location_name, close_at, status, visibility,
                access_mode, allow_external_registration, share_code,
                password_hash, password_salt, public_roster_visibility,
                created_by_user_id, created_at, updated_at
            )
            VALUES (
                :title, :description, :starts_at, :location_name, NULL, 'OPEN', :visibility,
                :access_mode, :allow_external, :share_code,
                :password_hash, :password_salt, :roster,
                :created_by_user_id, now(), now()
            )
            RETURNING id, title, description, starts_at, location_name, status, visibility, {_ACCESS_COLS}
        """), {
            "title": body.title or src["title"],
            "description": src["description"],
            "starts_at": starts_at_value,
            "location_name": location_name,
            "visibility": src["visibility"],
            "access_mode": access_mode,
            "allow_external": allow_external,
            "share_code": gen_share_code() if has_link else None,
            "password_hash": src["password_hash"] if keep_password else None,
            "password_salt": src["password_salt"] if keep_password else None,
            "roster": src["public_roster_visibility"] if has_link else "NONE",
            "created_by_user_id": actor_user_id,
        }).mappings().first()

        repeat_meta = {"source": "quick_repeat", "duplicated_from": str(src["id"])}

        conn.execute(text("""
            INSERT INTO public.event_audit_log (event_id, actor_user_id, action, metadata)
            VALUES (:event_id, :actor_user_id, 'CREATE_EVENT', CAST(:metadata AS jsonb))
        """), {
            "event_id": event["id"],
            "actor_user_id": actor_user_id,
            "metadata": json.dumps({
                "visibility": event["visibility"],
                **repeat_meta,
                "access_mode": event["access_mode"],
                "courts": len(courts),
            }),
        })

        courts_payload = []
        for sort_order, (name, capacity) in enumerate(courts, start=1):
            court = conn.execute(text("""
                INSERT INTO public.event_courts (
                    event_id, name, capacity, is_open, sort_order, created_at, updated_at
                )
                VALUES (:event_id, :name, :capacity, true, :sort_order, now(), now())
                RETURNING id, name, capacity, is_open, sort_order
            """), {
                "event_id": event["id"],
                "name": name,
                "capacity": capacity,
                "sort_order": sort_order,
            }).mappings().first()

            conn.execute(text("""
                INSERT INTO public.event_audit_log (event_id, actor_user_id, action, metadata)
                VALUES (:event_id, :actor_user_id, 'CREATE_COURT', CAST(:metadata AS jsonb))
            """), {
                "event_id": event["id"],
                "actor_user_id": actor_user_id,
                "metadata": json.dumps({
                    "court_id": str(court["id"]),
                    "court_name": name,
                    "capacity": capacity,
                    **repeat_meta,
                }),
            })

            courts_payload.append({
                "court_id": str(court["id"]),
                "name": court["name"],
                "capacity": court["capacity"],
                "is_open": court["is_open"],
                "sort_order": court["sort_order"],
            })

        if event["visibility"] == "GLOBAL":
            _broadcast_global_event_to_bell(conn, event["title"])

        return {
            "event_id": str(event["id"]),
            "duplicated_from": str(src["id"]),
            "title": event["title"],
            "description": event["description"],
            "starts_at": str(event["starts_at"]),
            "location_name": event["location_name"],
            "status": event["status"],
            "visibility": event["visibility"],
            "access": _access_payload(event),
            "courts": courts_payload,
            "message": f"Evento '{event['title']}' repetido exitosamente con estado OPEN.",
        }


@router.patch("/events/{event_id}")
def update_event(
    event_id: str,
    body: UpdateEventRequest,
    actor_user_id: str = Depends(get_actor_user_id),
):
    """
    Edita los datos de un evento ya creado: titulo, descripcion, fecha, lugar y cierre.
    Solo se modifican los campos presentes en el body (PATCH parcial).
    No toca canchas, inscripciones ni visibilidad (esa tiene su propio endpoint).
    """
    sent = body.model_fields_set

    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'events.manage')

        current = conn.execute(text("""
            SELECT id, title, description, starts_at, location_name, close_at, status, visibility
            FROM public.events
            WHERE id = :event_id
        """), {"event_id": event_id}).mappings().first()

        if not current:
            raise HTTPException(status_code=404, detail="Evento no encontrado.")

    # Cada entrada: (columna, valor nuevo). Solo se incluyen los campos enviados.
    incoming: list[tuple[str, object]] = []

    if "title" in sent:
        if not (body.title or "").strip():
            raise HTTPException(status_code=400, detail="El titulo no puede quedar vacio.")
        incoming.append(("title", body.title.strip()))

    if "description" in sent:
        incoming.append(("description", _clean_description(body.description)))

    if "location_name" in sent:
        if not (body.location_name or "").strip():
            raise HTTPException(status_code=400, detail="La ubicacion no puede quedar vacia.")
        incoming.append(("location_name", body.location_name.strip()))

    if "starts_at" in sent:
        if not (body.starts_at or "").strip():
            raise HTTPException(status_code=400, detail="La fecha de inicio no puede quedar vacia.")
        try:
            incoming.append(("starts_at", parse_client_datetime(body.starts_at, "starts_at", required=True)))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    if "close_at" in sent:
        try:
            incoming.append(("close_at", parse_client_datetime(body.close_at, "close_at")))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not incoming:
        raise HTTPException(status_code=400, detail="No se especificaron campos para actualizar.")

    # Solo tocamos (y auditamos) lo que realmente cambia: el form manda siempre
    # todos los campos, y no queremos ensuciar la auditoria con no-ops.
    updates = []
    params: dict = {"event_id": event_id}
    changes: dict = {}

    for column, new_value in incoming:
        old_value = current[column]
        if new_value == old_value:
            continue
        updates.append(f"{column} = :{column}")
        params[column] = new_value
        changes[column] = {
            "previous": str(old_value) if old_value is not None else None,
            "next": str(new_value) if new_value is not None else None,
        }

    if not changes:
        return {
            "event_id": str(current["id"]),
            "title": current["title"],
            "description": current["description"],
            "starts_at": str(current["starts_at"]),
            "location_name": current["location_name"],
            "status": current["status"],
            "visibility": current["visibility"],
            "close_at": str(current["close_at"]) if current["close_at"] else None,
            "changed_fields": [],
            "message": "No hubo cambios para guardar.",
        }

    updates.append("updated_at = now()")
    update_sql = f"UPDATE public.events SET {', '.join(updates)} WHERE id = :event_id"

    with engine.begin() as conn:
        updated = conn.execute(
            text(update_sql + " RETURNING id, title, description, starts_at, location_name, status, close_at, visibility"),
            params,
        ).mappings().first()

        conn.execute(text("""
            INSERT INTO public.event_audit_log (
                event_id, actor_user_id, action, metadata
            )
            VALUES (
                :event_id, :actor_user_id, 'UPDATE_EVENT', CAST(:metadata AS jsonb)
            )
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id,
            "metadata": json.dumps({
                "changed_fields": sorted(changes.keys()),
                "changes": changes,
            }),
        })

    return {
        "event_id": str(updated["id"]),
        "title": updated["title"],
        "description": updated["description"],
        "starts_at": str(updated["starts_at"]),
        "location_name": updated["location_name"],
        "status": updated["status"],
        "visibility": updated["visibility"],
        "close_at": str(updated["close_at"]) if updated["close_at"] else None,
        "changed_fields": sorted(changes.keys()),
        "message": "Evento actualizado exitosamente.",
    }


@router.patch("/events/{event_id}/visibility")
def update_event_visibility(
    event_id: str,
    body: UpdateEventVisibilityRequest,
    actor_user_id: str = Depends(get_actor_user_id),
):
    """
    Cambia la visibilidad del evento (PRIVATE <-> GLOBAL).
    Al pasar a GLOBAL, dispara una notificacion broadcast best-effort.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'events.manage')

        event = conn.execute(text("""
            SELECT id, title, visibility FROM public.events WHERE id = :event_id
        """), {"event_id": event_id}).mappings().first()

        if not event:
            raise HTTPException(status_code=404, detail="Evento no encontrado.")

    previous = event["visibility"]
    new_visibility = body.visibility

    with engine.begin() as conn:
        conn.execute(text("""
            UPDATE public.events
            SET visibility = :visibility, updated_at = now()
            WHERE id = :event_id
        """), {"event_id": event_id, "visibility": new_visibility})

        conn.execute(text("""
            INSERT INTO public.event_audit_log (
                event_id, actor_user_id, action, metadata
            )
            VALUES (
                :event_id, :actor_user_id, 'UPDATE_EVENT_VISIBILITY', CAST(:metadata AS jsonb)
            )
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id,
            "metadata": json.dumps({"previous": previous, "next": new_visibility}),
        })

        if new_visibility == "GLOBAL" and previous != "GLOBAL":
            _broadcast_global_event_to_bell(conn, event["title"])

    return {
        "event_id": event_id,
        "visibility": new_visibility,
        "message": f"Visibilidad actualizada a {new_visibility}.",
    }


@router.patch("/events/{event_id}/access")
def update_event_access(
    event_id: str,
    body: UpdateEventAccessRequest,
    actor_user_id: str = Depends(get_actor_user_id),
):
    """
    Configura el acceso de un evento: modo (MEMBERS_ONLY / LINK_ACCESS / LINK_PASSWORD),
    visibilidad del roster público y la clave (setear/rotar/borrar).
    Setear o borrar la clave incrementa password_version e invalida los grants previos.
    Nunca devuelve la clave ni su hash.
    """
    if not EVENT_ACCESS_ENABLED:
        raise HTTPException(status_code=403, detail="La configuración de acceso no está habilitada.")

    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'events.manage')

    new_mode = body.access_mode
    pwd = body.password
    pwd_action = pwd.action if pwd else "keep"

    if new_mode == "LINK_PASSWORD" and not EVENT_PASSWORDS_ENABLED:
        raise HTTPException(status_code=400, detail="Las contraseñas de evento no están habilitadas.")
    if pwd_action == "set" and not EVENT_PASSWORDS_ENABLED:
        raise HTTPException(status_code=400, detail="Las contraseñas de evento no están habilitadas.")

    with engine.begin() as conn:
        current = conn.execute(text(f"""
            SELECT id, {_ACCESS_COLS}, password_salt
            FROM public.events
            WHERE id = :event_id
            FOR UPDATE
        """), {"event_id": event_id}).mappings().first()

        if not current:
            raise HTTPException(status_code=404, detail="Evento no encontrado.")

        from_mode = current["access_mode"]

        # --- Contraseña ---
        password_hash = current["password_hash"]
        password_salt = current["password_salt"]
        password_version = current["password_version"]

        if pwd_action == "set":
            value = assert_event_password(pwd.value or "")
            password_salt = gen_salt()
            password_hash = hash_event_password(value, password_salt)
            password_version = password_version + 1
        elif pwd_action == "clear":
            password_hash = None
            password_salt = None
            password_version = password_version + 1

        password_set_after = password_hash is not None

        # 'Con enlace + contraseña' exige clave presente tras el cambio.
        if new_mode == "LINK_PASSWORD" and not password_set_after:
            raise HTTPException(
                status_code=400,
                detail="Para 'Con enlace + contraseña' tenés que setear una contraseña.",
            )

        # --- Roster público ---
        new_roster = body.public_roster_visibility or current["public_roster_visibility"]

        # --- Share code: se genera al pasar a un modo con enlace ---
        share_code = current["share_code"]
        generated = False
        if new_mode in ("LINK_ACCESS", "LINK_PASSWORD") and not share_code:
            share_code = gen_share_code()
            generated = True

        # allow_external solo si el flag global está activo y el modo tiene enlace.
        requested_ext = (
            body.allow_external_registration
            if body.allow_external_registration is not None
            else current["allow_external_registration"]
        )
        new_allow_external = bool(
            requested_ext and EXTERNAL_REGISTRATION_ENABLED
            and new_mode in ("LINK_ACCESS", "LINK_PASSWORD")
        )
        conn.execute(text("""
            UPDATE public.events
            SET access_mode = :access_mode,
                public_roster_visibility = :roster,
                share_code = :share_code,
                password_hash = :password_hash,
                password_salt = :password_salt,
                password_version = :password_version,
                allow_external_registration = :allow_external,
                updated_at = now()
            WHERE id = :event_id
        """), {
            "access_mode": new_mode,
            "roster": new_roster,
            "share_code": share_code,
            "password_hash": password_hash,
            "password_salt": password_salt,
            "password_version": password_version,
            "allow_external": new_allow_external,
            "event_id": event_id,
        })

        fresh = conn.execute(text(f"""
            SELECT id, {_ACCESS_COLS} FROM public.events WHERE id = :event_id
        """), {"event_id": event_id}).mappings().first()

        conn.execute(text("""
            INSERT INTO public.event_audit_log (event_id, actor_user_id, action, metadata)
            VALUES (:event_id, :actor_user_id, 'UPDATE_EVENT_ACCESS', CAST(:metadata AS jsonb))
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id,
            "metadata": json.dumps({
                "from_mode": from_mode,
                "to_mode": new_mode,
                "password_action": pwd_action,
                "roster": new_roster,
                "share_code_generated": generated,
            }),
        })

    payload = _access_payload(fresh)
    payload["message"] = "Acceso del evento actualizado."
    return payload


@router.post("/events/{event_id}/rotate-share-code")
def rotate_share_code(event_id: str, actor_user_id: str = Depends(get_actor_user_id)):
    """
    Rota el share code: invalida el link anterior y genera uno nuevo.
    Runbook ante exposición accidental del enlace.
    """
    if not EVENT_ACCESS_ENABLED:
        raise HTTPException(status_code=403, detail="La configuración de acceso no está habilitada.")

    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'events.manage')

    with engine.begin() as conn:
        current = conn.execute(text("""
            SELECT id, share_code FROM public.events WHERE id = :event_id FOR UPDATE
        """), {"event_id": event_id}).mappings().first()

        if not current:
            raise HTTPException(status_code=404, detail="Evento no encontrado.")

        new_code = gen_share_code()
        conn.execute(text("""
            UPDATE public.events SET share_code = :share_code, updated_at = now()
            WHERE id = :event_id
        """), {"share_code": new_code, "event_id": event_id})

        fresh = conn.execute(text(f"""
            SELECT id, {_ACCESS_COLS} FROM public.events WHERE id = :event_id
        """), {"event_id": event_id}).mappings().first()

        conn.execute(text("""
            INSERT INTO public.event_audit_log (event_id, actor_user_id, action, metadata)
            VALUES (:event_id, :actor_user_id, 'ROTATE_SHARE_CODE', CAST(:metadata AS jsonb))
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id,
            "metadata": json.dumps({"had_previous": current["share_code"] is not None}),
        })

    payload = _access_payload(fresh)
    payload["message"] = "Link de compartir rotado. El anterior ya no funciona."
    return payload


@router.post("/events/{event_id}/participants/{registration_id}/rotate-management-token")
def rotate_management_token(
    event_id: str,
    registration_id: str,
    actor_user_id: str = Depends(get_actor_user_id),
):
    """
    Rota el token de gestión de un participante externo (ante exposición del link).
    Devuelve el nuevo link de gestión una sola vez.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'events.manage')

    new_token = gen_management_token()
    with engine.begin() as conn:
        reg = conn.execute(text("""
            SELECT id, registration_type FROM public.event_registrations
            WHERE id = :rid AND event_id = :eid FOR UPDATE
        """), {"rid": registration_id, "eid": event_id}).mappings().first()

        if not reg or reg["registration_type"] != 'EXTERNAL':
            raise HTTPException(status_code=404, detail="Participante externo no encontrado.")

        conn.execute(text("""
            UPDATE public.event_registrations
            SET management_token_hash = :h,
                management_token_expires_at = GREATEST(now(),
                    (SELECT starts_at FROM public.events WHERE id = :eid)) + interval '7 days',
                updated_at = now()
            WHERE id = :rid
        """), {"h": hash_management_token(new_token), "rid": registration_id, "eid": event_id})

        conn.execute(text("""
            INSERT INTO public.event_audit_log (event_id, actor_user_id, action, target_registration_id, metadata)
            VALUES (:event_id, :actor_user_id, 'ROTATE_MGMT_TOKEN', :target_registration_id, '{}'::jsonb)
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id,
            "target_registration_id": registration_id,
        })

    return {
        "registration_id": registration_id,
        "management_path": f"/g/{new_token}",
        "message": "Link de gestión rotado. El anterior ya no funciona.",
    }


@router.post("/events/{event_id}/open")
def open_event(event_id: str, actor_user_id: str = Depends(get_actor_user_id)):
    """
    Abre un evento cerrado o finalizado. Solo admin/super_admin.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'events.manage')

        # Verificar estado actual
        event = conn.execute(text("""
            SELECT status FROM public.events WHERE id = :event_id
        """), {"event_id": event_id}).mappings().first()

        if not event:
            raise HTTPException(status_code=404, detail="Evento no encontrado.")

        if event["status"] == "OPEN":
            raise HTTPException(status_code=400, detail="El evento ya está abierto.")

    with engine.begin() as conn:
        conn.execute(text("""
            UPDATE public.events
            SET status = 'OPEN', finalized_at = NULL, updated_at = now()
            WHERE id = :event_id
        """), {"event_id": event_id})

        # Audit log
        conn.execute(text("""
            INSERT INTO public.event_audit_log (
                event_id, actor_user_id, action, metadata
            )
            VALUES (
                :event_id, :actor_user_id, 'REOPEN_EVENT', CAST(:metadata AS jsonb)
            )
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id,
            "metadata": f'{{"previous_status": "{event["status"]}"}}'
        })

    return {"event_id": event_id, "status": "OPEN", "message": "Evento reabierto exitosamente."}


@router.post("/events/{event_id}/close")
def close_event(event_id: str, actor_user_id: str = Depends(get_actor_user_id)):
    """
    Cierra un evento. Solo admin/super_admin.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'events.manage')

        # Verificar estado actual
        event = conn.execute(text("""
            SELECT status FROM public.events WHERE id = :event_id
        """), {"event_id": event_id}).mappings().first()

        if not event:
            raise HTTPException(status_code=404, detail="Evento no encontrado.")

        if event["status"] == "CLOSED":
            raise HTTPException(status_code=400, detail="El evento ya está cerrado.")

    with engine.begin() as conn:
        conn.execute(text("""
            UPDATE public.events
            SET status = 'CLOSED', updated_at = now()
            WHERE id = :event_id
        """), {"event_id": event_id})

        # Audit log
        conn.execute(text("""
            INSERT INTO public.event_audit_log (
                event_id, actor_user_id, action, metadata
            )
            VALUES (
                :event_id, :actor_user_id, 'CLOSE_EVENT', '{}'::jsonb
            )
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id
        })

    return {"event_id": event_id, "status": "CLOSED", "message": "Evento cerrado exitosamente."}


@router.post("/events/{event_id}/finalize")
def finalize_event(event_id: str, actor_user_id: str = Depends(get_actor_user_id)):
    """
    Finaliza un evento (lo archiva). Solo admin/super_admin.
    Un evento finalizado no aparece en la lista principal y no se puede gestionar.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'events.manage')

        # Verificar estado actual
        event = conn.execute(text("""
            SELECT status FROM public.events WHERE id = :event_id
        """), {"event_id": event_id}).mappings().first()

        if not event:
            raise HTTPException(status_code=404, detail="Evento no encontrado.")

        if event["status"] == "FINALIZED":
            raise HTTPException(status_code=400, detail="El evento ya está finalizado.")

    with engine.begin() as conn:
        conn.execute(text("""
            UPDATE public.events
            SET status = 'FINALIZED', finalized_at = now(), updated_at = now()
            WHERE id = :event_id
        """), {"event_id": event_id})

        # Audit log
        conn.execute(text("""
            INSERT INTO public.event_audit_log (
                event_id, actor_user_id, action, metadata
            )
            VALUES (
                :event_id, :actor_user_id, 'FINALIZE_EVENT', CAST(:metadata AS jsonb)
            )
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id,
            "metadata": f'{{"previous_status": "{event["status"]}"}}'
        })

        # Rediseño UX 0e: las bajas pedidas que nadie resolvió vencen (el jugador queda como que fue).
        drop_requests.expire_for_events(conn, [event_id], actor_user_id)

    return {"event_id": event_id, "status": "FINALIZED", "message": "Evento finalizado (archivado) exitosamente."}


@router.post("/events/{event_id}/courts")
def create_court(
    event_id: str,
    body: CreateCourtRequest,
    actor_user_id: str = Depends(get_actor_user_id)
):
    """
    Crea una nueva cancha en un evento. Solo admin/super_admin.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'courts.manage')

        # Verificar que el evento existe
        event = conn.execute(text("""
            SELECT id FROM public.events WHERE id = :event_id
        """), {"event_id": event_id}).first()

        if not event:
            raise HTTPException(status_code=404, detail="Evento no encontrado.")

    with engine.begin() as conn:
        # Mismo lock que altas y bajas: un "Me anoto" no queda en la espera con lugar libre.
        lock_event_occupancy(conn, event_id)
        court = conn.execute(text("""
            INSERT INTO public.event_courts (
                event_id, name, capacity, is_open, sort_order, created_at, updated_at
            )
            VALUES (
                :event_id, :name, :capacity, :is_open, :sort_order, now(), now()
            )
            RETURNING id, name, capacity, is_open, sort_order
        """), {
            "event_id": event_id,
            "name": body.name,
            "capacity": body.capacity,
            "is_open": body.is_open,
            "sort_order": body.sort_order
        }).mappings().first()

        # Audit log
        conn.execute(text("""
            INSERT INTO public.event_audit_log (
                event_id, actor_user_id, action, metadata
            )
            VALUES (
                :event_id, :actor_user_id, 'CREATE_COURT', CAST(:metadata AS jsonb)
            )
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id,
            "metadata": json.dumps({
                "court_id": str(court["id"]),
                "court_name": body.name,
                "capacity": body.capacity,
            })
        })

        # Si nace abierta, entra gente de la lista de espera (como al abrir una cancha o subir el cupo).
        promoted = []
        if court["is_open"]:
            promoted = fill_from_waitlist(conn, event_id, court["id"], actor_user_id, source="auto_from_create_court")

        return {
            "court_id": str(court["id"]),
            "name": court["name"],
            "capacity": court["capacity"],
            "is_open": court["is_open"],
            "sort_order": court["sort_order"],
            "promoted_registration_ids": [str(x) for x in promoted],
            "message": f"Cancha '{court['name']}' creada exitosamente."
        }


@router.patch("/events/{event_id}/courts/{court_id}")
def update_court(
    event_id: str,
    court_id: str,
    body: UpdateCourtRequest,
    actor_user_id: str = Depends(get_actor_user_id)
):
    """
    Actualiza una cancha. Solo admin/super_admin.
    Si se reduce capacity, valida que no haya más jugadores CONFIRMED que la nueva capacidad.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'courts.manage')

        # Verificar que la cancha existe y pertenece al evento
        court = conn.execute(text("""
            SELECT id, name, capacity FROM public.event_courts
            WHERE id = :court_id AND event_id = :event_id
        """), {"court_id": court_id, "event_id": event_id}).mappings().first()

        if not court:
            raise HTTPException(status_code=404, detail="Cancha no encontrada en este evento.")

        # Si se reduce capacity, validar que no haya overflow
        if body.capacity is not None and body.capacity < court["capacity"]:
            occupied = conn.execute(text("""
                SELECT COUNT(*) as count
                FROM public.event_registrations
                WHERE court_id = :court_id AND status = 'CONFIRMED'
            """), {"court_id": court_id}).mappings().first()

            if occupied["count"] > body.capacity:
                raise HTTPException(
                    status_code=400,
                    detail=f"No se puede reducir la capacidad a {body.capacity}. "
                           f"Hay {occupied['count']} jugadores confirmados."
                )

    # Construir update dinámico solo con campos no-null
    updates = []
    params = {"court_id": court_id, "event_id": event_id, "actor_user_id": actor_user_id}

    if body.name is not None:
        updates.append("name = :name")
        params["name"] = body.name

    if body.capacity is not None:
        updates.append("capacity = :capacity")
        params["capacity"] = body.capacity

    if body.sort_order is not None:
        updates.append("sort_order = :sort_order")
        params["sort_order"] = body.sort_order

    if body.is_open is not None:
        updates.append("is_open = :is_open")
        params["is_open"] = body.is_open

    if not updates:
        raise HTTPException(status_code=400, detail="No se especificaron campos para actualizar.")

    updates.append("updated_at = now()")
    update_sql = f"UPDATE public.event_courts SET {', '.join(updates)} WHERE id = :court_id AND event_id = :event_id"

    with engine.begin() as conn:
        # Mismo lock que altas y bajas: un "Me anoto" no queda en la espera con lugar libre.
        lock_event_occupancy(conn, event_id)
        conn.execute(text(update_sql), params)

        # Audit log
        changes = {k: v for k, v in params.items() if k not in ["court_id", "event_id", "actor_user_id"]}
        conn.execute(text("""
            INSERT INTO public.event_audit_log (
                event_id, actor_user_id, action, metadata
            )
            VALUES (
                :event_id, :actor_user_id, 'UPDATE_COURT', CAST(:metadata AS jsonb)
            )
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id,
            "metadata": json.dumps({**changes, "court_id": court_id})
        })

        # Más cupo o cancha reabierta: entra gente de la lista de espera.
        promoted = []
        if body.capacity is not None or body.is_open is True:
            promoted = fill_from_waitlist(conn, event_id, court_id, actor_user_id, source="auto_from_court_update")

    return {
        "court_id": court_id,
        "message": "Cancha actualizada exitosamente.",
        "changes": changes,
        "promoted_registration_ids": [str(x) for x in promoted],
    }


@router.delete("/events/{event_id}/courts/{court_id}")
def delete_court(
    event_id: str,
    court_id: str,
    actor_user_id: str = Depends(get_actor_user_id)
):
    """
    Elimina una cancha de un evento. Solo admin/super_admin.
    Solo se permite si no tiene inscripciones ni ratings asociados.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'courts.manage')

        court = conn.execute(text("""
            SELECT id, name
            FROM public.event_courts
            WHERE id = :court_id AND event_id = :event_id
        """), {"court_id": court_id, "event_id": event_id}).mappings().first()

        if not court:
            raise HTTPException(status_code=404, detail="Cancha no encontrada en este evento.")

        registrations_count = conn.execute(text("""
            SELECT COUNT(*) AS count
            FROM public.event_registrations
            WHERE court_id = :court_id
        """), {"court_id": court_id}).mappings().first()["count"]

        if registrations_count > 0:
            raise HTTPException(
                status_code=409,
                detail=(
                    "No se puede eliminar la cancha porque tiene inscripciones asociadas. "
                    "Mové o eliminá esas inscripciones primero."
                ),
            )

        ratings_table_exists = conn.execute(text("""
            SELECT 1
            FROM information_schema.tables
            WHERE table_schema = 'public'
              AND table_name = 'player_ratings'
        """)).first() is not None

        ratings_count = 0
        if ratings_table_exists:
            ratings_count = conn.execute(text("""
                SELECT COUNT(*) AS count
                FROM public.player_ratings
                WHERE court_id = :court_id
            """), {"court_id": court_id}).mappings().first()["count"]

        if ratings_count > 0:
            raise HTTPException(
                status_code=409,
                detail="No se puede eliminar la cancha porque tiene ratings asociados.",
            )

    with engine.begin() as conn:
        # Mismo lock que altas y bajas: un "Me anoto" no queda en la espera con lugar libre.
        lock_event_occupancy(conn, event_id)
        conn.execute(text("""
            DELETE FROM public.event_court_captains
            WHERE event_id = :event_id AND court_id = :court_id
        """), {"event_id": event_id, "court_id": court_id})

        conn.execute(text("""
            DELETE FROM public.event_courts
            WHERE id = :court_id AND event_id = :event_id
        """), {"court_id": court_id, "event_id": event_id})

        conn.execute(text("""
            INSERT INTO public.event_audit_log (
                event_id, actor_user_id, action, metadata
            )
            VALUES (
                :event_id, :actor_user_id, 'DELETE_COURT', CAST(:metadata AS jsonb)
            )
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id,
            "metadata": f'{{"court_id":"{court_id}"}}'
        })

    return {
        "event_id": event_id,
        "court_id": court_id,
        "message": f"Cancha '{court['name']}' eliminada exitosamente."
    }


@router.post("/events/{event_id}/courts/{court_id}/captains")
def assign_captain(
    event_id: str,
    court_id: str,
    body: AssignCaptainRequest,
    actor_user_id: str = Depends(get_actor_user_id)
):
    """
    Asigna un capitán a una cancha específica. Solo admin/super_admin.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'courts.captains.manage')

        # Validar que el usuario existe y está activo
        user = conn.execute(text("""
            SELECT id, full_name, is_active FROM public.users WHERE id = :user_id
        """), {"user_id": body.user_id}).mappings().first()

        if not user:
            raise HTTPException(status_code=404, detail="Usuario no encontrado.")

        if not user["is_active"]:
            raise HTTPException(status_code=400, detail="El usuario está inactivo.")

        # Validar que la cancha pertenece al evento
        court = conn.execute(text("""
            SELECT id FROM public.event_courts WHERE id = :court_id AND event_id = :event_id
        """), {"court_id": court_id, "event_id": event_id}).first()

        if not court:
            raise HTTPException(status_code=404, detail="Cancha no encontrada en este evento.")

    with engine.begin() as conn:
        try:
            conn.execute(text("""
                INSERT INTO public.event_court_captains (event_id, court_id, user_id, created_at)
                VALUES (:event_id, :court_id, :user_id, now())
            """), {
                "event_id": event_id,
                "court_id": court_id,
                "user_id": body.user_id
            })
        except IntegrityError:
            raise HTTPException(
                status_code=409,
                detail="El usuario ya es capitán de esta cancha."
            )

        # Audit log
        conn.execute(text("""
            INSERT INTO public.event_audit_log (
                event_id, actor_user_id, action, metadata
            )
            VALUES (
                :event_id, :actor_user_id, 'ASSIGN_CAPTAIN', CAST(:metadata AS jsonb)
            )
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id,
            "metadata": f'{{"court_id": "{court_id}", "captain_user_id": "{body.user_id}"}}'
        })

    return {
        "event_id": event_id,
        "court_id": court_id,
        "captain_user_id": body.user_id,
        "message": f"Capitán {user['full_name']} asignado exitosamente."
    }


@router.delete("/events/{event_id}/courts/{court_id}/captains/{user_id}")
def remove_captain(
    event_id: str,
    court_id: str,
    user_id: str,
    actor_user_id: str = Depends(get_actor_user_id)
):
    """
    Quita un capitán de una cancha. Solo admin/super_admin.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'courts.captains.manage')

        # Verificar que el capitán existe
        captain = conn.execute(text("""
            SELECT 1 FROM public.event_court_captains
            WHERE event_id = :event_id AND court_id = :court_id AND user_id = :user_id
        """), {
            "event_id": event_id,
            "court_id": court_id,
            "user_id": user_id
        }).first()

        if not captain:
            raise HTTPException(
                status_code=404,
                detail="El usuario no es capitán de esta cancha."
            )

    with engine.begin() as conn:
        conn.execute(text("""
            DELETE FROM public.event_court_captains
            WHERE event_id = :event_id AND court_id = :court_id AND user_id = :user_id
        """), {
            "event_id": event_id,
            "court_id": court_id,
            "user_id": user_id
        })

        # Audit log
        conn.execute(text("""
            INSERT INTO public.event_audit_log (
                event_id, actor_user_id, action, metadata
            )
            VALUES (
                :event_id, :actor_user_id, 'REMOVE_CAPTAIN', CAST(:metadata AS jsonb)
            )
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id,
            "metadata": f'{{"court_id": "{court_id}", "captain_user_id": "{user_id}"}}'
        })

    return {
        "event_id": event_id,
        "court_id": court_id,
        "captain_user_id": user_id,
        "message": "Capitán removido exitosamente."
    }


@router.post("/events/{event_id}/courts/{court_id}/open")
def open_court(
    event_id: str,
    court_id: str,
    actor_user_id: str = Depends(get_actor_user_id)
):
    """
    Abre una cancha cerrada. Solo admin/super_admin.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'courts.manage')

        # Verificar que la cancha existe
        court = conn.execute(text("""
            SELECT is_open FROM public.event_courts
            WHERE id = :court_id AND event_id = :event_id
        """), {"court_id": court_id, "event_id": event_id}).mappings().first()

        if not court:
            raise HTTPException(status_code=404, detail="Cancha no encontrada.")

        if court["is_open"]:
            raise HTTPException(status_code=400, detail="La cancha ya está abierta.")

    with engine.begin() as conn:
        # Mismo lock que altas y bajas: un "Me anoto" no queda en la espera con lugar libre.
        lock_event_occupancy(conn, event_id)
        conn.execute(text("""
            UPDATE public.event_courts
            SET is_open = true, updated_at = now()
            WHERE id = :court_id
        """), {"court_id": court_id})

        # Audit log
        conn.execute(text("""
            INSERT INTO public.event_audit_log (
                event_id, actor_user_id, action, metadata
            )
            VALUES (
                :event_id, :actor_user_id, 'OPEN_COURT', CAST(:metadata AS jsonb)
            )
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id,
            "metadata": f'{{"court_id": "{court_id}"}}'
        })

        # Si quedó lugar, entra gente de la lista de espera.
        promoted = fill_from_waitlist(conn, event_id, court_id, actor_user_id, source="auto_from_open_court")

    return {
        "event_id": event_id,
        "court_id": court_id,
        "is_open": True,
        "promoted_registration_ids": [str(x) for x in promoted],
        "message": "Cancha abierta exitosamente."
    }


@router.post("/events/{event_id}/courts/{court_id}/close")
def close_court(
    event_id: str,
    court_id: str,
    actor_user_id: str = Depends(get_actor_user_id)
):
    """
    Cierra una cancha manualmente. Solo admin/super_admin.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'courts.manage')

        # Verificar que la cancha existe
        court = conn.execute(text("""
            SELECT is_open FROM public.event_courts
            WHERE id = :court_id AND event_id = :event_id
        """), {"court_id": court_id, "event_id": event_id}).mappings().first()

        if not court:
            raise HTTPException(status_code=404, detail="Cancha no encontrada.")

        if not court["is_open"]:
            raise HTTPException(status_code=400, detail="La cancha ya está cerrada.")

    with engine.begin() as conn:
        # Mismo lock que altas y bajas: un "Me anoto" no queda en la espera con lugar libre.
        lock_event_occupancy(conn, event_id)
        conn.execute(text("""
            UPDATE public.event_courts
            SET is_open = false, updated_at = now()
            WHERE id = :court_id
        """), {"court_id": court_id})

        # Audit log
        conn.execute(text("""
            INSERT INTO public.event_audit_log (
                event_id, actor_user_id, action, metadata
            )
            VALUES (
                :event_id, :actor_user_id, 'CLOSE_COURT', CAST(:metadata AS jsonb)
            )
        """), {
            "event_id": event_id,
            "actor_user_id": actor_user_id,
            "metadata": f'{{"court_id": "{court_id}"}}'
        })

    return {
        "event_id": event_id,
        "court_id": court_id,
        "is_open": False,
        "message": "Cancha cerrada exitosamente."
    }


@router.get("/events/{event_id}/detail")
def get_event_detail(
    event_id: str,
    actor_user_id: str = Depends(get_actor_user_id)
):
    """
    Devuelve el detalle completo de un evento: evento + canchas + jugadores + waitlist.
    Solo admin/super_admin. Mismo formato que /events/active pero para cualquier evento.
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'events.view')

        event = conn.execute(text(f"""
            SELECT id, title, description, starts_at, location_name, status, close_at, visibility, {_ACCESS_COLS}
            FROM public.events
            WHERE id = :event_id
        """), {"event_id": event_id}).mappings().first()

        if not event:
            raise HTTPException(status_code=404, detail="Evento no encontrado.")

        courts = conn.execute(text("""
            SELECT id, name, capacity, is_open, sort_order
            FROM public.event_courts
            WHERE event_id = :event_id
            ORDER BY sort_order ASC, created_at ASC, id ASC
        """), {"event_id": event_id}).mappings().all()

        confirmed = conn.execute(text("""
            SELECT
              r.id AS registration_id,
              r.court_id,
              r.registration_type,
              r.status,
              r.created_at,
              r.created_by_user_id,
              r.user_id,
              r.guest_name,
              r.contact_encrypted,
              r.position,
              u.full_name AS user_full_name,
              cb.full_name AS created_by_full_name
            FROM public.event_registrations r
            LEFT JOIN public.users u ON u.id = r.user_id
            LEFT JOIN public.users cb ON cb.id = r.created_by_user_id
            WHERE r.event_id = :event_id
              AND r.status = 'CONFIRMED'
              AND r.court_id IS NOT NULL
            ORDER BY r.created_at ASC
        """), {"event_id": event_id}).mappings().all()

        waitlist = conn.execute(text("""
            SELECT
              r.id AS registration_id,
              r.registration_type,
              r.status,
              r.created_at,
              r.created_by_user_id,
              r.user_id,
              r.guest_name,
              r.contact_encrypted,
              r.position,
              u.full_name AS user_full_name,
              cb.full_name AS created_by_full_name
            FROM public.event_registrations r
            LEFT JOIN public.users u ON u.id = r.user_id
            LEFT JOIN public.users cb ON cb.id = r.created_by_user_id
            WHERE r.event_id = :event_id
              AND r.status = 'WAITLIST'
              AND r.court_id IS NULL
            ORDER BY r.created_at ASC
        """), {"event_id": event_id}).mappings().all()

        confirmed_by_court = {}
        for r in confirmed:
            confirmed_by_court.setdefault(r["court_id"], []).append({
                "registration_id": str(r["registration_id"]),
                "type": r["registration_type"],
                "name": r["user_full_name"] if r["registration_type"] == "USER" else r["guest_name"],
                "created_at": str(r["created_at"]),
                "created_by_user_id": str(r["created_by_user_id"]) if r["created_by_user_id"] else None,
                "created_by_name": r["created_by_full_name"],
                "contact": decrypt_contact(r["contact_encrypted"]) if r["registration_type"] == "EXTERNAL" else None,
                "position": r["position"] if r["registration_type"] == "EXTERNAL" else None,
            })

        courts_payload = []
        for c in courts:
            players = confirmed_by_court.get(c["id"], [])
            occupied = len(players)
            capacity = c["capacity"]
            available = max(capacity - occupied, 0)

            courts_payload.append({
                "court_id": str(c["id"]),
                "name": c["name"],
                "capacity": capacity,
                "sort_order": c["sort_order"],
                "occupied": occupied,
                "available": available,
                "is_open": c["is_open"],
                "players": players,
            })

        waitlist_payload = [{
            "registration_id": str(r["registration_id"]),
            "type": r["registration_type"],
            "name": r["user_full_name"] if r["registration_type"] == "USER" else r["guest_name"],
            "created_at": str(r["created_at"]),
            "created_by_user_id": str(r["created_by_user_id"]) if r["created_by_user_id"] else None,
            "created_by_name": r["created_by_full_name"],
            "contact": decrypt_contact(r["contact_encrypted"]) if r["registration_type"] == "EXTERNAL" else None,
            "position": r["position"] if r["registration_type"] == "EXTERNAL" else None,
        } for r in waitlist]

        return {
            "event": {
                "id": str(event["id"]),
                "title": event["title"],
                "description": event["description"],
                "starts_at": str(event["starts_at"]),
                "location_name": event["location_name"],
                "status": event["status"],
                "visibility": event["visibility"],
                "close_at": str(event["close_at"]) if event["close_at"] else None,
            },
            "access": _access_payload(event),
            "courts": courts_payload,
            "waitlist": waitlist_payload,
        }


@router.get("/events")
def list_events(
    actor_user_id: str = Depends(get_actor_user_id),
    status: str | None = None,
    include_finalized: bool = False,
    limit: int = 50
):
    """
    Lista todos los eventos. Solo admin/super_admin.
    Opcionalmente filtra por status.
    Por defecto excluye eventos FINALIZED (salvo que se pida explícitamente).
    """
    with engine.connect() as conn:
        require_permission(conn, actor_user_id, 'events.view')

        where_conditions = []
        params = {"limit": limit}

        if status:
            where_conditions.append("status = :status")
            params["status"] = status
        elif not include_finalized:
            where_conditions.append("status != 'FINALIZED'")

        where_clause = "WHERE " + " AND ".join(where_conditions) if where_conditions else ""

        query = f"""
            SELECT id, title, description, starts_at, location_name, status, visibility, close_at, created_at
            FROM public.events
            {where_clause}
            ORDER BY starts_at DESC
            LIMIT :limit
        """

        events = conn.execute(text(query), params).mappings().all()

        return {
            "events": [
                {
                    "id": str(e["id"]),
                    "title": e["title"],
                    "description": e["description"],
                    "starts_at": str(e["starts_at"]),
                    "location_name": e["location_name"],
                    "status": e["status"],
                    "visibility": e["visibility"],
                    "close_at": str(e["close_at"]) if e["close_at"] else None,
                    "created_at": str(e["created_at"])
                }
                for e in events
            ],
            "count": len(events)
        }
