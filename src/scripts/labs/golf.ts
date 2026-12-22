// Putting green: an operator's click is cast as a ray into a terrain mesh, and
// the rings and distance line are draped over the surface it hits.
import {
  C,
  backdrop,
  choice,
  clamp,
  createStage,
  label,
  onPointer,
  row,
  slider,
  stats,
} from './core';

// The green is measured in feet. Height is exaggerated on screen only.
const SIZE_X = 90;
const SIZE_Y = 60;
const CELL = 3;
const COLS = SIZE_X / CELL;
const ROWS = SIZE_Y / CELL;
const EXAGGERATION = 3;
const ELEVATION = (34 * Math.PI) / 180;
const HOLE: [number, number] = [62, 34];

function height(x: number, y: number) {
  return (
    2.1 * Math.exp(-((x - 24) ** 2 + (y - 40) ** 2) / 320) -
    1.5 * Math.exp(-((x - 66) ** 2 + (y - 16) ** 2) / 260) +
    0.9 * Math.exp(-((x - 78) ** 2 + (y - 48) ** 2) / 200) +
    0.3 * Math.sin(x * 0.11) * Math.cos(y * 0.13) +
    0.012 * x
  );
}

export default function mount(root: HTMLElement) {
  let azimuth = (-24 * Math.PI) / 180;
  let radius = 9;
  let drape = true;
  let ball: [number, number] = [26, 18];
  let hover: [number, number] | null = null;
  let scale = 1;
  let originX = 0;
  let originY = 0;

  // Orthographic camera: rotate about the green's centre, then tilt.
  const rotate = (x: number, y: number): [number, number] => {
    const dx = x - SIZE_X / 2;
    const dy = y - SIZE_Y / 2;
    return [
      dx * Math.cos(azimuth) - dy * Math.sin(azimuth),
      dx * Math.sin(azimuth) + dy * Math.cos(azimuth),
    ];
  };
  const project = (x: number, y: number, z: number): [number, number] => {
    const [xr, yr] = rotate(x, y);
    return [
      originX + xr * scale,
      originY -
        (yr * Math.sin(ELEVATION) + z * EXAGGERATION * Math.cos(ELEVATION)) *
          scale,
    ];
  };

  /** Cast the view ray through a screen pixel and intersect the terrain. */
  const pick = (sx: number, sy: number): [number, number] | null => {
    const xr = (sx - originX) / scale;
    const q = (originY - sy) / scale;
    const world = (yr: number): [number, number] => [
      SIZE_X / 2 + xr * Math.cos(azimuth) + yr * Math.sin(azimuth),
      SIZE_Y / 2 - xr * Math.sin(azimuth) + yr * Math.cos(azimuth),
    ];
    const gap = (yr: number) => {
      const [x, y] = world(yr);
      const rayZ =
        (q - yr * Math.sin(ELEVATION)) / (EXAGGERATION * Math.cos(ELEVATION));
      return rayZ - height(x, y);
    };
    const reach = Math.hypot(SIZE_X, SIZE_Y) / 2;
    let near = -reach;
    if (gap(near) < 0) return null;
    for (let step = 1; step <= 160; step++) {
      const far = -reach + (2 * reach * step) / 160;
      if (gap(far) <= 0) {
        // Refine the crossing between the last two samples.
        let lo = near;
        let hi = far;
        for (let i = 0; i < 18; i++) {
          const mid = (lo + hi) / 2;
          if (gap(mid) > 0) lo = mid;
          else hi = mid;
        }
        const [x, y] = world(hi);
        return x >= 0 && x <= SIZE_X && y >= 0 && y <= SIZE_Y ? [x, y] : null;
      }
      near = far;
    }
    return null;
  };

  const stage = createStage(root, {
    label:
      'Interactive putting green. Click the terrain to place the ball; rings around the hole and the distance line follow the surface. Arrow keys move the ball.',
    aspect: 0.62,
    minHeight: 250,
    frame(s) {
      draw(s.ctx, s.w, s.h);
      return false;
    },
  });
  const canvas = stage.canvas;
  canvas.tabIndex = 0;
  canvas.classList.add('lab-focusable');
  canvas.style.cursor = 'crosshair';

  const place = (x: number, y: number) => {
    const hit = pick(x, y);
    if (hit) ball = hit;
    stage.wake();
  };
  onPointer(canvas, {
    down(x, y) {
      place(x, y);
    },
    move(x, y, dragging) {
      if (dragging) place(x, y);
      else {
        hover = pick(x, y);
        stage.wake();
      }
    },
  });
  canvas.addEventListener('pointerleave', () => {
    hover = null;
    stage.wake();
  });
  canvas.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 6 : 2;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const move = moves[event.key];
    if (!move) return;
    ball = [
      clamp(ball[0] + move[0], 0, SIZE_X),
      clamp(ball[1] + move[1], 0, SIZE_Y),
    ];
    stage.wake();
    event.preventDefault();
  });

  const set = stats(root, ['Distance', 'Elevation', 'Ball position'] as const);

  choice(
    row(root),
    'Overlay',
    [
      ['drape', 'Follow terrain'],
      ['flat', 'Flat plane'],
    ] as const,
    'drape',
    (value) => {
      drape = value === 'drape';
      stage.wake();
    },
  );
  const sliders = row(root, 'lab-controls lab-grid');
  slider(sliders, {
    label: 'Ring spacing',
    min: 3,
    max: 15,
    value: radius,
    format: (v) => `${v} ft`,
    input: (v) => ((radius = v), stage.wake()),
  });
  slider(sliders, {
    label: 'Camera angle',
    min: -70,
    max: 70,
    step: 2,
    value: -24,
    format: (v) => `${v}°`,
    input: (v) => ((azimuth = (v * Math.PI) / 180), stage.wake()),
  });
  function draw(ctx: CanvasRenderingContext2D, w: number, h: number) {
    backdrop(ctx, w, h);
    // Fit the rotated green to the canvas.
    const span =
      Math.abs(SIZE_X * Math.cos(azimuth)) +
      Math.abs(SIZE_Y * Math.sin(azimuth));
    const depth =
      Math.abs(SIZE_X * Math.sin(azimuth)) +
      Math.abs(SIZE_Y * Math.cos(azimuth));
    scale = Math.min(
      (w - 28) / span,
      (h - 54) / (depth * Math.sin(ELEVATION) + 8 * Math.cos(ELEVATION)),
    );
    originX = w / 2;
    originY = h / 2 + 12;

    // Mesh, far cells first.
    const cells: { depth: number; i: number; j: number }[] = [];
    for (let j = 0; j < ROWS; j++)
      for (let i = 0; i < COLS; i++)
        cells.push({
          depth: rotate((i + 0.5) * CELL, (j + 0.5) * CELL)[1],
          i,
          j,
        });
    cells.sort((a, b) => b.depth - a.depth);
    ctx.lineWidth = 0.6;
    cells.forEach(({ i, j }) => {
      const x0 = i * CELL;
      const y0 = j * CELL;
      const corners: [number, number][] = [
        [x0, y0],
        [x0 + CELL, y0],
        [x0 + CELL, y0 + CELL],
        [x0, y0 + CELL],
      ];
      // Shade by slope toward a fixed light.
      const sx = height(x0 + CELL, y0) - height(x0, y0);
      const sy = height(x0, y0 + CELL) - height(x0, y0);
      const light = clamp(0.5 - sx * 0.55 - sy * 0.4, 0, 1);
      ctx.fillStyle = `rgb(${14 + light * 22}, ${44 + light * 62}, ${50 + light * 48})`;
      ctx.strokeStyle = 'rgba(134, 215, 238, 0.16)';
      ctx.beginPath();
      corners.forEach(([x, y], index) => {
        const [px, py] = project(x, y, height(x, y));
        if (index) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    });

    const holeZ = height(HOLE[0], HOLE[1]);
    const surface = (x: number, y: number) =>
      drape ? height(x, y) + 0.04 : holeZ;

    // Distance rings around the hole.
    for (let ring = 1; ring <= 3; ring++) {
      const r = radius * ring;
      ctx.lineWidth = ring === 1 ? 2 : 1.4;
      for (let k = 0; k < 96; k++) {
        const a0 = (k / 96) * Math.PI * 2;
        const a1 = ((k + 1) / 96) * Math.PI * 2;
        const x0 = HOLE[0] + Math.cos(a0) * r;
        const y0 = HOLE[1] + Math.sin(a0) * r;
        const x1 = HOLE[0] + Math.cos(a1) * r;
        const y1 = HOLE[1] + Math.sin(a1) * r;
        if (x0 < 0 || x0 > SIZE_X || y0 < 0 || y0 > SIZE_Y) continue;
        // A flat ring disappears wherever the ground rises above it.
        const buried = !drape && holeZ < height(x0, y0) - 0.08;
        ctx.strokeStyle = buried ? 'rgba(134, 215, 238, 0.22)' : C.cyan;
        const [ax, ay] = project(x0, y0, surface(x0, y0));
        const [bx, by] = project(x1, y1, surface(x1, y1));
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
    }

    // Ball-to-hole line, measured along the real (unexaggerated) surface.
    let along = 0;
    ctx.strokeStyle = C.amber;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    let previous: [number, number, number] | null = null;
    for (let k = 0; k <= 48; k++) {
      const x = ball[0] + ((HOLE[0] - ball[0]) * k) / 48;
      const y = ball[1] + ((HOLE[1] - ball[1]) * k) / 48;
      const z = height(x, y);
      if (previous)
        along += Math.hypot(x - previous[0], y - previous[1], z - previous[2]);
      previous = [x, y, z];
      const [px, py] = project(x, y, surface(x, y));
      if (k) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Hole and flag.
    const [hx, hy] = project(HOLE[0], HOLE[1], holeZ);
    const [fx, fy] = project(HOLE[0], HOLE[1], holeZ + 3.2);
    ctx.fillStyle = '#04090b';
    ctx.beginPath();
    ctx.ellipse(hx, hy, 4.5, 2.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = C.bright;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(fx, fy);
    ctx.stroke();
    ctx.fillStyle = C.red;
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(fx + 12, fy + 4);
    ctx.lineTo(fx, fy + 8);
    ctx.fill();

    if (hover) {
      const [px, py] = project(hover[0], hover[1], height(hover[0], hover[1]));
      ctx.strokeStyle = C.bright;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(px, py, 7, 3.6, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Ball.
    const ballZ = height(ball[0], ball[1]);
    const [bx, by] = project(ball[0], ball[1], ballZ);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.ellipse(bx + 2, by + 1.5, 5, 2.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f4f7f8';
    ctx.beginPath();
    ctx.arc(bx, by - 3, 4, 0, Math.PI * 2);
    ctx.fill();
    if (document.activeElement === canvas) {
      ctx.strokeStyle = C.amber;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(bx, by - 3, 9, 0, Math.PI * 2);
      ctx.stroke();
    }

    label(ctx, 'CLICK THE GREEN TO PLACE THE BALL', 12, 18, C.text);
    label(ctx, `HEIGHT ×${EXAGGERATION}`, w - 12, 18, C.muted, 'right');
    if (!drape)
      label(
        ctx,
        'FLAT PLANE: RINGS CUT THROUGH THE SLOPES',
        12,
        h - 10,
        C.amber,
      );

    const rise = holeZ - ballZ;
    set('Distance', `${along.toFixed(1).padStart(4)} ft`);
    set(
      'Elevation',
      `${Math.abs(rise * 12)
        .toFixed(0)
        .padStart(2)} in ${rise >= 0 ? 'up' : 'down'}`,
    );
    set(
      'Ball position',
      `${ball[0].toFixed(0).padStart(2)}, ${ball[1].toFixed(0).padStart(2)} ft`,
    );
  }

  canvas.addEventListener('focus', () => stage.wake());
  canvas.addEventListener('blur', () => stage.wake());
}
