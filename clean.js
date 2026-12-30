// Paints over rectangular areas of a frame. Boxes use fractions (0-1) of the frame size.
const scratch = document.createElement('canvas');
const sctx = scratch.getContext('2d', { willReadFrequently: true });
const tiny = document.createElement('canvas');
const tctx = tiny.getContext('2d');

export function isActive(box, t) {
  return t >= box.from && (box.to === null || t <= box.to);
}

// draw(ctx, sx, sy, w, h) must paint that part of the frame at 0,0 of ctx.
export function cleanBox(target, W, H, box, draw) {
  const x0 = Math.max(0, Math.round(box.x * W)), y0 = Math.max(0, Math.round(box.y * H));
  const x1 = Math.min(W, Math.round((box.x + box.w) * W)), y1 = Math.min(H, Math.round((box.y + box.h) * H));
  const w = x1 - x0, h = y1 - y0;
  if (w < 2 || h < 2) return;
  if (box.mode === 'blur') {
    scratch.width = w; scratch.height = h;
    draw(sctx, x0, y0, w, h);
    const cell = Math.max(4, Math.min(w, h) / 3);
    tiny.width = Math.max(2, Math.round(w / cell));
    tiny.height = Math.max(2, Math.round(h / cell));
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(scratch, 0, 0, tiny.width, tiny.height);
    target.imageSmoothingEnabled = true;
    target.drawImage(tiny, x0, y0, w, h);
    return;
  }
  const M = 3; // thickness of the surrounding strip we sample
  const l = Math.min(M, x0), t = Math.min(M, y0), r = Math.min(M, W - x1), b = Math.min(M, H - y1);
  const cw = l + w + r, ch = t + h + b;
  scratch.width = cw; scratch.height = ch;
  draw(sctx, x0 - l, y0 - t, cw, ch);
  const img = sctx.getImageData(0, 0, cw, ch), d = img.data;
  fill(d, cw, l, t, w, h, r, b);
  sctx.putImageData(img, 0, 0);
  target.drawImage(scratch, l, t, w, h, x0, y0, w, h);
}

// Average colour of a strip next to one side, smoothed along its length to avoid streaks.
function edge(d, cw, len, thick, index) {
  if (!thick) return null;
  const sum = new Float32Array((len + 1) * 3);
  for (let i = 0; i < len; i++) for (let c = 0; c < 3; c++) {
    let v = 0;
    for (let k = 0; k < thick; k++) v += d[index(i, k) * 4 + c];
    sum[(i + 1) * 3 + c] = sum[i * 3 + c] + v / thick;
  }
  const R = Math.max(1, Math.round(len / 40)), out = new Float32Array(len * 3);
  for (let i = 0; i < len; i++) {
    const a = Math.max(0, i - R), z = Math.min(len, i + R + 1);
    for (let c = 0; c < 3; c++) out[i * 3 + c] = (sum[z * 3 + c] - sum[a * 3 + c]) / (z - a);
  }
  return out;
}

function fill(d, cw, l, t, w, h, r, b) {
  const L = edge(d, cw, h, l, (i, k) => (t + i) * cw + k);
  const R = edge(d, cw, h, r, (i, k) => (t + i) * cw + l + w + k);
  const T = edge(d, cw, w, t, (i, k) => k * cw + l + i);
  const B = edge(d, cw, w, b, (i, k) => (t + h + k) * cw + l + i);
  if (!L && !R && !T && !B) return;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // Nearer sides count for more, so the patch meets its surroundings without a seam.
    const wl = L ? 1 / (x + 1) ** 2 : 0, wr = R ? 1 / (w - x) ** 2 : 0;
    const wt = T ? 1 / (y + 1) ** 2 : 0, wb = B ? 1 / (h - y) ** 2 : 0;
    const s = wl + wr + wt + wb, p = ((t + y) * cw + l + x) * 4;
    for (let c = 0; c < 3; c++) {
      d[p + c] = ((L ? L[y * 3 + c] * wl : 0) + (R ? R[y * 3 + c] * wr : 0)
        + (T ? T[x * 3 + c] * wt : 0) + (B ? B[x * 3 + c] * wb : 0)) / s;
    }
  }
}

// Largest area with the video's own shape that leaves out every given box.
// Returns { x, y, s } in fractions, s being both width and height, or null if there is no room.
export function cropAround(boxes) {
  if (!boxes.length) return null;
  const gap = 0.004; // stay clear of the soft edge that compression leaves around a logo
  let best = null;
  const visit = (i, l, t, r, b) => {
    const s = Math.min(r - l, b - t);
    if (s <= 0.05 || (best && s <= best.s)) return;
    if (i === boxes.length) {
      const centre = (lo, hi) => Math.min(hi - s, Math.max(lo, 0.5 - s / 2));
      best = { x: centre(l, r), y: centre(t, b), s };
      return;
    }
    const o = boxes[i];
    visit(i + 1, l, t, r, Math.min(b, o.y - gap)); // keep what is above
    visit(i + 1, l, Math.max(t, o.y + o.h + gap), r, b); // below
    visit(i + 1, l, t, Math.min(r, o.x - gap), b); // left
    visit(i + 1, Math.max(l, o.x + o.w + gap), t, r, b); // right
  };
  visit(0, 0, 0, 1, 1);
  return best;
}
