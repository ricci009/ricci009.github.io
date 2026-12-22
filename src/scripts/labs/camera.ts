// Camera identification: three procedural camera feeds and a delayed, degraded
// program feed. Every tick each frame is reduced to a 63-bit DCT fingerprint
// and the program fingerprint is matched to the nearest camera.
import {
  C,
  backdrop,
  choice,
  createStage,
  label,
  reducedMotion,
  row,
  seeded,
  slider,
  stats,
} from './core';

const FEED_W = 96;
const FEED_H = 54;
const SAMPLE = 32;
const TICK = 0.1;
const HISTORY = 5;
const CONFIRM = 3;
const BITS = 63;

type Scene = (ctx: CanvasRenderingContext2D, t: number) => void;

const players = (
  ctx: CanvasRenderingContext2D,
  t: number,
  count: number,
  size: number,
  seed: number,
) => {
  for (let i = 0; i < count; i++) {
    const phase = seed + i * 1.7;
    const x = FEED_W * (0.5 + 0.36 * Math.sin(t * 0.5 + phase));
    const y = FEED_H * (0.56 + 0.22 * Math.cos(t * 0.37 + phase * 1.3));
    ctx.fillStyle = i % 2 ? '#e8eef0' : '#27323a';
    ctx.fillRect(x - size / 2, y - size, size, size * 2);
  }
};

const scenes: Scene[] = [
  // Wide game camera: the whole court from the side.
  (ctx, t) => {
    const pan = Math.sin(t * 0.25) * 6;
    ctx.fillStyle = '#1d2a33';
    ctx.fillRect(0, 0, FEED_W, FEED_H);
    ctx.fillStyle = '#b98f5a';
    ctx.beginPath();
    ctx.moveTo(14 + pan, 20);
    ctx.lineTo(82 + pan, 20);
    ctx.lineTo(96 + pan, 50);
    ctx.lineTo(0 + pan, 50);
    ctx.fill();
    ctx.strokeStyle = '#f2e6d0';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(48 + pan, 20);
    ctx.lineTo(48 + pan, 50);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(48 + pan, 35, 9, 4, 0, 0, Math.PI * 2);
    ctx.stroke();
    players(ctx, t, 6, 3, 0.4);
  },
  // Tight camera: the paint and the basket fill the frame.
  (ctx, t) => {
    const push = 1 + Math.sin(t * 0.3) * 0.05;
    ctx.fillStyle = '#c79a63';
    ctx.fillRect(0, 0, FEED_W, FEED_H);
    ctx.fillStyle = '#2b5c8a';
    ctx.fillRect(48 - 20 * push, 12, 40 * push, 42);
    ctx.strokeStyle = '#f4ead6';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(48, 12, 20 * push, 0, Math.PI);
    ctx.stroke();
    ctx.fillStyle = '#10161b';
    ctx.fillRect(0, 0, FEED_W, 7);
    ctx.fillStyle = '#f08a3c';
    ctx.fillRect(43, 7, 10, 2);
    players(ctx, t, 3, 7, 2.1);
  },
  // Baseline camera: looking down the court from behind the basket.
  (ctx, t) => {
    const sway = Math.sin(t * 0.2) * 4;
    ctx.fillStyle = '#0e141a';
    ctx.fillRect(0, 0, FEED_W, FEED_H);
    ctx.fillStyle = '#a57c4b';
    ctx.beginPath();
    ctx.moveTo(34 + sway, 16);
    ctx.lineTo(62 + sway, 16);
    ctx.lineTo(96, 54);
    ctx.lineTo(0, 54);
    ctx.fill();
    ctx.fillStyle = '#e9eef0';
    ctx.fillRect(38 + sway, 4, 20, 12);
    ctx.fillStyle = '#0e141a';
    ctx.fillRect(44 + sway, 8, 8, 6);
    ctx.strokeStyle = '#efe2c8';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(48 + sway, 16);
    ctx.lineTo(48, 54);
    ctx.stroke();
    players(ctx, t, 4, 4, 4.6);
  },
];

