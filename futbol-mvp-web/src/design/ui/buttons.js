// Botones de la app, por jerarquía y no por color: en cada bloque va un solo
// `primary`; el resto, `secondary`. `danger` es para lo que cierra o borra.

const BASE =
  "focus-ring inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-base font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40";

export const BTN_PRIMARY = `${BASE} bg-emerald-500 text-black hover:bg-emerald-400`;
export const BTN_SECONDARY = `${BASE} border border-white/10 bg-white/5 text-white hover:bg-white/10`;
export const BTN_DANGER = `${BASE} border border-white/10 bg-white/5 text-rose-300 hover:bg-rose-500/10`;
