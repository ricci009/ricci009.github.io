// Thick-line geometry: the centre points are turned into real triangles and
// texture coordinates, the way a line library feeds a GPU. Drag the points,
// change the join, and inspect the mesh that results.
import {
  C,
  backdrop,
  button,
  check,
  choice,
  clamp,
  createStage,
  label,
  onPointer,
  row,
  slider,
  stats,
} from './core';

type Join = 'miter' | 'bevel' | 'round';
/** x, y, then texture coordinates u (along the line) and v (across it). */
type Vertex = [number, number, number, number];
type Triangle = [Vertex, Vertex, Vertex];

const MITER_LIMIT = 4;
const DEFAULT_POINTS: [number, number][] = [
  [0.1, 0.72],
  [0.36, 0.24],
  [0.58, 0.74],
  [0.9, 0.34],
];

function tessellate(
  points: [number, number][],
  width: number,
  join: Join,
  segments: number,
): Triangle[] {
  const half = width / 2;
  const triangles: Triangle[] = [];
  const directions: [number, number][] = [];
  const lengths: number[] = [0];
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, ay] = points[i]!;
    const [bx, by] = points[i + 1]!;
    const length = Math.hypot(bx - ax, by - ay) || 1;
    directions.push([(bx - ax) / length, (by - ay) / length]);
    lengths.push(lengths[i]! + length / width);
  }
  // One quad (two triangles) per segment.
  directions.forEach(([dx, dy], i) => {
    const [ax, ay] = points[i]!;
    const [bx, by] = points[i + 1]!;
    const nx = -dy * half;
    const ny = dx * half;
    const u0 = lengths[i]!;
    const u1 = lengths[i + 1]!;
    const a: Vertex = [ax + nx, ay + ny, u0, 0];
    const b: Vertex = [ax - nx, ay - ny, u0, 1];
    const c: Vertex = [bx + nx, by + ny, u1, 0];
    const d: Vertex = [bx - nx, by - ny, u1, 1];
    triangles.push([a, b, c], [b, d, c]);
  });
  // Fill the outside of every corner.
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i]!;
    const [d0x, d0y] = directions[i - 1]!;
    const [d1x, d1y] = directions[i]!;
    const turn = d0x * d1y - d0y * d1x;
    if (Math.abs(turn) < 1e-3) continue;
    const side = turn > 0 ? -1 : 1;
    const u = lengths[i]!;
    const v = side > 0 ? 0 : 1;
    const centre: Vertex = [px, py, u, 0.5];
    const a: Vertex = [px - d0y * half * side, py + d0x * half * side, u, v];
    const b: Vertex = [px - d1y * half * side, py + d1x * half * side, u, v];
    if (join === 'round') {
      const start = Math.atan2(a[1] - py, a[0] - px);
      let sweep = Math.atan2(b[1] - py, b[0] - px) - start;
      if (sweep > Math.PI) sweep -= Math.PI * 2;
      if (sweep < -Math.PI) sweep += Math.PI * 2;
      let previous = a;
      for (let k = 1; k <= segments; k++) {
        const angle = start + (sweep * k) / segments;
        const next: Vertex = [
          px + Math.cos(angle) * half,
          py + Math.sin(angle) * half,
          u,
          v,
        ];
        triangles.push([centre, previous, next]);
        previous = next;
      }
      continue;
    }
    triangles.push([centre, a, b]);
    if (join === 'miter') {
      let mx = -d0y - d1y;
      let my = d0x + d1x;
      const ml = Math.hypot(mx, my) || 1;
      mx /= ml;
      my /= ml;
      const cosHalf = mx * -d0y + my * d0x;
      const reach = 1 / Math.max(cosHalf, 1e-3);
      if (reach <= MITER_LIMIT)
        triangles.push([
          a,
          [px + mx * half * reach * side, py + my * half * reach * side, u, v],
          b,
        ]);
    }
  }
  return triangles;
}

