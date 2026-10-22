"""
Tests de la iteración 0e del rediseño UX: la baja cerca del partido la acepta un organizador
(docs/ux/iteracion-0e-plan.md, app/utils/drop_requests.py).

- Sin DB: la regla pura (drop_requests.check) y el 422 del motivo largo.
- Con DB: contra una base Postgres LOCAL con las migraciones 001-020 y la 024. Crea sus
  propios usuarios, eventos, canchas e inscripciones (todo lleva un tag) y los borra al
  terminar. Exige UX_0E_DB_TEST=1 y DATABASE_URL en localhost; si no, se saltea.

Correr:
  ./.venv/bin/python tests/test_drop_requests_0e.py
  UX_0E_DB_TEST=1 DATABASE_URL=postgresql+psycopg://postgres@127.0.0.1:55432/futbol_test \\
    ./.venv/bin/python tests/test_drop_requests_0e.py
"""
import os
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://u:p@localhost:5432/db")
os.environ.setdefault("AUTH_SECRET", "test-secret-drop-requests-0e")
for k in ("AUTO_FINALIZE_ENABLED", "AUTO_CLOSE_ON_FULL", "ACCOUNT_APPROVAL_ENABLED", "DROP_APPROVAL_ENABLED",
          "DROP_APPROVAL_HOURS", "EVENT_ACCESS_ENABLED", "EVENT_PASSWORDS_ENABLED",
          "EXTERNAL_REGISTRATION_ENABLED", "ONE_TAP_REGISTER_ENABLED"):
    os.environ.pop(k, None)

from sqlalchemy import text  # noqa: E402
from starlette.testclient import TestClient  # noqa: E402

import app.main as main  # noqa: E402
from app import settings  # noqa: E402
from app.routers import events_public  # noqa: E402
from app.settings import engine  # noqa: E402
from app.utils import drop_requests, ratelimit  # noqa: E402
from app.utils.auth_token import issue_token  # noqa: E402
from app.utils.auto_finalize import finalize_due_events  # noqa: E402
from app.utils.security import gen_management_token, hash_management_token  # noqa: E402

_url = os.environ.get("DATABASE_URL", "").replace("+psycopg", "")
DB_ENABLED = (
    os.environ.get("UX_0E_DB_TEST") == "1"
    and urlparse(_url).hostname in ("127.0.0.1", "localhost")
)

NOW = datetime(2026, 10, 22, 12, 0, tzinfo=timezone.utc)


# ---------- Sin DB ----------

def _check(**over):
    args = dict(source="self", reg_status="CONFIRMED", starts_at=NOW + timedelta(hours=5),
                created_at=NOW - timedelta(hours=3), pseudo=False, exemption=None,
                rule_on=True, now=NOW)
    args.update(over)
    return drop_requests.check(**args)


def test_rule_inside_window_needs_approval():
    assert _check() == (True, {})
    assert _check(source="guest_owner") == (True, {})
    # Ya empezó (hasta que se finalice): sigue haciendo falta pedirla.
    assert _check(starts_at=NOW - timedelta(hours=1)) == (True, {})


def test_rule_free_cases():
    assert _check(rule_on=False) == (False, {})
    assert _check(source="admin") == (False, {})
    assert _check(source="captain") == (False, {})
    assert _check(reg_status="WAITLIST") == (False, {})
    # Fuera de la ventana (48 h por defecto): libre, sin marcas.
    assert _check(starts_at=NOW + timedelta(hours=49)) == (False, {})
    assert _check(starts_at=NOW + timedelta(hours=47, minutes=59)) == (True, {})
    # Dentro de la ventana, las salidas libres quedan marcadas para la métrica.
    assert _check(created_at=NOW - timedelta(minutes=9)) == (False, {"undo_window": True})
    assert _check(created_at=NOW - timedelta(minutes=11)) == (True, {})
    assert _check(pseudo=True) == (False, {"pseudo_court": True})
    assert _check(exemption="admin") == (False, {"drop_approval_exempt": "admin"})


def test_rule_hours_come_from_settings():
    before = settings.DROP_APPROVAL_HOURS
    settings.DROP_APPROVAL_HOURS = 24
    try:
        assert _check(starts_at=NOW + timedelta(hours=30)) == (False, {})
        assert _check(starts_at=NOW + timedelta(hours=20)) == (True, {})
        assert "24 h" in drop_requests.message()
    finally:
        settings.DROP_APPROVAL_HOURS = before


