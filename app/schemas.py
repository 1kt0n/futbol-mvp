from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator


def _blank_to_none(value):
    # La Home vieja manda "" cuando no hay cancha elegida (hoy da 500 en el cast a uuid).
    if isinstance(value, str) and not value.strip():
        return None
    return value


class RegisterRequest(BaseModel):
    # Sin cancha (rediseño UX 1a, ONE_TAP_REGISTER_ENABLED): el servidor asigna la
    # primera con lugar y, si está todo lleno, anota en la espera.
    court_id: UUID | None = Field(None, description="UUID de la cancha elegida")
    # Con cancha y llena: "waitlist" (lo de siempre, lo usa la Home vieja) anota en
    # la espera; "conflict" (pantalla del partido) responde 409 COURT_FULL.
    if_full: Literal["waitlist", "conflict"] = "waitlist"

    @field_validator("court_id", mode="before")
    @classmethod
    def _blank_court(cls, value):
        return _blank_to_none(value)


class GuestRequest(BaseModel):
    guest_name: str = Field(..., min_length=2, max_length=60)
    court_id: UUID | None = Field(None, description="UUID de la cancha elegida")

    @field_validator("court_id", mode="before")
    @classmethod
    def _blank_court(cls, value):
        return _blank_to_none(value)


class CancelRequest(BaseModel):
    # Para medir (metadata.intent): "undo" = Deshacer del toast; "notify_group" =
    # "Liberar y avisar al grupo" a menos de 24 h.
    intent: Literal["undo", "notify_group"] | None = None


def _short_text_or_none(value):
    if value is None:
        return None
    value = str(value).strip()
    return value or None


class DropRequestCreate(BaseModel):
    """Rediseño UX 0e: pedir la baja cerca del partido. El motivo es opcional."""
    reason: str | None = Field(None, max_length=200)

    @field_validator("reason", mode="before")
    @classmethod
    def _strip_reason(cls, value):
        return _short_text_or_none(value)


class DropRequestDeny(BaseModel):
    note: str | None = Field(None, max_length=200)

    @field_validator("note", mode="before")
    @classmethod
    def _strip_note(cls, value):
        return _short_text_or_none(value)


class MoveRequest(BaseModel):
    to_court_id: str = Field(..., description="UUID de la cancha destino")


class PinRegisterRequest(BaseModel):
    full_name: str = Field(..., min_length=3, max_length=120)
    phone: str = Field(..., min_length=6, max_length=30)
    pin: str = Field(..., min_length=4, max_length=6)


class PinLoginRequest(BaseModel):
    phone: str = Field(..., min_length=6, max_length=30)
    pin: str = Field(..., min_length=4, max_length=6)


class PhoneOnlyRequest(BaseModel):
    phone: str = Field(..., min_length=6, max_length=30)


class PinResetRequest(BaseModel):
    """Definir un PIN nuevo tras desbloqueo aprobado por un admin."""
    phone: str = Field(..., min_length=6, max_length=30)
    pin: str = Field(..., min_length=4, max_length=6)


# ========== ADMIN EVENTS ==========
EventVisibility = Literal["PRIVATE", "GLOBAL"]


class CreateEventRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=120)
    description: str | None = Field(None, max_length=1200)
    starts_at: str = Field(..., description="ISO 8601 timestamp")
    location_name: str = Field(..., min_length=2, max_length=120)
    close_at: str | None = Field(None, description="ISO 8601 timestamp opcional")
    visibility: EventVisibility = Field(
        default="PRIVATE",
        description="PRIVATE: solo aparece para los anotados. GLOBAL: aparece en el calendario de todos.",
    )


class UpdateEventRequest(BaseModel):
    """
    Edicion de un evento ya creado. Solo se tocan los campos presentes en el body:
    mandar `description: null` o `close_at: null` los limpia, omitirlos los deja igual.
    """
    title: str | None = Field(None, min_length=3, max_length=120)
    description: str | None = Field(None, max_length=1200)
    starts_at: str | None = Field(None, description="ISO 8601 timestamp")
    location_name: str | None = Field(None, min_length=2, max_length=120)
    close_at: str | None = Field(None, description="ISO 8601 timestamp opcional")


class UpdateEventVisibilityRequest(BaseModel):
    visibility: EventVisibility


# ========== EVENT ACCESS (Event Access v1) ==========
EventAccessMode = Literal["MEMBERS_ONLY", "LINK_ACCESS", "LINK_PASSWORD"]
RosterVisibility = Literal["NONE", "FIRST_NAME", "DISPLAY_NAME"]


