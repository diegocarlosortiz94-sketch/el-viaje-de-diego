// Recorte: qué parte del original se ve, en fracciones de 0 a 1. El original nunca se modifica.
export const FULL = { x: 0, y: 0, w: 1, h: 1 };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// Recorte para que la foto cubra un marco de w × h sin deformarse.
// hx, hy: lado que se mueve (-1, 0, 1); el lado contrario queda quieto.
// Primero se descubre lo que estaba recortado; si no alcanza, la foto crece.
export function reframe(s, w, h, hx = 0, hy = 0) {
  const c = s.crop || FULL, fw = s.w / c.w, fh = s.h / c.h;
  const k = Math.max(1, w / fw, h / fh);
  return place(c, w / (fw * k), h / (fh * k), (1 - hx) / 2, (1 - hy) / 2);
}
// Recorte que muestra lo máximo posible dentro de un marco de w × h
export function cover(s, w, h) {
  const c = s.crop || FULL, fw = s.w / c.w, fh = s.h / c.h;
  const k = Math.max(w / fw, h / fh);
  return place(c, w / (fw * k), h / (fh * k), .5, .5);
}
function place(c, w, h, ax, ay) {
  return { x: clamp(c.x + ax * (c.w - w), 0, 1 - w), y: clamp(c.y + ay * (c.h - h), 0, 1 - h), w, h };
}

// Línea más cercana a v, si está a menos de max
export function closest(lines, v, max) {
  let best = null;
  for (const l of lines) if (Math.abs(l - v) < max && (best === null || Math.abs(l - v) < Math.abs(best - v))) best = l;
  return best;
}