def test_long_reason_is_422():
    headers = {"X-Actor-User-Id": issue_token(str(uuid.uuid4()))}
    with TestClient(main.app) as client:
        r = client.post(f"/registrations/{uuid.uuid4()}/drop-request", json={"reason": "x" * 201},
                        headers=headers)
        assert r.status_code == 422, r.text


def test_config_exposes_flags():
    with TestClient(main.app) as client:
        cfg = client.get("/config").json()
    assert cfg["dropApprovalEnabled"] is False and cfg["dropApprovalHours"] == 48


# ---------- Fixture con DB ----------

class World:
    def __init__(self):
        self.tag = uuid.uuid4().hex[:8]
        self.users: dict[str, str] = {}
        self.client = TestClient(main.app)

    def user(self, key: str, role: str | None = None) -> str:
        with engine.begin() as conn:
            uid = conn.execute(text("""
                insert into public.users (full_name, phone_e164, phone_login)
                values (:name, :phone, :phone) returning id::text
            """), {"name": f"{key.capitalize()} Test", "phone": f"+5491{self.tag}{len(self.users):03d}"}).scalar()
            if role:
                conn.execute(text("""
                    insert into public.user_roles (user_id, role_id)
                    select :uid, id from public.roles where code = :role
                """), {"uid": uid, "role": role})
        self.users[key] = uid
        return uid

    def event(self, starts_in: str = "5 hours", courts=(("Cancha 1", 10), ("Suplentes", 5))):
        """Evento OPEN que empieza en `starts_in`. Devuelve (event_id, {nombre: court_id})."""
        with engine.begin() as conn:
            eid = conn.execute(text("""
                insert into public.events (title, starts_at, location_name, status, created_by_user_id)
                values (:title, now() + CAST(:starts_in AS interval), 'Club Norte', 'OPEN', :org)
                returning id::text
            """), {"title": f"Jueves 19 hs {self.tag}", "starts_in": starts_in, "org": self.users["org"]}).scalar()
            ids = {}
            for i, (name, cap) in enumerate(courts):
                ids[name] = conn.execute(text("""
                    insert into public.event_courts (event_id, name, capacity, sort_order, is_open)
                    values (:e, :name, :cap, :so, true) returning id::text
                """), {"e": eid, "name": name, "cap": cap, "so": i + 1}).scalar()
        return eid, ids

    def reg(self, eid: str, court_id: str | None, key: str | None = None, *, kind: str = "USER",
            owner: str | None = None, status: str = "CONFIRMED", ago: str = "1 hour",
            guest_name: str | None = None, token: str | None = None) -> str:
        with engine.begin() as conn:
            return conn.execute(text("""
                insert into public.event_registrations (
                    event_id, registration_type, status, court_id, created_by_user_id, user_id,
                    guest_name, created_at, management_token_hash, management_token_expires_at
                )
                values (:e, :kind, :status, :court, :by, :uid, :guest, now() - CAST(:ago AS interval),
                        CAST(:tok AS text), case when CAST(:tok AS text) is null then null else now() + interval '7 days' end)
                returning id::text
            """), {
                "e": eid, "kind": kind, "status": status, "court": court_id,
                "by": self.users[owner or key] if (owner or key) else None,
                "uid": self.users[key] if kind == "USER" else None,
                "guest": guest_name, "ago": ago,
                "tok": hash_management_token(token) if token else None,
            }).scalar()

    def h(self, key: str) -> dict:
        return {"X-Actor-User-Id": issue_token(self.users[key])}

    def cancel(self, key: str, rid: str, body: dict | None = None):
        return self.client.post(f"/registrations/{rid}/cancel", json=body, headers=self.h(key))

    def ask(self, key: str, rid: str, reason: str | None = None):
        return self.client.post(f"/registrations/{rid}/drop-request", json={"reason": reason}, headers=self.h(key))

    def active(self, key: str, eid: str) -> dict:
        r = self.client.get(f"/events/active?event_id={eid}", headers=self.h(key))
        assert r.status_code == 200, r.text
        return r.json()

    def q(self, sql: str, **params):
        with engine.connect() as conn:
            return conn.execute(text(sql), params).mappings().all()

    def reg_status(self, rid: str) -> str:
        return self.q("select status from public.event_registrations where id = :r", r=rid)[0]["status"]

    def requests(self, rid: str):
        return self.q("""
            select id::text as id, status, reason, resolution_note, resolved_by_user_id::text as resolved_by
            from public.event_drop_requests where registration_id = :r order by created_at
        """, r=rid)

    def audit(self, eid: str, action: str):
        return self.q("""
            select actor_user_id::text as actor, metadata, target_registration_id::text as target
            from public.event_audit_log where event_id = :e and action = :a order by created_at, id
        """, e=eid, a=action)

    def tagged_events(self) -> list[str]:
        return [r["id"] for r in self.q("select id::text as id from public.events where title like :t",
                                        t=f"%{self.tag}%")]

    def cleanup(self):
        with engine.begin() as conn:
            for eid in self.tagged_events():
                for table in ("event_drop_requests", "event_audit_log", "event_court_captains",
                              "event_captains", "event_registrations", "event_courts"):
                    conn.execute(text(f"delete from public.{table} where event_id = :e"), {"e": eid})
                conn.execute(text("delete from public.events where id = :e"), {"e": eid})
            uids = list(self.users.values())
            conn.execute(text("delete from public.user_roles where user_id = ANY(CAST(:u AS uuid[]))"), {"u": uids})
            conn.execute(text("delete from public.users where id = ANY(CAST(:u AS uuid[]))"), {"u": uids})


