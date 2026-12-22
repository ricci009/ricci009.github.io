// Sketch recognition: draw a stroke and a small recognizer scores it against
// candidate shapes, then animates the freehand mark into the best clean fit.
import {
  C,
  announcer,
  backdrop,
  button,
  clamp,
  createStage,
  easeInOut,
  label,
  lerp,
  onPointer,
  reducedMotion,
  row,
  seeded,
} from './core';

type P = [number, number];
const N = 72;
const MORPH = 0.7;

const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function pathLength(points: P[], closed = false) {
  let total = 0;
  for (let i = 1; i < points.length; i++)
    total += dist(points[i - 1]!, points[i]!);
  if (closed && points.length > 1)
    total += dist(points[points.length - 1]!, points[0]!);
  return total;
}

/** n points spaced evenly along a path. */
function resample(points: P[], n: number, closed = false): P[] {
  const source = closed ? [...points, points[0]!] : points;
  const total = pathLength(source);
  if (!total) return Array.from({ length: n }, () => source[0]!);
  const step = total / (closed ? n : n - 1);
  const out: P[] = [source[0]!];
  let carried = 0;
  for (let i = 1; i < source.length && out.length < n; i++) {
    let a = source[i - 1]!;
    const b = source[i]!;
    let segment = dist(a, b);
    while (carried + segment >= step && out.length < n) {
      const t = (step - carried) / segment;
      a = [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
      out.push(a);
      segment = dist(a, b);
      carried = 0;
    }
    carried += segment;
  }
  while (out.length < n) out.push(source[source.length - 1]!);
  return out;
}

function distanceToSegment(p: P, a: P, b: P) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length
    ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length, 0, 1)
    : 0;
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
}

/** Ramer–Douglas–Peucker: indices of the points that survive simplification. */
function simplify(points: P[], epsilon: number): number[] {
  const keep = new Set<number>([0, points.length - 1]);
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let worst = 0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = distanceToSegment(points[i]!, points[first]!, points[last]!);
      if (d > worst) {
        worst = d;
        index = i;
      }
    }
    if (index >= 0 && worst > epsilon) {
      keep.add(index);
      stack.push([first, index], [index, last]);
    }
  }
  return [...keep].sort((a, b) => a - b);
}

/** Mean distance from the stroke to an outline, as a fraction of its size. */
function fitError(stroke: P[], outline: P[], closed: boolean, size: number) {
  let total = 0;
  const count = closed ? outline.length : outline.length - 1;
  for (const point of stroke) {
    let best = Infinity;
    for (let i = 0; i < count; i++)
      best = Math.min(
        best,
        distanceToSegment(
          point,
          outline[i]!,
          outline[(i + 1) % outline.length]!,
        ),
      );
    total += best;
  }
  return total / stroke.length / size;
}

interface Shape {
  name: string;
  score: number;
  closed: boolean;
  /** Clean geometry as a polyline (closed shapes omit the repeated start). */
  outline: P[];
  corners: P[];
  detail: string;
}

