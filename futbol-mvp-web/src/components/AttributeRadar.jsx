// Radar de atributos (M5) — SVG puro, sin dependencias.
// profile: [{ code, value }] con value de 0 a 1 (fraccion de votos que marcaron el atributo).
// La forma es relativa: el atributo más votado llega al borde. Cada voto marca 2 de los 6, así
// que en escala absoluta el promedio es siempre 33% y cualquier jugador parecía flojo. Los
// porcentajes reales van en el aria-label.
// Sin datos no dibuja nada: quien lo usa explica por qué (ver GameProfile).

import { ATTRIBUTE_CODES, ATTRIBUTE_LABELS } from "../features/playerCard/playerLabels.js";

// Más ancho que alto: los nombres de los costados van hacia afuera del hexágono.
const W = 320;
const H = 236;
const R = 88;
const CX = W / 2;
const CY = H / 2;

function pointAt(r, i) {
  const ang = -Math.PI / 2 + i * (Math.PI / 3); // 6 ejes, arranca arriba
  return [CX + r * Math.cos(ang), CY + r * Math.sin(ang)];
}

function anchorAt(x) {
  if (Math.abs(x - CX) < 1) return "middle";
  return x > CX ? "start" : "end";
}

const hexagon = (level) => ATTRIBUTE_CODES.map((_, i) => pointAt(R * level, i).join(",")).join(" ");

export default function AttributeRadar({ profile }) {
  const byCode = Object.fromEntries((profile || []).map((p) => [p.code, Number(p.value) || 0]));
  const values = ATTRIBUTE_CODES.map((code) => Math.min(1, Math.max(0, byCode[code] || 0)));
  const top = Math.max(...values);
  if (!(top > 0)) return null;

  const points = values.map((v, i) => pointAt((R * v) / top, i));
  const summary = ATTRIBUTE_CODES.map((c, i) => `${ATTRIBUTE_LABELS[c]} ${Math.round(values[i] * 100)}%`).join(", ");

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Atributos: ${summary}`} className="mx-auto block w-full max-w-[340px]">
      {[1 / 3, 2 / 3, 1].map((level) => (
        <polygon key={level} points={hexagon(level)} fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
      ))}
      {ATTRIBUTE_CODES.map((code, i) => {
        const [x, y] = pointAt(R, i);
        return <line key={code} x1={CX} y1={CY} x2={x} y2={y} stroke="rgba(255,255,255,0.16)" strokeWidth="1" />;
      })}
      <polygon
        points={points.map((p) => p.join(",")).join(" ")}
        fill="rgba(16,185,129,0.25)"
        stroke="rgb(16,185,129)"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {points.map(([x, y], i) => (
        <circle key={ATTRIBUTE_CODES[i]} cx={x} cy={y} r="3" fill="rgb(52,211,153)" />
      ))}
      {ATTRIBUTE_CODES.map((code, i) => {
        const [x, y] = pointAt(R + (i % 3 === 0 ? 16 : 9), i);
        return (
          <text
            key={code}
            x={x}
            y={y}
            textAnchor={anchorAt(x)}
            dominantBaseline="middle"
            fontSize="12"
            fill="rgba(255,255,255,0.75)"
          >
            {ATTRIBUTE_LABELS[code]}
          </text>
        );
      })}
    </svg>
  );
}