def _world() -> World:
    w = World()
    w.user("org", role="admin")
    for key in ("ana", "beto", "capi", "dani", "eli"):
        w.user(key)
    return w


def _player(payload: dict, rid: str) -> dict:
    return next(p for c in payload["courts"] for p in c["players"] if p["registration_id"] == rid)


# ---------- Con DB ----------

def db_test_flag_off_is_like_today(w: World):
    settings.DROP_APPROVAL_ENABLED = False
    try:
        eid, c = w.event()
        rid = w.reg(eid, c["Cancha 1"], "ana")
        r = w.cancel("ana", rid)
        assert r.status_code == 200, r.text
        assert w.reg_status(rid) == "CANCELLED"
        assert w.active("ana", eid)["viewer"]["registration"] is None
    finally:
        settings.DROP_APPROVAL_ENABLED = True


def db_test_outside_window_is_free(w: World):
    eid, c = w.event(starts_in="3 days")
    rid = w.reg(eid, c["Cancha 1"], "ana")
    me = w.active("ana", eid)["viewer"]["registration"]
    assert me["drop_needs_approval"] is False and me["drop_request"] is None
    assert w.cancel("ana", rid).status_code == 200
    assert w.reg_status(rid) == "CANCELLED"
    assert w.ask("beto", w.reg(eid, c["Cancha 1"], "beto")).status_code == 400


def db_test_inside_window_needs_approval(w: World):
    eid, c = w.event()
    rid = w.reg(eid, c["Cancha 1"], "ana")
    guest = w.reg(eid, c["Cancha 1"], kind="GUEST", owner="ana", guest_name=f"Primo {w.tag}")
    payload = w.active("ana", eid)
    assert payload["viewer"]["registration"]["drop_needs_approval"] is True
    assert _player(payload, guest)["my_drop"]["needs_approval"] is True
    for target in (rid, guest):
        r = w.cancel("ana", target)
        assert r.status_code == 409, r.text
        assert r.json()["code"] == "DROP_NEEDS_APPROVAL"
        assert "48 h" in r.json()["detail"]
        assert w.reg_status(target) == "CONFIRMED"
    assert w.audit(eid, "CANCEL_REGISTRATION") == []


def db_test_waitlist_and_pseudo_court_are_free(w: World):
    eid, c = w.event()
    wait = w.reg(eid, None, "ana", status="WAITLIST")
    assert w.cancel("ana", wait).status_code == 200
    sup = w.reg(eid, c["Suplentes"], "beto")
    assert w.cancel("beto", sup).status_code == 200
    meta = [a["metadata"] for a in w.audit(eid, "CANCEL_REGISTRATION") if a["target"] == sup][0]
    assert meta["pseudo_court"] is True
    # Si todas las canchas son "pseudo", cuentan como reales (como en eligible_courts).
    eid2, c2 = w.event(courts=(("Suplentes", 10),))
    assert w.cancel("ana", w.reg(eid2, c2["Suplentes"], "ana")).status_code == 409
    # "La Esperanza" es una cancha de verdad: el nombre se compara por palabra entera.
    eid3, c3 = w.event(courts=(("La Esperanza", 10),))
    assert w.cancel("beto", w.reg(eid3, c3["La Esperanza"], "beto")).status_code == 409