function recognize(raw: P[]): Shape[] {
  const stroke = resample(raw, N);
  const xs = stroke.map((p) => p[0]);
  const ys = stroke.map((p) => p[1]);
  const size = Math.hypot(
    Math.max(...xs) - Math.min(...xs),
    Math.max(...ys) - Math.min(...ys),
  );
  const length = pathLength(stroke);
  const gap = dist(stroke[0]!, stroke[N - 1]!);
  const closed = gap < Math.max(0.16 * length, 0.001) && length > size * 1.6;
  const centre: P = [
    xs.reduce((a, b) => a + b, 0) / N,
    ys.reduce((a, b) => a + b, 0) / N,
  ];
  const score = (outline: P[], isClosed: boolean, penalty = 0) =>
    clamp(
      1 - fitError(stroke, outline, isClosed, size) * 11 - penalty,
      0.02,
      0.99,
    );
  const shapes: Shape[] = [];
  const epsilon = size * 0.065;

  // Open strokes -------------------------------------------------------------
  const openCorners = simplify(stroke, epsilon).map((i) => stroke[i]!);
  const turns = openCorners.slice(1, -1).map((corner, i) => {
    const a = openCorners[i]!;
    const b = openCorners[i + 2]!;
    const angle =
      Math.atan2(b[1] - corner[1], b[0] - corner[0]) -
      Math.atan2(corner[1] - a[1], corner[0] - a[0]);
    return Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle)));
  });
  const sharpest = Math.max(0, ...turns);
  const line: P[] = [stroke[0]!, stroke[N - 1]!];
  shapes.push({
    name: 'Line',
    closed: false,
    outline: line,
    corners: [],
    score: closed ? 0.02 : score(line, false),
    detail: '1 edge / 2 endpoints',
  });
  const segments = openCorners.length - 1;
  shapes.push({
    name: 'Polyline',
    closed: false,
    outline: openCorners,
    corners: openCorners.slice(1, -1),
    score:
      closed || segments < 2
        ? 0.02
        : score(
            openCorners,
            false,
            0.03 * segments + (sharpest < 0.9 ? 0.3 : 0),
          ),
    detail: `${segments} edges / ${Math.max(segments - 1, 0)} corners`,
  });
  // Smooth curve: average neighbours, keeping the endpoints.
  let curve = stroke;
  for (let pass = 0; pass < 6; pass++)
    curve = curve.map((point, i) => {
      const a = curve[closed ? (i + N - 1) % N : Math.max(i - 1, 0)]!;
      const b = curve[closed ? (i + 1) % N : Math.min(i + 1, N - 1)]!;
      return !closed && (i === 0 || i === N - 1)
        ? point
        : [(a[0] + point[0] * 2 + b[0]) / 4, (a[1] + point[1] * 2 + b[1]) / 4];
    });
  shapes.push({
    name: 'Curve',
    closed,
    outline: curve,
    corners: [],
    score: closed ? 0.3 : sharpest < 0.9 && segments > 1 ? 0.78 : 0.34,
    detail: 'Smooth curve segments',
  });

  // Closed strokes -----------------------------------------------------------
  // Start the loop at its most extreme point so a corner is never split.
  let start = 0;
  stroke.forEach((point, i) => {
    if (dist(point, centre) > dist(stroke[start]!, centre)) start = i;
  });
  const loop = [...stroke.slice(start), ...stroke.slice(0, start)];
  const ringCorners = simplify([...loop, loop[0]!], epsilon)
    .slice(0, -1)
    .map((i) => loop[i]!);

  shapes.push({
    name: 'Triangle',
    closed: true,
    outline: ringCorners,
    corners: ringCorners,
    score: closed && ringCorners.length === 3 ? score(ringCorners, true) : 0.02,
    detail: '3 edges / 3 corners',
  });

  // Rectangle: orient along the longest simplified edge, then take the box.
  let theta = 0;
  let longest = 0;
  ringCorners.forEach((corner, i) => {
    const next = ringCorners[(i + 1) % ringCorners.length]!;
    const edge = dist(corner, next);
    if (edge > longest) {
      longest = edge;
      theta = Math.atan2(next[1] - corner[1], next[0] - corner[0]);
    }
  });
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const local = stroke.map(([x, y]): P => [
    (x - centre[0]) * cos + (y - centre[1]) * sin,
    -(x - centre[0]) * sin + (y - centre[1]) * cos,
  ]);
  const lx = local.map((p) => p[0]);
  const ly = local.map((p) => p[1]);
  const box: P[] = [
    [Math.min(...lx), Math.min(...ly)],
    [Math.max(...lx), Math.min(...ly)],
    [Math.max(...lx), Math.max(...ly)],
    [Math.min(...lx), Math.max(...ly)],
  ];
  const rectangle = box.map(([x, y]): P => [
    centre[0] + x * cos - y * sin,
    centre[1] + x * sin + y * cos,
  ]);
  shapes.push({
    name: 'Rectangle',
    closed: true,
    outline: rectangle,
    corners: rectangle,
    score: closed ? score(rectangle, true) : 0.02,
    detail: '4 edges / 4 corners',
  });

  // Circle and ellipse from the stroke's second moments.
  const radius =
    stroke.reduce((sum, point) => sum + dist(point, centre), 0) / N;
  const circle = Array.from({ length: N }, (_, i): P => {
    const a = (i / N) * Math.PI * 2;
    return [centre[0] + Math.cos(a) * radius, centre[1] + Math.sin(a) * radius];
  });
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  stroke.forEach(([x, y]) => {
    sxx += (x - centre[0]) ** 2;
    syy += (y - centre[1]) ** 2;
    sxy += (x - centre[0]) * (y - centre[1]);
  });
  sxx /= N;
  syy /= N;
  sxy /= N;
  const tilt = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const spread = Math.hypot((sxx - syy) / 2, sxy);
  const major = Math.sqrt(2 * ((sxx + syy) / 2 + spread));
  const minor = Math.sqrt(2 * Math.max((sxx + syy) / 2 - spread, 1e-6));
  const ellipse = Array.from({ length: N }, (_, i): P => {
    const a = (i / N) * Math.PI * 2;
    const x = Math.cos(a) * major;
    const y = Math.sin(a) * minor;
    return [
      centre[0] + x * Math.cos(tilt) - y * Math.sin(tilt),
      centre[1] + x * Math.sin(tilt) + y * Math.cos(tilt),
    ];
  });
  const round = minor / major;
  shapes.push({
    name: 'Circle',
    closed: true,
    outline: circle,
    corners: [],
    score: closed ? score(circle, true) : 0.02,
    detail: 'Continuous closed curve',
  });
  shapes.push({
    name: 'Ellipse',
    closed: true,
    outline: ellipse,
    corners: [],
    score: closed ? score(ellipse, true, round > 0.82 ? 0.08 : 0) : 0.02,
    detail: 'Continuous closed curve',
  });
  return shapes.sort((a, b) => b.score - a.score);
}