class EventPasswordAction(BaseModel):
    """Semántica explícita para la clave: dejarla igual, setear/rotar, o borrar."""
    action: Literal["keep", "set", "clear"] = "keep"
    value: str | None = Field(None, max_length=200, description="Requerido solo con action='set'")


class UpdateEventAccessRequest(BaseModel):
    access_mode: EventAccessMode
    public_roster_visibility: RosterVisibility | None = None
    password: EventPasswordAction | None = None
    allow_external_registration: bool | None = None


class EventUnlockRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=200)


class ExternalRegisterRequest(BaseModel):
    """Alta de participante externo (sin cuenta) desde la landing pública."""
    display_name: str = Field(..., min_length=2, max_length=60)
    contact: str = Field(..., min_length=6, max_length=30, description="WhatsApp/teléfono")
    court_id: str = Field(..., description="UUID de la cancha elegida")
    position: str | None = Field(None, max_length=30)
    privacy_accepted: bool = Field(..., description="Debe ser true")


class CreateCourtRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=60)
    capacity: int = Field(..., gt=0, le=50)
    sort_order: int = Field(default=1, ge=1)
    is_open: bool = Field(default=True)


class QuickRepeatCourt(BaseModel):
    name: str = Field(..., min_length=2, max_length=60)
    capacity: int = Field(..., gt=0, le=50)


class DuplicateEventRequest(BaseModel):
    """
    Repetir un evento (iter 0d). Todo es opcional: sin `starts_at` va a la misma franja
    +7 días, sin `title`/`location_name` se copian, y sin `courts` se copian las del original.
    """
    starts_at: str | None = Field(None, description="ISO 8601 timestamp")
    title: str | None = Field(None, min_length=3, max_length=120)
    location_name: str | None = Field(None, min_length=2, max_length=120)
    courts: list[QuickRepeatCourt] | None = Field(None, min_length=1, max_length=12)


class UpdateCourtRequest(BaseModel):
    name: str | None = Field(None, min_length=2, max_length=60)
    capacity: int | None = Field(None, gt=0, le=50)
    sort_order: int | None = Field(None, ge=1)
    is_open: bool | None = None


class AssignCaptainRequest(BaseModel):
    user_id: str = Field(..., description="UUID del usuario a asignar como capitan")


# ========== ADMIN USERS ==========
class CreateUserRequest(BaseModel):
    full_name: str = Field(..., min_length=3, max_length=120)
    phone: str = Field(..., min_length=6, max_length=30)
    email: str | None = Field(None, max_length=120)
    pin: str | None = Field(None, min_length=4, max_length=6, description="PIN inicial opcional")
    roles: list[str] | None = Field(None, description="Lista opcional de codigos de roles: ['admin', 'super_admin']")


class UpdateUserRequest(BaseModel):
    is_active: bool


class ResetPinRequest(BaseModel):
    pin: str = Field(..., min_length=4, max_length=6)


class RejectAccountRequest(BaseModel):
    """Motivo interno del rechazo (categorizado). NO se envía al solicitante."""
    reason: str | None = Field(None, max_length=200)


class UpdateUserRolesRequest(BaseModel):
    roles: list[str] = Field(..., description="Lista de codigos de roles")


# ========== ADMIN ROLES / PERMISSIONS (RBAC) ==========
class CreateRoleRequest(BaseModel):
    code: str = Field(..., min_length=2, max_length=40, description="Codigo unico (slug), ej. gestor_notis")
    name: str = Field(..., min_length=2, max_length=60, description="Nombre para mostrar")
    description: str | None = Field(None, max_length=200)
    permissions: list[str] = Field(default_factory=list, description="Codigos de permisos del rol")


class UpdateRoleRequest(BaseModel):
    name: str | None = Field(None, min_length=2, max_length=60)
    description: str | None = Field(None, max_length=200)
    permissions: list[str] | None = Field(None, description="Si se envia, reemplaza el set de permisos del rol")


# ========== PROFILE ==========
class UpdateProfileRequest(BaseModel):
    full_name: str | None = Field(None, min_length=2, max_length=120)
    nickname: str | None = Field(None, max_length=30)
    email: str | None = Field(None, max_length=120)
    ranking_opt_in: bool | None = None
    player_level: Literal["INICIAL", "RECREATIVO", "COMPETITIVO"] | None = None


# ========== RATINGS ==========
class SingleRating(BaseModel):
    target_user_id: str = Field(..., description="UUID del jugador a calificar")
    rating: float = Field(..., ge=1.0, le=5.0, description="Calificacion 1.0-5.0, step 0.5")
    comment: str | None = Field(None, max_length=500)
    attributes: list[str] | None = Field(
        default=None,
        min_length=2,
        max_length=2,
        description="Dos atributos elegidos para el jugador.",
    )