function texture() {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#86d7ee';
  ctx.fillRect(0, 0, 32, 32);
  ctx.strokeStyle = '#2f7f96';
  ctx.lineWidth = 5;
  ctx.beginPath();
  for (const x of [-16, 0, 16, 32]) {
    ctx.moveTo(x, 2);
    ctx.lineTo(x + 12, 16);
    ctx.lineTo(x, 30);
  }
  ctx.stroke();
  return canvas;
}

export default function mount(root: HTMLElement) {
  let points = DEFAULT_POINTS.map(([x, y]) => [x, y] as [number, number]);
  let join: Join = 'miter';
  let width = 26;
  let segments = 8;
  let wire = true;
  let textured = true;
  let selected = 1;
  let dragging = -1;
  let hover = -1;
  const tile = texture();
  let pattern: CanvasPattern | null = null;

  const stage = createStage(root, {
    label:
      'Interactive thick-line geometry. Four draggable points are converted into triangles; use the arrow keys to move the selected point and Enter to select the next.',
    aspect: 0.52,
    capture: true,
    frame(s) {
      draw(s.ctx, s.w, s.h);
      return false;
    },
  });
  const canvas = stage.canvas;
  canvas.tabIndex = 0;
  canvas.classList.add('lab-focusable');

  const toPixels = (w: number, h: number) =>
    points.map(([x, y]) => [x * w, y * h] as [number, number]);
  const nearest = (x: number, y: number) => {
    let best = -1;
    let bestDistance = 22;
    toPixels(stage.w, stage.h).forEach(([px, py], index) => {
      const d = Math.hypot(px - x, py - y);
      if (d < bestDistance) {
        bestDistance = d;
        best = index;
      }
    });
    return best;
  };
  const moveTo = (index: number, x: number, y: number) => {
    points[index] = [
      clamp(x / stage.w, 0.04, 0.96),
      clamp(y / stage.h, 0.08, 0.92),
    ];
    stage.wake();
  };

  onPointer(canvas, {
    down(x, y) {
      const hit = nearest(x, y);
      if (hit < 0) return false;
      dragging = selected = hit;
      stage.wake();
    },
    move(x, y, isDragging) {
      if (isDragging && dragging >= 0) moveTo(dragging, x, y);
      else {
        const hit = nearest(x, y);
        if (hit !== hover) {
          hover = hit;
          canvas.style.cursor = hit >= 0 ? 'grab' : '';
          stage.wake();
        }
      }
    },
    up() {
      dragging = -1;
      stage.wake();
    },
  });
  canvas.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 0.05 : 0.02;
    const [x, y] = points[selected]!;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[event.key];
    if (move) {
      moveTo(selected, (x + move[0]) * stage.w, (y + move[1]) * stage.h);
      event.preventDefault();
    } else if (event.key === 'Enter' || event.key === ' ') {
      selected = (selected + 1) % points.length;
      stage.wake();
      event.preventDefault();
    }
  });
  canvas.addEventListener('focus', () => stage.wake());
  canvas.addEventListener('blur', () => stage.wake());

  const set = stats(root, ['Points', 'Triangles', 'Vertices'] as const);

  choice(
    row(root),
    'Join',
    [
      ['miter', 'Miter'],
      ['bevel', 'Bevel'],
      ['round', 'Round'],
    ] as const,
    join,
    (value) => {
      join = value;
      stage.wake();
    },
  );
  const sliders = row(root, 'lab-controls lab-grid');
  slider(sliders, {
    label: 'Line width',
    min: 8,
    max: 44,
    value: width,
    format: (v) => `${v} px`,
    input: (v) => ((width = v), stage.wake()),
  });
  slider(sliders, {
    label: 'Round join',
    min: 2,
    max: 16,
    value: segments,
    format: (v) => `${v} steps`,
    input: (v) => ((segments = v), stage.wake()),
  });
  const toggles = row(root);
  check(toggles, 'Show triangles', wire, (v) => ((wire = v), stage.wake()));
  check(toggles, 'Texture', textured, (v) => ((textured = v), stage.wake()));
  button(toggles, 'Add point', () => {
    if (points.length >= 7) return;
    const [ax, ay] = points[points.length - 1]!;
    const [bx, by] = points[points.length - 2]!;
    points.push([
      clamp(ax + (ax - bx) * 0.5 + 0.06, 0.05, 0.95),
      clamp(ay - (ay - by) * 0.6, 0.1, 0.9),
    ]);
    selected = points.length - 1;
    stage.wake();
  });
  button(toggles, 'Reset', () => {
    points = DEFAULT_POINTS.map(([x, y]) => [x, y] as [number, number]);
    selected = 1;
    stage.wake();
  });
  function draw(ctx: CanvasRenderingContext2D, w: number, h: number) {
    backdrop(ctx, w, h);
    const pixels = toPixels(w, h);
    const triangles = tessellate(pixels, width, join, segments);
    pattern ??= ctx.createPattern(tile, 'repeat');

    triangles.forEach(([a, b, c]) => {
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.lineTo(c[0], c[1]);
      ctx.closePath();
      // A solid pass first hides hairline seams between neighbours.
      ctx.fillStyle = '#86d7ee';
      ctx.strokeStyle = '#86d7ee';
      ctx.lineWidth = 0.7;
      ctx.fill();
      ctx.stroke();
      if (!textured || !pattern) return;
      // Affine map from texture space (u, v) to this triangle on screen.
      const du1 = b[2] - a[2];
      const dv1 = b[3] - a[3];
      const du2 = c[2] - a[2];
      const dv2 = c[3] - a[3];
      const det = du1 * dv2 - du2 * dv1;
      if (Math.abs(det) < 1e-6) return;
      const m11 = ((b[0] - a[0]) * dv2 - (c[0] - a[0]) * dv1) / det;
      const m12 = ((b[1] - a[1]) * dv2 - (c[1] - a[1]) * dv1) / det;
      const m21 = ((c[0] - a[0]) * du1 - (b[0] - a[0]) * du2) / det;
      const m22 = ((c[1] - a[1]) * du1 - (b[1] - a[1]) * du2) / det;
      ctx.save();
      ctx.clip();
      ctx.transform(
        m11,
        m12,
        m21,
        m22,
        a[0] - m11 * a[2] - m21 * a[3],
        a[1] - m12 * a[2] - m22 * a[3],
      );
      // One texture tile spans one line width in each direction.
      ctx.scale(1 / 32, 1 / 32);
      ctx.fillStyle = pattern;
      const us = [a[2], b[2], c[2]];
      const u0 = Math.floor(Math.min(...us)) * 32;
      const u1 = Math.ceil(Math.max(...us)) * 32;
      ctx.fillRect(u0, 0, Math.max(u1 - u0, 32), 32);
      ctx.restore();
    });

    if (wire) {
      ctx.strokeStyle = 'rgba(8, 17, 21, 0.85)';
      ctx.lineWidth = 1;
      ctx.lineJoin = 'round';
      triangles.forEach(([a, b, c]) => {
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.lineTo(c[0], c[1]);
        ctx.closePath();
        ctx.stroke();
      });
    }

    // Centre line and handles.
    ctx.strokeStyle = wire ? C.bg : 'rgba(8, 17, 21, 0.7)';
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    pixels.forEach(([x, y], index) => {
      if (index) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    const focused = document.activeElement === canvas;
    pixels.forEach(([x, y], index) => {
      const active = index === dragging || index === hover;
      ctx.beginPath();
      ctx.arc(x, y, active ? 8 : 6, 0, Math.PI * 2);
      ctx.fillStyle = C.amber;
      ctx.fill();
      ctx.strokeStyle = C.bg;
      ctx.lineWidth = 2;
      ctx.stroke();
      if (focused && index === selected) {
        ctx.beginPath();
        ctx.arc(x, y, 12, 0, Math.PI * 2);
        ctx.strokeStyle = C.amber;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    });
    label(ctx, 'X / Y / Z POINTS → TRIANGLES + UVs', 12, 18, C.text);
    label(ctx, 'DRAG THE POINTS', w - 12, 18, C.muted, 'right');

    const unique = new Set(
      triangles.flatMap((triangle) =>
        triangle.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`),
      ),
    );
    set('Points', String(points.length));
    set('Triangles', String(triangles.length).padStart(3));
    set('Vertices', String(unique.size).padStart(3));
  }
}