/** Sample the clean shape so its points line up with the stroke's. */
function align(stroke: P[], shape: Shape): P[] {
  const target = resample(shape.outline, N, shape.closed);
  if (!shape.closed) return target;
  let best = target;
  let bestCost = Infinity;
  for (const direction of [target, [...target].reverse()])
    for (let shift = 0; shift < N; shift += 2) {
      let cost = 0;
      for (let i = 0; i < N; i += 3)
        cost += dist(stroke[i]!, direction[(i + shift) % N]!) ** 2;
      if (cost < bestCost) {
        bestCost = cost;
        best = direction.map((_, i) => direction[(i + shift) % N]!);
      }
    }
  return best;
}

const EXAMPLES = [
  'Line',
  'Zigzag',
  'Triangle',
  'Rectangle',
  'Circle',
  'Ellipse',
] as const;
type Example = (typeof EXAMPLES)[number];

/** A deliberately wobbly hand-drawn version of each example. */
function example(kind: Example, w: number, h: number, seed: number): P[] {
  const random = seeded(seed);
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) * 0.3;
  const corners: Record<Exclude<Example, 'Circle' | 'Ellipse'>, P[]> = {
    Line: [
      [cx - r * 1.5, cy + r * 0.5],
      [cx + r * 1.5, cy - r * 0.6],
    ],
    Zigzag: [
      [cx - r * 1.6, cy + r * 0.7],
      [cx - r * 0.5, cy - r * 0.7],
      [cx + r * 0.5, cy + r * 0.6],
      [cx + r * 1.6, cy - r * 0.6],
    ],
    Triangle: [
      [cx, cy - r],
      [cx + r * 1.15, cy + r * 0.85],
      [cx - r * 1.15, cy + r * 0.8],
      [cx + r * 0.04, cy - r * 0.96],
    ],
    Rectangle: [
      [cx - r * 1.4, cy - r * 0.8],
      [cx + r * 1.4, cy - r * 0.86],
      [cx + r * 1.36, cy + r * 0.82],
      [cx - r * 1.42, cy + r * 0.78],
      [cx - r * 1.37, cy - r * 0.76],
    ],
  };
  let ideal: P[];
  if (kind === 'Circle' || kind === 'Ellipse') {
    const rx = kind === 'Circle' ? r : r * 1.6;
    const ry = kind === 'Circle' ? r : r * 0.75;
    ideal = Array.from({ length: 60 }, (_, i): P => {
      const a = -1.2 + (i / 59) * Math.PI * 2.03;
      return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry];
    });
  } else ideal = resample(corners[kind], 60);
  const phase = random() * 6.28;
  return ideal.map(([x, y], i) => [
    x + Math.sin(i * 0.5 + phase) * r * 0.035 + (random() - 0.5) * r * 0.03,
    y + Math.cos(i * 0.37 + phase) * r * 0.035 + (random() - 0.5) * r * 0.03,
  ]);
}