def db_test_accepted_notice_is_only_for_current_signup(w: World):
    eid, c = w.event()
    rid = w.reg(eid, c["Cancha 1"], "ana")
    req = w.ask("ana", rid).json()["drop_request"]["id"]
    assert w.client.post(f"/admin/drop-requests/{req}/approve", headers=w.h("org")).status_code == 200
    assert len(w.active("ana", eid)["viewer"]["drop_resolutions"]) == 1
    # Se vuelve a anotar (misma fila): el aviso viejo desaparece.
    assert w.client.post(f"/events/{eid}/register", json={"court_id": c["Cancha 1"]},
                         headers=w.h("ana")).status_code == 200
    assert w.active("ana", eid)["viewer"]["drop_resolutions"] == []
    # Y si se baja libre (gracia) no vuelve el aviso de la vez anterior.
    assert w.cancel("ana", rid).status_code == 200
    assert w.active("ana", eid)["viewer"]["drop_resolutions"] == []


def db_test_grace_after_signing_up(w: World):
    eid, c = w.event()
    fresh = w.reg(eid, c["Cancha 1"], "ana", ago="2 minutes")
    assert w.active("ana", eid)["viewer"]["registration"]["drop_needs_approval"] is False
    # Sin intent (Home vieja, Calendario): libre igual, y queda marcada.
    assert w.cancel("ana", fresh).status_code == 200
    meta = w.audit(eid, "CANCEL_REGISTRATION")[-1]["metadata"]
    assert meta["undo_window"] is True and meta["source"] == "self"
    # intent=undo no alcanza en una inscripción vieja: lo decide el server por la hora.
    old = w.reg(eid, c["Cancha 1"], "beto", ago="30 minutes")
    r = w.cancel("beto", old, {"intent": "undo"})
    assert r.status_code == 409, r.text


def db_test_exemptions(w: World):
    eid, c = w.event()
    with engine.begin() as conn:
        conn.execute(text("""
            insert into public.event_court_captains (event_id, court_id, user_id) values (:e, :c, :u)
        """), {"e": eid, "c": c["Cancha 1"], "u": w.users["capi"]})
    org = w.reg(eid, c["Cancha 1"], "org")
    org_guest = w.reg(eid, c["Cancha 1"], kind="GUEST", owner="org", guest_name=f"Amigo {w.tag}")
    capi = w.reg(eid, c["Cancha 1"], "capi")
    assert w.active("org", eid)["viewer"]["registration"]["drop_needs_approval"] is False
    for key, rid, exempt in (("org", org, "admin"), ("org", org_guest, "admin"), ("capi", capi, "captain")):
        r = w.cancel(key, rid)
        assert r.status_code == 200, (key, r.text)
        meta = [a["metadata"] for a in w.audit(eid, "CANCEL_REGISTRATION") if a["target"] == rid][0]
        assert meta["drop_approval_exempt"] == exempt, meta
    # El admin baja a otro al instante (source admin, sin marca).
    other = w.reg(eid, c["Cancha 1"], "dani")
    assert w.cancel("org", other).status_code == 200
    assert w.ask("org", w.reg(eid, c["Cancha 1"], "org")).status_code == 400


def db_test_request_and_withdraw(w: World):
    eid, c = w.event()
    rid = w.reg(eid, c["Cancha 1"], "ana")
    r = w.ask("ana", rid, "  Me lesioné el tobillo  ")
    assert r.status_code == 200, r.text
    assert r.json()["created"] is True and r.json()["drop_request"]["reason"] == "Me lesioné el tobillo"
    again = w.ask("ana", rid, "otra cosa")
    assert again.json()["created"] is False and again.json()["drop_request"]["id"] == r.json()["drop_request"]["id"]
    assert len(w.audit(eid, "DROP_REQUESTED")) == 1
    me = w.active("ana", eid)["viewer"]["registration"]
    assert me["drop_request"]["status"] == "PENDING" and me["status"] == "CONFIRMED"

    # Otro jugador no ve ni el chip ni el motivo; el admin ve el chip.
    assert _player(w.active("beto", eid), rid)["drop_pending"] is False
    assert _player(w.active("beto", eid), rid)["my_drop"] is None
    assert _player(w.active("org", eid), rid)["drop_pending"] is True
    assert w.ask("beto", rid).status_code == 403

    out = w.client.delete(f"/registrations/{rid}/drop-request", headers=w.h("ana"))
    assert out.status_code == 200, out.text
    assert w.requests(rid)[-1]["status"] == "WITHDRAWN"
    assert w.client.delete(f"/registrations/{rid}/drop-request", headers=w.h("ana")).status_code == 409
    assert w.active("ana", eid)["viewer"]["registration"]["drop_request"] is None