class SaveRatingsRequest(BaseModel):
    event_id: str = Field(..., description="UUID del evento")
    court_id: str = Field(..., description="UUID de la cancha")
    ratings: list[SingleRating] | None = Field(None, max_length=50)
    votes: list[SingleRating] | None = Field(None, max_length=50)

    @model_validator(mode="after")
    def normalize_votes(self):
        if not self.ratings and self.votes:
            self.ratings = self.votes

        if not self.ratings:
            raise ValueError("Debe enviar al menos un voto en 'ratings' o 'votes'.")

        if len(self.ratings) > 50:
            raise ValueError("Se permiten como maximo 50 votos por request.")

        return self


class RatingMini(BaseModel):
    """
    Puntaje de la ficha: el promedio crudo más lo que arma score_payload
    (app/utils/scoring.py). FastAPI descarta en silencio lo que no esté declarado
    acá: un campo nuevo de score_payload también va en este modelo.
    """
    avg: float
    votes: int
    voters: int = 0
    score: float | None = None
    calibrating: bool = False
    min_voters: int | None = None
    suggested_level: Literal["INICIAL", "RECREATIVO", "COMPETITIVO"] | None = None
    form: Literal["up", "down", "flat"] | None = None


class AttributeCount(BaseModel):
    code: str
    count: int


class AttributeAxis(AttributeCount):
    """Un eje del radar: value = fracción de votos que marcaron el atributo (0 a 1)."""
    value: float


class PlayerCardViewer(BaseModel):
    user_id: str
    ranking_opt_in: bool


class PlayerCardItem(BaseModel):
    registration_id: str
    subject_type: Literal["USER", "GUEST"]
    user_id: str | None = None
    full_name: str | None = None
    guest_name: str | None = None
    invited_by_name: str | None = Field(None, description="Nombre completo de quien anoto al invitado")
    player_level: Literal["INICIAL", "RECREATIVO", "COMPETITIVO"] | None = None
    participates: bool
    reason: Literal["VIEWER_OPT_OUT", "TARGET_OPT_OUT", "GUEST"] | None = None
    rating: RatingMini | None = None
    top_attributes: list[AttributeCount] | None = None
    attribute_profile: list[AttributeAxis] | None = None


class PlayerCardsResponse(BaseModel):
    viewer: PlayerCardViewer
    cards: list[PlayerCardItem]


# ========== TOURNAMENTS ==========
TournamentStatus = Literal["DRAFT", "LIVE", "FINISHED", "ARCHIVED"]
TournamentFormat = Literal["ROUND_ROBIN", "KNOCKOUT", "GROUPS_PLAYOFFS"]
MatchStatus = Literal["PENDING", "LIVE", "FINISHED"]
MemberType = Literal["USER", "GUEST"]
PlayerLevel = Literal["INICIAL", "RECREATIVO", "COMPETITIVO"]


class TournamentCreateRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=160)
    location_name: str | None = Field(None, max_length=160)
    starts_at: str | None = Field(None, description="ISO 8601 timestamp opcional")
    format: TournamentFormat = "ROUND_ROBIN"
    teams_count: int = Field(default=4, ge=2, le=16)
    minutes_per_match: int = Field(default=20, ge=5, le=120)


class TournamentUpdateRequest(BaseModel):
    title: str | None = Field(None, min_length=3, max_length=160)
    location_name: str | None = Field(None, max_length=160)
    starts_at: str | None = Field(None, description="ISO 8601 timestamp opcional")
    format: TournamentFormat | None = None
    teams_count: int | None = Field(default=None, ge=2, le=16)
    minutes_per_match: int | None = Field(default=None, ge=5, le=120)


class TournamentUpdateStatusRequest(BaseModel):
    status: TournamentStatus


class TournamentCreateTeamRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    logo_emoji: str | None = Field(default=None, max_length=8)
    is_guest: bool = False


class TournamentCreateMemberRequest(BaseModel):
    member_type: MemberType
    user_id: str | None = None
    guest_name: str | None = Field(default=None, min_length=2, max_length=120)
    level_override: PlayerLevel | None = None

    @model_validator(mode="after")
    def validate_member_payload(self):
        if self.member_type == "USER":
            if not self.user_id:
                raise ValueError("Para member_type=USER, user_id es obligatorio.")
            self.guest_name = None
        else:
            if not self.guest_name:
                raise ValueError("Para member_type=GUEST, guest_name es obligatorio.")
            self.user_id = None
        return self