// Separable 32-point DCT-II, keeping the lowest 8×8 block.
const COS = new Float32Array(8 * SAMPLE);
for (let k = 0; k < 8; k++)
  for (let n = 0; n < SAMPLE; n++)
    COS[k * SAMPLE + n] = Math.cos(((2 * n + 1) * k * Math.PI) / (2 * SAMPLE));

function fingerprint(pixels: Uint8ClampedArray): Uint8Array {
  const rows = new Float32Array(SAMPLE * 8);
  for (let y = 0; y < SAMPLE; y++)
    for (let k = 0; k < 8; k++) {
      let sum = 0;
      for (let x = 0; x < SAMPLE; x++) {
        const i = (y * SAMPLE + x) * 4;
        const gray =
          pixels[i]! * 0.299 + pixels[i + 1]! * 0.587 + pixels[i + 2]! * 0.114;
        sum += gray * COS[k * SAMPLE + x]!;
      }
      rows[y * 8 + k] = sum;
    }
  const coefficients: number[] = [];
  for (let ky = 0; ky < 8; ky++)
    for (let kx = 0; kx < 8; kx++) {
      let sum = 0;
      for (let y = 0; y < SAMPLE; y++)
        sum += rows[y * 8 + kx]! * COS[ky * SAMPLE + y]!;
      coefficients.push(sum);
    }
  // Drop the DC term, then threshold the rest at their median.
  const ac = coefficients.slice(1);
  const median = [...ac].sort((a, b) => a - b)[Math.floor(ac.length / 2)]!;
  return Uint8Array.from(ac, (value) => (value > median ? 1 : 0));
}

const distance = (a: Uint8Array, b: Uint8Array) => {
  let total = 0;
  for (let i = 0; i < BITS; i++) total += a[i]! ^ b[i]!;
  return total;
};