def db_test_approve_cancels_and_promotes(w: World):
    eid, c = w.event(courts=(("Cancha 1", 2),))
    ana = w.reg(eid, c["Cancha 1"], "ana")
    w.reg(eid, c["Cancha 1"], "beto")
    wait = w.reg(eid, None, "dani", status="WAITLIST")
    req_id = w.ask("ana", ana).json()["drop_request"]["id"]

    listed = w.client.get("/admin/drop-requests", headers=w.h("org")).json()["requests"]
    mine = [x for x in listed if x["id"] == req_id][0]
    assert mine["name"] == "Ana Test" and mine["court_name"] == "Cancha 1"
    assert mine["takes_spot"] == "Dani Test" and mine["started"] is False
    assert mine["phone"].startswith("+5491")

    r = w.client.post(f"/admin/drop-requests/{req_id}/approve", headers=w.h("org"))
    assert r.status_code == 200, r.text
    assert r.json()["promoted"]["name"] == "Dani Test"
    assert w.reg_status(ana) == "CANCELLED" and w.reg_status(wait) == "CONFIRMED"
    meta = [a for a in w.audit(eid, "CANCEL_REGISTRATION") if a["target"] == ana][0]
    assert meta["actor"] == w.users["org"] and meta["metadata"]["source"] == "drop_request"
    assert meta["metadata"]["requested_by"] == w.users["ana"]
    assert w.requests(ana)[-1]["status"] == "APPROVED"
    assert len(w.audit(eid, "DROP_REQUEST_APPROVED")) == 1

    # La jugadora ve que se la aceptaron.
    res = w.active("ana", eid)["viewer"]["drop_resolutions"]
    assert len(res) == 1 and res[0]["registration_id"] == ana and res[0]["guest_name"] is None
    # Otra vez: ya está resuelta.
    assert w.client.post(f"/admin/drop-requests/{req_id}/approve", headers=w.h("org")).status_code == 409
    assert w.client.post(f"/admin/drop-requests/{req_id}/deny", headers=w.h("org")).status_code == 409


def db_test_deny_then_ask_again(w: World):
    eid, c = w.event()
    rid = w.reg(eid, c["Cancha 1"], "ana")
    req_id = w.ask("ana", rid).json()["drop_request"]["id"]
    r = w.client.post(f"/admin/drop-requests/{req_id}/deny", json={"note": "Conseguí reemplazo y te quedás"},
                      headers=w.h("org"))
    assert r.status_code == 200, r.text
    me = w.active("ana", eid)["viewer"]["registration"]
    assert me["drop_request"]["status"] == "DENIED"
    assert me["drop_request"]["resolution_note"] == "Conseguí reemplazo y te quedás"
    assert w.reg_status(rid) == "CONFIRMED"
    again = w.ask("ana", rid)
    assert again.status_code == 200 and again.json()["created"] is True
    assert [x["status"] for x in w.requests(rid)] == ["DENIED", "PENDING"]


def db_test_old_denial_does_not_come_back(w: World):
    eid, c = w.event()
    rid = w.reg(eid, c["Cancha 1"], "ana")
    req_id = w.ask("ana", rid).json()["drop_request"]["id"]
    w.client.post(f"/admin/drop-requests/{req_id}/deny", headers=w.h("org"))
    # El admin la baja directo y ella se vuelve a anotar (misma fila).
    assert w.cancel("org", rid).status_code == 200
    r = w.client.post(f"/events/{eid}/register", json={"court_id": c["Cancha 1"]}, headers=w.h("ana"))
    assert r.status_code == 200, r.text
    me = w.active("ana", eid)["viewer"]["registration"]
    assert me["registration_id"] == rid and me["drop_request"] is None


def db_test_direct_drop_closes_pending(w: World):
    eid, c = w.event()
    rid = w.reg(eid, c["Cancha 1"], "ana")
    w.ask("ana", rid)
    assert w.cancel("org", rid).status_code == 200
    last = w.requests(rid)[-1]
    assert last["status"] == "APPROVED" and last["resolution_note"] == "baja directa"
    assert last["resolved_by"] == w.users["org"]


