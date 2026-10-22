import os
import hashlib
import logging
from dotenv import load_dotenv
from sqlalchemy import create_engine
from supabase import create_client, Client

load_dotenv()

logger = logging.getLogger("uvicorn.error")

DATABASE_URL = os.getenv("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL no está definida en el .env")

engine = create_engine(DATABASE_URL, pool_pre_ping=True)

# Secreto para firmar los tokens de sesión (ver app/utils/auth_token.py).
# Si no se setea AUTH_SECRET, se deriva de DATABASE_URL (estable entre reinicios
# y secreto, ya que contiene la password de la DB) para que el deploy no se
# rompa. RECOMENDADO setear AUTH_SECRET explícito en Railway:
#   python -c "import secrets; print(secrets.token_hex(32))"
AUTH_SECRET = os.getenv("AUTH_SECRET")
if not AUTH_SECRET:
    AUTH_SECRET = hashlib.sha256(DATABASE_URL.encode("utf-8")).hexdigest()
    logger.warning(
        "AUTH_SECRET no está seteada; usando secreto derivado de DATABASE_URL. "
        "Setear AUTH_SECRET explícito en producción."
    )

# =========================
# FEATURE FLAGS
# =========================
# Entregadas por configuración (env), no constantes de build. El frontend las
# consume vía GET /config. Default false: la feature queda inerte hasta activarla.
def _flag(name: str, default: bool = False) -> bool:
    return os.getenv(name, "true" if default else "false").strip().lower() == "true"

# Event Access v1 (Iteración 1): link para compartir + share code.
EVENT_ACCESS_ENABLED = _flag("EVENT_ACCESS_ENABLED")
# Sub-feature de contraseña de evento.
EVENT_PASSWORDS_ENABLED = _flag("EVENT_PASSWORDS_ENABLED")
# Reservados para fases futuras (se definen ya, pero no se usan en 0+1):
EXTERNAL_REGISTRATION_ENABLED = _flag("EXTERNAL_REGISTRATION_ENABLED")  # Iteración 2
ACCOUNT_APPROVAL_ENABLED = _flag("ACCOUNT_APPROVAL_ENABLED")  # Iteración 3
# Rediseño UX 0a: con false (default) una cancha llena queda abierta y el alta
# siguiente va a la lista de espera. true = comportamiento viejo (cierra la
# cancha y, si todas están llenas, el evento); sirve de rollback.
AUTO_CLOSE_ON_FULL = _flag("AUTO_CLOSE_ON_FULL")


def _int(name: str, default: int, minimum: int = 1) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except ValueError:
        value = default
    return max(value, minimum)


# Invitados por jugador y por partido. Quien tiene registrations.manage no tiene tope.
GUEST_LIMIT_PER_USER = _int("GUEST_LIMIT_PER_USER", 5)

# Rediseño UX 0c: finalizar solo los partidos ya jugados (app/utils/auto_finalize.py).
# Apagado hasta medir la limpieza post-partido (consulta LIMPIEZA en
# docs/ux/consultas-comportamiento.sql). El mínimo de 60 evita que un typo
# finalice un partido en juego.
AUTO_FINALIZE_ENABLED = _flag("AUTO_FINALIZE_ENABLED")
AUTO_FINALIZE_AFTER_MINUTES = _int("AUTO_FINALIZE_AFTER_MINUTES", 150, minimum=60)

# Rediseño UX 0e: a menos de DROP_APPROVAL_HOURS del inicio, la baja propia queda pedida
# y la acepta alguien con registrations.manage (app/utils/drop_requests.py). Apagado por
# defecto; necesita la migración 024.
DROP_APPROVAL_ENABLED = _flag("DROP_APPROVAL_ENABLED")
DROP_APPROVAL_HOURS = _int("DROP_APPROVAL_HOURS", 48)
# Minutos después de anotarse en que la baja sigue libre (el "Deshacer"). Los e2e
# locales lo ponen en 0 para no esperar.
DROP_APPROVAL_GRACE_MINUTES = _int("DROP_APPROVAL_GRACE_MINUTES", 10, minimum=0)


def _match_screen_mode(raw: str | None) -> str:
    """off | admins | all. También acepta true (= all) y false (= off); lo demás es off."""
    value = (raw or "").strip().lower()
    if value in ("all", "true"):
        return "all"
    if value == "admins":
        return "admins"
    return "off"


# Rediseño UX 1a: la pantalla del partido (/p/:id) como pestaña Partido.
# "admins" la muestra solo a quien entra al Panel; "all", a todos.
MATCH_SCREEN_ENABLED = _match_screen_mode(os.getenv("MATCH_SCREEN_ENABLED"))
# "Me anoto" sin elegir cancha: el servidor asigna la primera con lugar.
ONE_TAP_REGISTER_ENABLED = _flag("ONE_TAP_REGISTER_ENABLED")

# CORS: configurable via env var (comma-separated) o defaults para desarrollo
_cors_env = os.getenv("CORS_ORIGINS", "")
if _cors_env.strip():
    CORS_ORIGINS = [o.strip() for o in _cors_env.split(",") if o.strip()]
else:
    CORS_ORIGINS = [
        "http://192.168.0.57:5173",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]

# Supabase Storage client
SUPABASE_URL = os.getenv("SUPABASE_URL", "")
SUPABASE_SERVICE_KEY = os.getenv("SUPABASE_SERVICE_KEY", "")

supabase_client: Client | None = None
if SUPABASE_URL and SUPABASE_SERVICE_KEY:
    supabase_client = create_client(SUPABASE_URL, SUPABASE_SERVICE_KEY)

AVATAR_BUCKET = "avatars"
try:
    AVATAR_MAX_MB = int(os.getenv("AVATAR_MAX_MB", "8"))
except ValueError:
    AVATAR_MAX_MB = 8

if AVATAR_MAX_MB < 1:
    AVATAR_MAX_MB = 1

AVATAR_MAX_SIZE = AVATAR_MAX_MB * 1024 * 1024
