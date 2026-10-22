// Llamadas de las bajas pedidas (rediseño UX 0e). `ui` va en X-UI-Source para medir
// desde qué pantalla se pide (metadata.ui en el audit): "legacy" | "match" | "calendar".

import { apiFetch } from "../../calendar/api.js";

const headersFor = (ui) => (ui ? { "X-UI-Source": ui } : undefined);

/** Pide la baja (propia o de un invitado propio). Devuelve { drop_request, created }. */
export const requestDrop = (registrationId, reason, ui) =>
  apiFetch(`/registrations/${registrationId}/drop-request`, {
    method: "POST",
    body: { reason: reason?.trim() || null },
    headers: headersFor(ui),
  });

/** "Al final voy": retira la baja pedida. */
export const withdrawDrop = (registrationId, ui) =>
  apiFetch(`/registrations/${registrationId}/drop-request`, { method: "DELETE", headers: headersFor(ui) });

// Gestión › Bajas pedidas (registrations.manage).
export const listDropRequests = () => apiFetch("/admin/drop-requests").then((r) => r?.requests || []);

export const approveDropRequest = (id) =>
  apiFetch(`/admin/drop-requests/${id}/approve`, { method: "POST", headers: headersFor("admin") });

export const denyDropRequest = (id, note) =>
  apiFetch(`/admin/drop-requests/${id}/deny`, {
    method: "POST",
    body: { note: note?.trim() || null },
    headers: headersFor("admin"),
  });