def db_test_approve_stale_registration_expires(w: World):
    eid, c = w.event()
    rid = w.reg(eid, c["Cancha 1"], "ana")
    req_id = w.ask("ana", rid).json()["drop_request"]["id"]
    with engine.begin() as conn:  # alguien la canceló por fuera (no debería pasar, pero si pasa)
        conn.execute(text("update public.event_registrations set status = 'CANCELLED' where id = :r"), {"r": rid})
    r = w.client.post(f"/admin/drop-requests/{req_id}/approve", headers=w.h("org"))
    assert r.status_code == 409, r.text
    assert w.requests(rid)[-1]["status"] == "EXPIRED"  # se commiteó pese al 409
    assert [a for a in w.audit(eid, "CANCEL_REGISTRATION") if a["target"] == rid] == []
    assert req_id not in [x["id"] for x in w.client.get("/admin/drop-requests", headers=w.h("org")).json()["requests"]]


def db_test_finalize_expires(w: World):
    eid, c = w.event()
    rid = w.reg(eid, c["Cancha 1"], "ana")
    w.ask("ana", rid)
    r = w.client.post(f"/admin/events/{eid}/finalize", headers=w.h("org"))
    assert r.status_code == 200, r.text
    assert w.requests(rid)[-1]["status"] == "EXPIRED" and w.reg_status(rid) == "CONFIRMED"

    # Auto-finalizar (0c): el partido empezó hace 5 h.
    eid2, c2 = w.event(starts_in="-5 hours")
    with engine.begin() as conn:
        conn.execute(text("update public.events set created_at = now() - interval '1 day' where id = :e"),
                     {"e": eid2})
    rid2 = w.reg(eid2, c2["Cancha 1"], "beto", ago="2 days")
    assert w.ask("beto", rid2).status_code == 200
    with engine.begin() as conn:
        finalized = finalize_due_events(conn, 240)
    assert eid2 in finalized
    assert w.requests(rid2)[-1]["status"] == "EXPIRED"
    assert len(w.audit(eid2, "DROP_REQUEST_EXPIRED")) == 1


def db_test_external_with_link(w: World):
    events_public.EVENT_ACCESS_ENABLED = True
    events_public.EXTERNAL_REGISTRATION_ENABLED = True
    try:
        eid, c = w.event()
        tok = gen_management_token()
        rid = w.reg(eid, c["Cancha 1"], kind="EXTERNAL", guest_name=f"Externo {w.tag}", token=tok)
        got = w.client.get(f"/public/participations/{tok}").json()
        assert got["drop_needs_approval"] is True and got["drop_request"] is None
        r = w.client.post(f"/public/participations/{tok}/cancel")
        assert r.status_code == 409 and r.json()["code"] == "DROP_NEEDS_APPROVAL", r.text
        asked = w.client.post(f"/public/participations/{tok}/drop-request", json={"reason": "Viaje"})
        assert asked.status_code == 200, asked.text
        assert w.client.get(f"/public/participations/{tok}").json()["drop_request"]["status"] == "PENDING"
        listed = w.client.get("/admin/drop-requests", headers=w.h("org")).json()["requests"]
        ext = [x for x in listed if x["registration_id"] == rid][0]
        assert ext["registration_type"] == "EXTERNAL" and ext["phone"] is None
        assert w.client.delete(f"/public/participations/{tok}/drop-request").status_code == 200
        assert w.client.get(f"/public/participations/{tok}").json()["drop_resolution"] is None

        # Aceptada en Gestión: el externo ve que se la aceptaron.
        tok3 = gen_management_token()
        rid3 = w.reg(eid, c["Cancha 1"], kind="EXTERNAL", guest_name=f"Tercero {w.tag}", token=tok3)
        req3 = w.client.post(f"/public/participations/{tok3}/drop-request").json()["drop_request"]["id"]
        assert w.client.post(f"/admin/drop-requests/{req3}/approve", headers=w.h("org")).status_code == 200
        got3 = w.client.get(f"/public/participations/{tok3}").json()
        assert got3["status"] == "CANCELLED" and got3["drop_resolution"]["status"] == "APPROVED"
        assert w.reg_status(rid3) == "CANCELLED"

        # Con la regla apagada, la baja libre cierra una pedida abierta.
        w.client.post(f"/public/participations/{tok}/drop-request")
        settings.DROP_APPROVAL_ENABLED = False
        try:
            assert w.client.post(f"/public/participations/{tok}/cancel").status_code == 200
        finally:
            settings.DROP_APPROVAL_ENABLED = True
        assert w.requests(rid)[-1]["status"] == "WITHDRAWN"

        # Con el partido finalizado no se puede bajar (antes dejaba).
        tok2 = gen_management_token()
        w.reg(eid, c["Cancha 1"], kind="EXTERNAL", guest_name=f"Otro {w.tag}", token=tok2)
        with engine.begin() as conn:
            conn.execute(text("update public.events set status = 'FINALIZED' where id = :e"), {"e": eid})
        assert w.client.post(f"/public/participations/{tok2}/cancel").status_code == 400
    finally:
        events_public.EVENT_ACCESS_ENABLED = False
        events_public.EXTERNAL_REGISTRATION_ENABLED = False


