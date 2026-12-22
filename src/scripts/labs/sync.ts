// Player-data / video synchronization: tracked positions run ahead of the
// video by an unknown number of frames. Detections carry no identity, so each
// candidate delay is scored with a minimum-cost (Hungarian) assignment.
import {
  C,
  announcer,
  backdrop,
  button,
  createStage,
  label,
  reducedMotion,
  row,
  seeded,
  slider,
  stats,
} from './core';

const PLAYERS = 6;
const FPS = 30;
const MAX_DELAY = 30;
const FIELD_FT = 200;
const ALIGNED_FT = 1.6;

/** Minimum-cost assignment for a square cost matrix. Returns column per row. */
export function hungarian(cost: number[][]): number[] {
  const n = cost.length;
  const u = new Array<number>(n + 1).fill(0);
  const v = new Array<number>(n + 1).fill(0);
  const p = new Array<number>(n + 1).fill(0);
  const way = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(n + 1).fill(Infinity);
    const used = new Array<boolean>(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0]!;
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const current = cost[i0 - 1]![j - 1]! - u[i0]! - v[j]!;
        if (current < minv[j]!) {
          minv[j] = current;
          way[j] = j0;
        }
        if (minv[j]! < delta) {
          delta = minv[j]!;
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]!] = u[p[j]!]! + delta;
          v[j] = v[j]! - delta;
        } else minv[j] = minv[j]! - delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0]!;
      p[j0] = p[j1]!;
      j0 = j1;
    } while (j0);
  }
  const assignment = new Array<number>(n).fill(0);
  for (let j = 1; j <= n; j++) assignment[p[j]! - 1] = j - 1;
  return assignment;
}

type Point = [number, number];

interface Clip {
  offset: number;
  track(time: number): Point[];
  detect(time: number): Point[];
  curve: number[];
  best: number;
}

function makeClip(seed: number): Clip {
  const random = seeded(seed);
  const players = Array.from({ length: PLAYERS }, (_, index) => ({
    cx: 0.16 + ((index % 3) + random() * 0.6) * 0.26,
    cy: 0.26 + (Math.floor(index / 3) + random() * 0.5) * 0.36,
    ax: 0.07 + random() * 0.07,
    ay: 0.06 + random() * 0.08,
    wx: 0.55 + random() * 0.6,
    wy: 0.5 + random() * 0.7,
    px: random() * 6.28,
    py: random() * 6.28,
    jitter: random() * 6.28,
  }));
  const order = players.map((_, index) => index).sort(() => random() - 0.5);
  const track = (time: number): Point[] =>
    players.map((q) => [
      q.cx + q.ax * Math.sin(q.wx * time + q.px),
      q.cy + q.ay * Math.cos(q.wy * time + q.py),
    ]);
  // Detections: same players, unlabelled and slightly noisy.
  const detect = (time: number): Point[] => {
    const positions = track(time);
    return order.map((index) => {
      const q = players[index]!;
      const [x, y] = positions[index]!;
      return [
        x + 0.004 * Math.sin(time * 9 + q.jitter),
        y + 0.004 * Math.cos(time * 11 + q.jitter),
      ];
    });
  };
  const offset = 5 + Math.floor(random() * 21);
  const clip: Clip = { offset, track, detect, curve: [], best: 0 };
  for (let delay = 0; delay <= MAX_DELAY; delay++) {
    let total = 0;
    const samples = 24;
    for (let k = 0; k < samples; k++)
      total += residual(clip, k * 0.21, delay).mean;
    clip.curve.push(total / samples);
  }
  clip.best = clip.curve.indexOf(Math.min(...clip.curve));
  return clip;
}

function residual(clip: Clip, time: number, delay: number) {
  const detections = clip.detect(time);
  const tracked = clip.track(time + (clip.offset - delay) / FPS);
  const cost = detections.map(([dx, dy]) =>
    tracked.map(([tx, ty]) => Math.hypot(dx - tx, (dy - ty) * 0.5) * FIELD_FT),
  );
  const assignment = hungarian(cost);
  let sum = 0;
  assignment.forEach((column, rowIndex) => (sum += cost[rowIndex]![column]!));
  return { detections, tracked, assignment, mean: sum / PLAYERS };
}