class TournamentScorePatchRequest(BaseModel):
    home_goals: int = Field(..., ge=0)
    away_goals: int = Field(..., ge=0)


class TournamentOut(BaseModel):
    id: str
    title: str
    location_name: str | None
    starts_at: str | None
    status: TournamentStatus
    format: TournamentFormat
    teams_count: int
    minutes_per_match: int
    public_token: str
    public_url: str
    created_at: str
    updated_at: str


class TeamOut(BaseModel):
    id: str
    tournament_id: str
    name: str
    logo_emoji: str | None
    is_guest: bool
    created_at: str


class MemberOut(BaseModel):
    id: str
    tournament_id: str
    team_id: str
    member_type: MemberType
    user_id: str | None
    guest_name: str | None
    level_override: PlayerLevel | None
    created_at: str


class MatchTeamRef(BaseModel):
    id: str | None
    name: str
    emoji: str | None


class MatchOut(BaseModel):
    id: str
    tournament_id: str
    round: int
    sort_order: int
    status: MatchStatus
    home_goals: int
    away_goals: int
    home: MatchTeamRef
    away: MatchTeamRef
    started_at: str | None
    ended_at: str | None
    next_match_id: str | None = None
    next_slot: Literal["HOME", "AWAY"] | None = None


class PublicStandingRow(BaseModel):
    team_id: str
    team_name: str
    emoji: str | None
    pts: int
    pj: int
    pg: int
    pe: int
    pp: int
    gf: int
    gc: int
    dg: int


class PublicNowMatch(BaseModel):
    match_id: str
    round: int


class PublicBracketRound(BaseModel):
    round: int
    matches: list[MatchOut]


class PublicTournamentInfo(BaseModel):
    id: str
    title: str
    location_name: str | None
    starts_at: str | None
    status: TournamentStatus
    format: TournamentFormat
    minutes_per_match: int


class PublicTournamentLiveResponse(BaseModel):
    tournament: PublicTournamentInfo
    standings: list[PublicStandingRow]
    matches: list[MatchOut]
    now: PublicNowMatch | None
    bracket: list[PublicBracketRound]
    tiebreak_note: str | None = None


# ========== NOTIFICATIONS ==========
class CreateNotificationRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=140)
    message: str = Field(..., min_length=5, max_length=1200)
    action_url: str | None = Field(None, max_length=500)
    expires_in_days: int = Field(
        default=7,
        ge=1,
        le=30,
        description="Cantidad de dias de vigencia de la notificacion.",
    )


# ========== CALENDAR ANNOUNCEMENTS ==========
class CreateAnnouncementRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=160)
    description: str | None = Field(None, max_length=1200)
    starts_at: str = Field(..., description="ISO 8601 timestamp")
    ends_at: str | None = Field(None, description="ISO 8601 timestamp opcional")
    location_name: str | None = Field(None, max_length=160)
    action_url: str | None = Field(None, max_length=500)
    action_label: str | None = Field(None, max_length=40)


class UpdateAnnouncementRequest(BaseModel):
    title: str | None = Field(None, min_length=3, max_length=160)
    description: str | None = Field(None, max_length=1200)
    starts_at: str | None = Field(None, description="ISO 8601 timestamp")
    ends_at: str | None = Field(None, description="ISO 8601 timestamp opcional")
    location_name: str | None = Field(None, max_length=160)
    action_url: str | None = Field(None, max_length=500)
    action_label: str | None = Field(None, max_length=40)


# ========== COMPETITIONS (Copa Proud y competencias grandes) ==========
CompetitionStatus = Literal["DRAFT", "PUBLISHED", "LIVE", "FINISHED"]
CompetitionMatchStatus = Literal["SCHEDULED", "LIVE", "HALFTIME", "FINISHED"]
CompetitionEventType = Literal["GOAL", "OWN_GOAL", "YELLOW", "RED"]


class CompetitionUpdateRequest(BaseModel):
    name: str | None = Field(None, min_length=3, max_length=160)
    status: CompetitionStatus | None = None


class CompetitionTeamRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    short_name: str | None = Field(None, max_length=12)
    country_code: str | None = Field(None, min_length=2, max_length=2, description="ISO 3166-1 alpha-2")
    city: str | None = Field(None, max_length=80)
    logo_url: str | None = Field(None, max_length=500)
    color: str | None = Field(None, max_length=20)


class CompetitionTeamUpdateRequest(BaseModel):
    name: str | None = Field(None, min_length=2, max_length=80)
    short_name: str | None = Field(None, max_length=12)
    country_code: str | None = Field(None, min_length=2, max_length=2)
    city: str | None = Field(None, max_length=80)
    logo_url: str | None = Field(None, max_length=500)
    color: str | None = Field(None, max_length=20)