export default function mount(root: HTMLElement) {
  const feeds = scenes.map(() => {
    const canvas = document.createElement('canvas');
    canvas.width = FEED_W;
    canvas.height = FEED_H;
    return { canvas, ctx: canvas.getContext('2d')! };
  });
  const program = document.createElement('canvas');
  program.width = FEED_W;
  program.height = FEED_H;
  const programCtx = program.getContext('2d')!;
  const scratch = document.createElement('canvas');
  scratch.width = SAMPLE;
  scratch.height = SAMPLE;
  const scratchCtx = scratch.getContext('2d', { willReadFrequently: true })!;

  const hashOf = (source: HTMLCanvasElement) => {
    scratchCtx.drawImage(source, 0, 0, SAMPLE, SAMPLE);
    return fingerprint(scratchCtx.getImageData(0, 0, SAMPLE, SAMPLE).data);
  };

  let onAir = 1;
  let delay = 2;
  let noise = 35;
  let userDriven = false;
  let clock = 0;
  let tickClock = 0;
  let sinceCut = 0;
  let runUntil = 0.8;
  const history: Uint8Array[][] = scenes.map(() => []);
  let programHash: Uint8Array = new Uint8Array(BITS);
  let distances = [BITS, BITS, BITS];
  let matchedLag = [0, 0, 0];
  let identified = -1;
  let candidate = -1;
  let streak = 0;
  const random = seeded(7);

  const renderProgram = (t: number) => {
    scenes[onAir]!(programCtx, t - delay * TICK);
    // Broadcast graphics the cameras never see.
    programCtx.fillStyle = '#0b1014';
    programCtx.fillRect(4, FEED_H - 12, 30, 8);
    programCtx.fillStyle = '#e9bb7d';
    programCtx.fillRect(6, FEED_H - 10, 8, 4);
    programCtx.fillStyle = '#86d7ee';
    programCtx.fillRect(22, FEED_H - 10, 8, 4);
    // Blocky compression noise.
    const blocks = Math.round((noise / 100) * 70);
    for (let i = 0; i < blocks; i++) {
      const shade = random() > 0.5 ? 255 : 0;
      programCtx.fillStyle = `rgba(${shade}, ${shade}, ${shade}, ${0.04 + random() * 0.14})`;
      programCtx.fillRect(
        Math.floor(random() * 12) * 8,
        Math.floor(random() * 7) * 8,
        8,
        8,
      );
    }
  };

  const tick = () => {
    feeds.forEach((feed, index) => {
      const list = history[index]!;
      list.unshift(hashOf(feed.canvas));
      if (list.length > HISTORY) list.pop();
    });
    programHash = hashOf(program);
    distances = history.map((list, index) => {
      let best = BITS;
      list.forEach((hash, lag) => {
        const d = distance(hash, programHash);
        if (d < best) {
          best = d;
          matchedLag[index] = lag;
        }
      });
      return best;
    });
    const winner = distances.indexOf(Math.min(...distances));
    if (winner === candidate) streak++;
    else {
      candidate = winner;
      streak = 1;
    }
    if (streak >= CONFIRM) identified = candidate;
    const best = distances[winner]!;
    set('On air', `CAM ${onAir + 1}`);
    set(
      'Identified',
      identified < 0
        ? 'MATCHING…'
        : identified === candidate
          ? `CAM ${identified + 1}`
          : `CAM ${identified + 1} → ${streak}/${CONFIRM}`,
      identified === onAir ? 'good' : 'warn',
    );
    set('Difference', `${String(best).padStart(2)}/${BITS} bits`);
    set(
      'Matched delay',
      `${matchedLag[winner]!} frame${matchedLag[winner] === 1 ? '' : 's'}`,
    );
  };

  const stage = createStage(root, {
    label:
      'Interactive camera identification model. Three camera feeds and a program feed are fingerprinted and matched.',
    aspect: 0.62,
    minHeight: 250,
    frame(s, _time, dt) {
      // With reduced motion the feeds only run briefly after each change.
      const still = reducedMotion() && clock >= runUntil;
      if (!still) {
        clock += dt;
        tickClock += dt;
        sinceCut += dt;
      }
      if (!userDriven && !reducedMotion() && sinceCut > 3.6) {
        onAir = (onAir + 1) % scenes.length;
        sinceCut = 0;
        cut.set(String(onAir) as '0' | '1' | '2');
      }
      feeds.forEach((feed, index) => scenes[index]!(feed.ctx, clock));
      renderProgram(clock);
      while (tickClock >= TICK) {
        tickClock -= TICK;
        tick();
      }
      draw(s.ctx, s.w, s.h);
      return !still;
    },
  });

  const set = stats(root, [
    'On air',
    'Identified',
    'Difference',
    'Matched delay',
  ] as const);

  const controls = row(root);
  const cut = choice(
    controls,
    'Director: cut to',
    [
      ['0', 'CAM 1'],
      ['1', 'CAM 2'],
      ['2', 'CAM 3'],
    ] as const,
    String(onAir) as '0' | '1' | '2',
    (value) => {
      onAir = Number(value);
      userDriven = true;
      sinceCut = 0;
      runUntil = clock + 0.8;
      stage.wake();
    },
  );
  const sliders = row(root, 'lab-controls lab-grid');
  slider(sliders, {
    label: 'Program delay',
    min: 0,
    max: 4,
    value: delay,
    format: (v) => `${v} frame${v === 1 ? '' : 's'}`,
    input: (v) => {
      delay = v;
      userDriven = true;
      runUntil = clock + 0.8;
      stage.wake();
    },
  });
  slider(sliders, {
    label: 'Noise',
    min: 0,
    max: 100,
    step: 5,
    value: noise,
    format: (v) => `${v}%`,
    input: (v) => {
      noise = v;
      userDriven = true;
      runUntil = clock + 0.8;
      stage.wake();
    },
  });
  function bits(
    ctx: CanvasRenderingContext2D,
    hash: Uint8Array,
    reference: Uint8Array | null,
    x: number,
    y: number,
    cell: number,
  ) {
    for (let i = 0; i < 64; i++) {
      const cx = x + (i % 8) * cell;
      const cy = y + Math.floor(i / 8) * cell;
      if (i === 0) {
        ctx.fillStyle = '#1b2f37';
      } else {
        const bit = hash[i - 1]!;
        const differs = reference ? bit !== reference[i - 1] : false;
        ctx.fillStyle = differs ? C.amber : bit ? C.cyan : '#17313a';
      }
      ctx.fillRect(cx, cy, cell - 1, cell - 1);
    }
  }

  function draw(ctx: CanvasRenderingContext2D, w: number, h: number) {
    backdrop(ctx, w, h);
    ctx.imageSmoothingEnabled = false;
    const gap = 10;
    const tileW = (w - gap * 4) / 3;
    const tileH = tileW * (FEED_H / FEED_W);
    const top = 22;
    const cell = Math.max(3, Math.floor(Math.min(tileW / 14, 7)));
    const centers: number[] = [];

    feeds.forEach((feed, index) => {
      const x = gap + index * (tileW + gap);
      centers.push(x + tileW / 2);
      const live = index === identified;
      label(ctx, `CAM ${index + 1}`, x, top - 7, live ? C.bright : C.text);
      if (index === onAir)
        label(ctx, '● ON AIR', x + tileW, top - 7, C.red, 'right');
      ctx.drawImage(feed.canvas, x, top, tileW, tileH);
      ctx.strokeStyle = live ? C.cyan : '#29404a';
      ctx.lineWidth = live ? 2 : 1;
      ctx.strokeRect(x + 0.5, top + 0.5, tileW - 1, tileH - 1);
      const hash = history[index]![matchedLag[index]!] ?? history[index]![0];
      const by = top + tileH + 8;
      if (hash) bits(ctx, hash, programHash, x, by, cell);
      const d = distances[index]!;
      const barX = x + cell * 8 + 8;
      const barW = tileW - cell * 8 - 8;
      if (barW > 24) {
        label(ctx, `Δ ${d}`, barX, by + 9, live ? C.cyan : C.text);
        ctx.fillStyle = '#17313a';
        ctx.fillRect(barX, by + 15, barW, 5);
        ctx.fillStyle = live ? C.cyan : C.muted;
        ctx.fillRect(barX, by + 15, barW * (1 - d / BITS), 5);
        label(ctx, 'MATCH', barX, by + 32, C.muted);
      }
    });

    // Program feed.
    const bandTop = top + tileH + 8 + cell * 8 + 22;
    const programH = Math.max(40, h - bandTop - 12);
    const programW = Math.min(programH * (FEED_W / FEED_H), w * 0.42);
    const px = gap;
    const py = bandTop + (programH - programW * (FEED_H / FEED_W)) / 2;
    const drawnH = programW * (FEED_H / FEED_W);

    if (identified >= 0) {
      ctx.strokeStyle = C.cyan;
      ctx.setLineDash([3, 4]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(centers[identified]!, bandTop - 14);
      ctx.lineTo(centers[identified]!, bandTop - 6);
      ctx.lineTo(px + programW / 2, bandTop - 6);
      ctx.lineTo(px + programW / 2, py);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.drawImage(program, px, py, programW, drawnH);
    ctx.strokeStyle = C.amber;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px + 0.5, py + 0.5, programW - 1, drawnH - 1);
    const tx = px + programW + 14;
    label(ctx, 'PROGRAM FEED', tx, py + 9, C.amber);
    bits(ctx, programHash, null, tx, py + 16, cell);
    const textX = tx + cell * 8 + 12;
    if (w - textX > 90) {
      label(ctx, '63-BIT DCT', textX, py + 26, C.text);
      label(ctx, 'FINGERPRINT', textX, py + 39, C.text);
      label(
        ctx,
        identified < 0 ? 'MATCHING…' : `= CAM ${identified + 1}`,
        textX,
        py + 58,
        identified === onAir ? C.green : C.amber,
      );
    }
  }
}