export default function mount(root: HTMLElement) {
  let raw: P[] = [];
  let pending: P[] = [];
  let mode: 'idle' | 'drawing' | 'demo' | 'morph' | 'done' = 'idle';
  let stroke: P[] = [];
  let target: P[] = [];
  let ranked: Shape[] = [];
  let progress = 0;
  let autoplayed = false;
  let seed = 3;

  const stage = createStage(root, {
    label:
      'Sketch recognition canvas. Draw a line, zigzag, triangle, rectangle, circle or ellipse and it is recognized and cleaned up. The example buttons below draw one for you.',
    aspect: 0.6,
    minHeight: 240,
    capture: true,
    frame(s, _time, dt) {
      if (!autoplayed) {
        autoplayed = true;
        play('Rectangle');
      }
      if (mode === 'demo') {
        const count = Math.max(2, Math.ceil(pending.length * dt * 1.8));
        raw.push(...pending.splice(0, count));
        if (!pending.length) finish();
      } else if (mode === 'morph') {
        progress = Math.min(1, progress + dt / MORPH);
        if (progress >= 1) mode = 'done';
      }
      draw(s.ctx, s.w, s.h);
      return mode === 'demo' || mode === 'morph';
    },
  });
  const canvas = stage.canvas;
  canvas.style.cursor = 'crosshair';

  function finish() {
    if (raw.length < 3 || pathLength(raw) < 24) {
      clear();
      return;
    }
    ranked = recognize(raw);
    const best = ranked[0]!;
    stroke = resample(raw, N);
    target = align(stroke, best);
    progress = reducedMotion() ? 1 : 0;
    mode = reducedMotion() ? 'done' : 'morph';
    showBars();
    say(
      `Recognized ${best.name.toLowerCase()}, ${Math.round(best.score * 100)} percent confidence.`,
    );
    stage.wake();
  }

  function clear() {
    raw = [];
    pending = [];
    ranked = [];
    mode = 'idle';
    showBars();
    stage.wake();
  }

  function play(kind: Example) {
    raw = [];
    ranked = [];
    showBars();
    const points = example(kind, stage.w || 480, stage.h || 280, ++seed);
    if (reducedMotion()) {
      raw = points;
      finish();
    } else {
      pending = points;
      mode = 'demo';
    }
    stage.wake();
  }

  onPointer(canvas, {
    down(x, y) {
      raw = [[x, y]];
      pending = [];
      ranked = [];
      mode = 'drawing';
      showBars();
      stage.wake();
    },
    move(x, y, dragging) {
      if (!dragging || mode !== 'drawing') return;
      const last = raw[raw.length - 1]!;
      if (dist(last, [x, y]) > 2) raw.push([x, y]);
      stage.wake();
    },
    up() {
      if (mode === 'drawing') finish();
    },
  });

  const examples = row(root);
  const caption = document.createElement('span');
  caption.className = 'lab-choice-label';
  caption.textContent = 'Draw your own, or try';
  examples.append(caption);
  EXAMPLES.forEach((kind) => button(examples, kind, () => play(kind)));
  button(examples, 'Clear', clear);

  const bars = document.createElement('ol');
  bars.className = 'lab-bars';
  bars.setAttribute('aria-label', 'Candidate shapes by confidence');
  root.append(bars);
  const say = announcer(root);

  function showBars() {
    // Always four rows, so the page does not move as results come and go.
    bars.replaceChildren(
      ...Array.from({ length: 4 }, (_, index) => {
        const shape = ranked[index];
        const percent = shape ? Math.round(shape.score * 100) : 0;
        const item = document.createElement('li');
        if (shape && index === 0) item.className = 'best';
        const name = document.createElement('span');
        name.textContent = shape ? shape.name : '—';
        const track = document.createElement('i');
        const fill = document.createElement('b');
        fill.style.width = `${percent}%`;
        track.append(fill);
        const value = document.createElement('span');
        value.textContent = shape ? `${percent}%` : '';
        item.append(name, track, value);
        return item;
      }),
    );
  }

  function polyline(
    ctx: CanvasRenderingContext2D,
    points: P[],
    closed = false,
  ) {
    ctx.beginPath();
    points.forEach(([x, y], index) => {
      if (index) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
    if (closed) ctx.closePath();
    ctx.stroke();
  }

  function draw(ctx: CanvasRenderingContext2D, w: number, h: number) {
    backdrop(ctx, w, h);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const best = ranked[0];
    if (mode === 'idle') {
      ctx.font = '12px Consolas, "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = C.text;
      ctx.fillText('DRAW A SHAPE HERE', w / 2, h / 2);
      label(
        ctx,
        'line · zigzag · triangle · rectangle · circle · ellipse',
        w / 2,
        h / 2 + 20,
        C.muted,
        'center',
      );
    } else if (mode === 'drawing' || mode === 'demo') {
      ctx.strokeStyle = '#c3cad3';
      ctx.lineWidth = 2.4;
      polyline(ctx, raw);
      label(ctx, 'FREEHAND INPUT', 12, 18, C.text);
    } else if (best) {
      const t = easeInOut(progress);
      // The original stroke stays behind as a ghost.
      ctx.strokeStyle = `rgba(162, 170, 183, ${lerp(0.9, 0.22, t)})`;
      ctx.lineWidth = 2;
      polyline(ctx, raw);
      const current = stroke.map(([x, y], i): P => [
        lerp(x, target[i]![0], t),
        lerp(y, target[i]![1], t),
      ]);
      ctx.strokeStyle = C.cyan;
      ctx.globalAlpha = lerp(0.35, 1, t);
      ctx.lineWidth = 3;
      // Once settled, draw the exact geometry rather than the samples.
      polyline(ctx, progress >= 1 ? best.outline : current, best.closed);
      ctx.globalAlpha = 1;
      if (progress >= 1) {
        best.corners.forEach(([x, y]) => {
          ctx.beginPath();
          ctx.arc(x, y, 5, 0, Math.PI * 2);
          ctx.fillStyle = C.amber;
          ctx.fill();
          ctx.strokeStyle = C.bg;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        });
        if (!best.closed)
          [best.outline[0]!, best.outline[best.outline.length - 1]!].forEach(
            ([x, y]) => {
              ctx.beginPath();
              ctx.arc(x, y, 4.5, 0, Math.PI * 2);
              ctx.fillStyle = C.bg;
              ctx.fill();
              ctx.strokeStyle = C.bright;
              ctx.lineWidth = 2;
              ctx.stroke();
            },
          );
      }
      label(
        ctx,
        `${best.name.toUpperCase()} · ${Math.round(best.score * 100)}%`,
        12,
        18,
        C.cyan,
      );
      label(ctx, best.detail.toUpperCase(), w - 12, 18, C.muted, 'right');
      label(ctx, 'DRAW AGAIN TO REPLACE', 12, h - 10, C.muted);
    }
    ctx.lineCap = 'butt';
  }

  showBars();
}