class CompetitionTeamBulkItem(CompetitionTeamRequest):
    group: str | None = Field(None, min_length=1, max_length=2)
    position: int | None = Field(None, ge=1, le=8)


class CompetitionTeamBulkRequest(BaseModel):
    teams: list[CompetitionTeamBulkItem] = Field(..., min_length=1, max_length=64)


class CompetitionPlayerRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    shirt_number: int | None = Field(None, ge=0, le=999)
    is_captain: bool = False
    is_goalkeeper: bool = False


class CompetitionPlayerUpdateRequest(BaseModel):
    full_name: str | None = Field(None, min_length=2, max_length=120)
    shirt_number: int | None = Field(None, ge=0, le=999)
    is_captain: bool | None = None
    is_goalkeeper: bool | None = None


class CompetitionPlayerBulkRequest(BaseModel):
    players: list[CompetitionPlayerRequest] = Field(..., min_length=1, max_length=30)


class CompetitionSlotAssignment(BaseModel):
    group: str = Field(..., min_length=1, max_length=2)
    position: int = Field(..., ge=1, le=8)
    team_id: str | None = None


class CompetitionSlotsRequest(BaseModel):
    assignments: list[CompetitionSlotAssignment] = Field(..., min_length=1, max_length=64)


class CompetitionDrawRank(BaseModel):
    team_id: str
    rank: int = Field(..., ge=1, le=64)


class CompetitionDrawRequest(BaseModel):
    context: str = Field(..., pattern=r"^(GROUP:[A-Z]{1,2}|THIRD|FOURTH)$")
    ranks: list[CompetitionDrawRank] = Field(..., min_length=2, max_length=16)


class CompetitionStaffRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    role: Literal["VEEDOR", "REFEREE"] = "VEEDOR"
    contact: str | None = Field(None, max_length=120)
    team_ids: list[str] = Field(default_factory=list, max_length=64)


class CompetitionStaffTeamsRequest(BaseModel):
    """Equipos a cargo del veedor (reemplaza la lista). Un equipo tiene un solo veedor: si estaba con otro, pasa a este."""
    team_ids: list[str] = Field(default_factory=list, max_length=64)


class CompetitionStaffAssignRequest(BaseModel):
    venue: int = Field(..., ge=1, le=50)
    date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")


class CompetitionMatchPatchRequest(BaseModel):
    """Edición de la mesa central. Solo se aplican los campos presentes."""
    home_goals: int | None = Field(None, ge=0, le=99)
    away_goals: int | None = Field(None, ge=0, le=99)
    home_pens: int | None = Field(None, ge=0, le=99)
    away_pens: int | None = Field(None, ge=0, le=99)
    clear_penalties: bool = False
    veedor_staff_id: str | None = None
    clear_veedor: bool = False
    referee_name: str | None = Field(None, max_length=120)
    notes: str | None = Field(None, max_length=1000)


class CompetitionMatchStatusRequest(BaseModel):
    status: CompetitionMatchStatus


class CompetitionWalkoverRequest(BaseModel):
    winner: Literal["HOME", "AWAY"]


class CompetitionEventRequest(BaseModel):
    team_id: str
    type: CompetitionEventType
    player_id: str | None = None
    shirt_number: int | None = Field(None, ge=0, le=999)
    minute: int | None = Field(None, ge=0, le=60)
    client_event_id: str | None = Field(None, min_length=8, max_length=64)


class CompetitionEventPlayerRequest(BaseModel):
    player_id: str | None = None  # None = "sin identificar"


class CompetitionPlayerNumberRequest(BaseModel):
    """Planilla del partido (veedor): número de camiseta; null lo borra."""
    shirt_number: int | None = Field(..., ge=0, le=999)


class CompetitionClaimRequest(BaseModel):
    """El veedor toma el partido de la cancha. force=True: lo saca a otro veedor que lo tenía."""
    force: bool = False


class CompetitionGalleryRequest(BaseModel):
    """Mesa de control: carpeta de fotos de Drive y crédito del fotógrafo. None = no cambia; "" = borrar."""
    folder_url: str | None = Field(None, max_length=500)
    credit: str | None = Field(None, max_length=120)


class CompetitionGalleryLinkRequest(BaseModel):
    """Vínculo manual de un álbum: "M:<código>" · "T:<team_id>" · "G" general · "X" oculto · None = automático."""
    link: str | None = Field(None, max_length=60)


class CompetitionPenaltiesRequest(BaseModel):
    home_pens: int = Field(..., ge=0, le=99)
    away_pens: int = Field(..., ge=0, le=99)