export default function mount(root: HTMLElement) {
  let seed = 11;
  let clip = makeClip(seed);
  let delay = 0;
  let shown = 0;
  let solving = false;
  let clock = 1;

  const stage = createStage(root, {
    label:
      'Interactive synchronization model. Tracked player positions are aligned to video detections by adjusting a delay.',
    aspect: 0.7,
    minHeight: 270,
    frame(s, _time, dt) {
      const still = reducedMotion();
      if (!still) clock += dt;
      if (solving) {
        const step = Math.max(dt, 1 / 60) * 16;
        shown +=
          Math.sign(clip.best - shown) *
          Math.min(step, Math.abs(clip.best - shown));
        if (Math.abs(clip.best - shown) < 0.01) {
          shown = clip.best;
          solving = false;
          say(`Solved. Delay ${clip.best} frames.`);
        }
        delay = Math.round(shown);
        delayInput.set(delay);
      }
      draw(s.ctx, s.w, s.h);
      return !still || solving;
    },
  });

  const set = stats(root, ['Applied delay', 'Residual', 'Status'] as const);

  const controls = row(root, 'lab-controls lab-grid');
  const delayInput = slider(controls, {
    label: 'Applied delay',
    min: 0,
    max: MAX_DELAY,
    value: delay,
    format: (v) => `${v} frame${v === 1 ? '' : 's'}`,
    input: (v) => {
      delay = v;
      shown = v;
      solving = false;
      stage.wake();
    },
  });
  const buttons = row(root);
  button(
    buttons,
    'Solve ▸',
    () => {
      if (reducedMotion()) {
        delay = shown = clip.best;
        delayInput.set(delay);
        say(`Solved. Delay ${clip.best} frames.`);
      } else {
        shown = delay;
        solving = true;
      }
      stage.wake();
    },
    true,
  );
  button(buttons, 'New clip', () => {
    clip = makeClip(++seed);
    delay = shown = 0;
    solving = false;
    delayInput.set(0);
    stage.wake();
  });
  const say = announcer(root);

  function draw(ctx: CanvasRenderingContext2D, w: number, h: number) {
    backdrop(ctx, w, h);
    const chartH = Math.min(86, h * 0.3);
    const pad = 12;
    const fx = pad;
    const fy = pad;
    const fw = w - pad * 2;
    const fh = h - chartH - pad * 2 - 6;
    const now = residual(clip, clock, solving ? shown : delay);
    const aligned = now.mean < ALIGNED_FT;

    // Playing surface.
    ctx.fillStyle = C.panel;
    ctx.strokeStyle = '#405c66';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(fx, fy, fw, fh, 18);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#2d4852';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(fx + fw / 2, fy);
    ctx.lineTo(fx + fw / 2, fy + fh);
    ctx.moveTo(fx + fw / 2 + fh * 0.16, fy + fh / 2);
    ctx.arc(fx + fw / 2, fy + fh / 2, fh * 0.16, 0, Math.PI * 2);
    ctx.stroke();

    const at = ([x, y]: Point): Point => [fx + x * fw, fy + y * fh];

    // Assignment found by the matcher.
    ctx.strokeStyle = aligned
      ? 'rgba(143, 224, 175, 0.7)'
      : 'rgba(233, 187, 125, 0.75)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    now.assignment.forEach((column, rowIndex) => {
      const [ax, ay] = at(now.detections[rowIndex]!);
      const [bx, by] = at(now.tracked[column]!);
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    });
    ctx.stroke();
    ctx.setLineDash([]);

    // Video detections.
    ctx.strokeStyle = C.amber;
    ctx.lineWidth = 1.5;
    now.detections.forEach((point) => {
      const [x, y] = at(point);
      ctx.strokeRect(x - 7, y - 10, 14, 20);
    });
    // Tracked positions.
    ctx.strokeStyle = aligned ? C.green : C.cyan;
    now.tracked.forEach((point) => {
      const [x, y] = at(point);
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.moveTo(x - 9, y);
      ctx.lineTo(x + 9, y);
      ctx.moveTo(x, y - 9);
      ctx.lineTo(x, y + 9);
      ctx.stroke();
    });
    label(ctx, '□ VIDEO DETECTIONS', fx + 10, fy + fh - 9, C.amber);
    label(
      ctx,
      '+ TRACKED POSITIONS',
      fx + fw - 10,
      fy + fh - 9,
      C.cyan,
      'right',
    );

    // Cost of every candidate delay.
    const cx = pad + 26;
    const cy = h - chartH;
    const cw = w - cx - pad;
    const ch = chartH - 24;
    const peak = Math.max(...clip.curve);
    ctx.strokeStyle = '#29404a';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx, cy + ch);
    ctx.lineTo(cx + cw, cy + ch);
    ctx.stroke();
    ctx.strokeStyle = C.text;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    clip.curve.forEach((value, index) => {
      const x = cx + (index / MAX_DELAY) * cw;
      const y = cy + ch - (value / peak) * (ch - 4);
      if (index) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
    ctx.stroke();
    const position = solving ? shown : delay;
    const mx = cx + (position / MAX_DELAY) * cw;
    const value = clip.curve[Math.round(position)]!;
    const my = cy + ch - (value / peak) * (ch - 4);
    ctx.strokeStyle = aligned ? C.green : C.cyan;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(mx, cy);
    ctx.lineTo(mx, cy + ch);
    ctx.stroke();
    ctx.fillStyle = aligned ? C.green : C.cyan;
    ctx.beginPath();
    ctx.arc(mx, my, 4, 0, Math.PI * 2);
    ctx.fill();
    label(ctx, 'COST', pad, cy + 9, C.muted);
    label(ctx, '0', cx, cy + ch + 13, C.muted);
    label(ctx, 'DELAY (FRAMES)', cx + cw / 2, cy + ch + 13, C.muted, 'center');
    label(ctx, String(MAX_DELAY), cx + cw, cy + ch + 13, C.muted, 'right');

    set('Applied delay', `${String(Math.round(position)).padStart(2)} frames`);
    set('Residual', `${now.mean.toFixed(1).padStart(4)} ft`);
    set(
      'Status',
      aligned ? 'ALIGNED' : 'OUT OF SYNC',
      aligned ? 'good' : 'warn',
    );
  }
}
