"""
Perfil de juego: que el puntaje y los atributos lleguen al teléfono.

La ficha de jugador (GET /events/{id}/courts/{court_id}/player-cards) sale con
response_model=PlayerCardsResponse: FastAPI descarta en silencio los campos que el
modelo no declara. Así se perdieron el radar de atributos, el puntaje bayesiano, "En
calibración", la forma y el nivel sugerido: el endpoint los calculaba y nunca llegaban.

Los primeros tests pasan por el modelo lo mismo que arma el endpoint y exigen que salga
igual. El último llama a GET /users/{id}/ratings/attributes, que daba 500 siempre (faltaba
importar attribute_profile) y dejaba el Perfil propio sin votos. No necesitan base de datos.

Correr:
  ./.venv/bin/python tests/test_player_cards_schema.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://u:p@localhost:5432/db")
os.environ.setdefault("AUTH_SECRET", "test-secret-player-cards")

from app.routers import ratings  # noqa: E402
from app.schemas import PlayerCardsResponse  # noqa: E402
from app.utils.scoring import ALL_ATTRIBUTES, attribute_profile, score_payload  # noqa: E402


def _roundtrip(card: dict) -> dict:
    payload = {"viewer": {"user_id": "u", "ranking_opt_in": True}, "cards": [card]}
    return PlayerCardsResponse(**payload).model_dump()["cards"][0]


def _card(voters: int) -> dict:
    counts = {"EQUIPO": 6, "ATAQUE": 4}
    return {
        "registration_id": "r", "subject_type": "USER", "user_id": "u", "full_name": "Demo",
        "player_level": "RECREATIVO", "participates": True,
        "rating": {"avg": 3.4, "votes": 10, **score_payload(10, voters, 40.0, 10.0, 3.4, 3.5)},
        "top_attributes": [{"code": k, "count": v} for k, v in counts.items()],
        "attribute_profile": attribute_profile(counts, 10),
    }


def test_no_se_pierde_ningun_campo():
    card = _card(voters=5)
    out = _roundtrip(card)
    for key, value in card.items():
        assert out[key] == value, f"{key}: {out.get(key)!r} != {value!r}"
    assert out["rating"]["score"] is not None
    assert out["rating"]["form"] == "up"


def test_en_calibracion_llega():
    out = _roundtrip(_card(voters=1))
    assert out["rating"]["calibrating"] is True
    assert out["rating"]["min_voters"] == 3
    assert out["rating"]["suggested_level"] is None


def test_radar_trae_los_seis_ejes():
    out = _roundtrip(_card(voters=5))
    assert [a["code"] for a in out["attribute_profile"]] == list(ALL_ATTRIBUTES)
    assert out["attribute_profile"][0]["value"] == 0.6


class _FakeResult:
    def __init__(self, rows=None, scalar=None):
        self._rows, self._scalar = rows, scalar

    def mappings(self):
        return self

    def first(self):
        return self._rows[0]

    def all(self):
        return self._rows

    def scalar(self):
        return self._scalar


class _FakeEngine:
    """Devuelve los resultados en orden: opt-in, atributos por código, total de votos."""

    def __init__(self, results):
        self._results = list(results)

    def connect(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, *args, **kwargs):
        return self._results.pop(0)


def test_atributos_del_perfil_propio():
    before = ratings.engine
    ratings.engine = _FakeEngine([
        _FakeResult([{"id": "u", "ranking_opt_in": True}]),
        _FakeResult([{"attribute": "EQUIPO", "cnt": 6}, {"attribute": "ATAQUE", "cnt": 4}]),
        _FakeResult(scalar=10),
    ])
    try:
        out = ratings.get_user_attributes("u", actor_user_id="u", limit=6)
    finally:
        ratings.engine = before
    assert out["top"][0] == {"attribute": "EQUIPO", "count": 6}
    assert out["profile"] == attribute_profile({"EQUIPO": 6, "ATAQUE": 4}, 10)


if __name__ == "__main__":
    tests = [(n, f) for n, f in sorted(globals().items()) if n.startswith("test_") and callable(f)]
    for name, fn in tests:
        fn()
        print(f"  ok {name}")
    print(f"{len(tests)} tests OK")