def db_test_admin_permissions(w: World):
    eid, c = w.event()
    rid = w.reg(eid, c["Cancha 1"], "eli")
    req_id = w.ask("eli", rid).json()["drop_request"]["id"]
    assert w.client.get("/admin/drop-requests", headers=w.h("beto")).status_code == 403
    assert w.client.post(f"/admin/drop-requests/{req_id}/approve", headers=w.h("beto")).status_code == 403
    assert w.client.post(f"/admin/drop-requests/{req_id}/deny", headers=w.h("beto")).status_code == 403
    assert w.reg_status(rid) == "CONFIRMED"


def db_test_calendar_exposes_state(w: World):
    eid, c = w.event()
    rid = w.reg(eid, c["Cancha 1"], "ana")
    w.ask("ana", rid)
    items = w.client.get("/me/calendar", headers=w.h("ana")).json()["items"]
    item = [i for i in items if i["source_id"] == eid][0]
    assert item["participation"]["drop_needs_approval"] is True
    assert item["participation"]["drop_request"]["status"] == "PENDING"


def db_test_without_table_rule_is_off(w: World):
    # Si se deploya antes de la 024: la regla queda apagada y nada se rompe.
    eid, c = w.event()
    rid = w.reg(eid, c["Cancha 1"], "ana")
    drop_requests._table_ok = False
    drop_requests._table_checked_at = time.monotonic()
    try:
        payload = w.active("ana", eid)
        assert payload["viewer"]["registration"]["drop_needs_approval"] is False
        assert payload["viewer"]["drop_resolutions"] == []
        assert w.client.get("/admin/drop-requests", headers=w.h("org")).json() == {"requests": []}
        assert w.cancel("ana", rid).status_code == 200
    finally:
        drop_requests._table_ok = False
        drop_requests._table_checked_at = 0.0


def _assert_schema():
    with engine.connect() as conn:
        nullable = conn.execute(text("""
            select is_nullable from information_schema.columns
            where table_schema = 'public' and table_name = 'event_audit_log' and column_name = 'actor_user_id'
        """)).scalar()
        has_table = conn.execute(text("select to_regclass('public.event_drop_requests') is not null")).scalar()
    if nullable != "YES":
        raise SystemExit("La base local no tiene la 020: correr migrations/020_audit_actor_nullable.sql")
    if not has_table:
        raise SystemExit("La base local no tiene la 024: correr migrations/024_drop_requests.sql")


def _run_all():
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_") and callable(v)]
    passed = 0
    for t in tests:
        t()
        print(f"  ✓ {t.__name__}")
        passed += 1

    db_tests = [v for k, v in sorted(globals().items()) if k.startswith("db_test_") and callable(v)]
    if not DB_ENABLED:
        print(f"  (salteados {len(db_tests)} tests con DB: falta UX_0E_DB_TEST=1 y DATABASE_URL local)")
    else:
        _assert_schema()
        settings.DROP_APPROVAL_ENABLED = True
        w = _world()
        try:
            with w.client:
                for t in db_tests:
                    ratelimit._hits.clear()
                    t(w)
                    print(f"  ✓ {t.__name__}")
                    passed += 1
        finally:
            settings.DROP_APPROVAL_ENABLED = False
            w.cleanup()
    print(f"\nOK: {passed} tests de la iteración 0e pasaron")


if __name__ == "__main__":
    _run_all()
