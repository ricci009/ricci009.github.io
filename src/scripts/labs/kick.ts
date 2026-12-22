// Kick trajectory: a small projectile model with drag. Samples arrive as
// discrete packets and the renderer draws the trail and the result from them.
import {
  C,
  announcer,
  backdrop,
  button,
  clamp,
  createStage,
  label,
  reducedMotion,
  row,
  slider,
  stats,
} from './core';

type V3 = [number, number, number];

// Units are yards and seconds.
const GRAVITY = 10.72;
const DRAG = 0.0105;
const MPH = 0.4889;
const CROSSBAR = 10 / 3;
const HALF_WIDTH = 18.5 / 6;
const UPRIGHT_TOP = 35 / 3;
const PACKET_INTERVAL = 0.1;
const FIELD = 12;

interface Flight {
  path: { t: number; p: V3 }[];
  duration: number;
  apex: number;
  good: boolean;
  result: string;
}

function simulate(
  distance: number,
  angle: number,
  mph: number,
  aim: number,
): Flight {
  const pitch = (angle * Math.PI) / 180;
  const yaw = (aim * Math.PI) / 180;
  const speed = mph * MPH;
  let p: V3 = [0, 0, 0];
  const v: V3 = [
    speed * Math.cos(pitch) * Math.sin(yaw),
    speed * Math.cos(pitch) * Math.cos(yaw),
    speed * Math.sin(pitch),
  ];
  const dt = 1 / 240;
  const path: Flight['path'] = [{ t: 0, p }];
  let t = 0;
  let apex = 0;
  let cross: V3 | null = null;
  while (t < 9) {
    const drag = DRAG * Math.hypot(v[0], v[1], v[2]) * dt;
    v[0] -= v[0] * drag;
    v[1] -= v[1] * drag;
    v[2] -= v[2] * drag + GRAVITY * dt;
    const next: V3 = [p[0] + v[0] * dt, p[1] + v[1] * dt, p[2] + v[2] * dt];
    t += dt;
    apex = Math.max(apex, next[2]);
    if (!cross && p[1] < distance && next[1] >= distance) {
      const f = (distance - p[1]) / (next[1] - p[1]);
      cross = [
        p[0] + (next[0] - p[0]) * f,
        distance,
        p[2] + (next[2] - p[2]) * f,
      ];
    }
    p = next;
    if (p[2] <= 0) {
      p = [p[0], p[1], 0];
      path.push({ t, p });
      break;
    }
    path.push({ t, p });
    if (p[1] > distance + 14) break;
  }
  let result = 'GOOD';
  if (!cross) result = 'NO GOOD · SHORT';
  else if (cross[2] < CROSSBAR) result = 'NO GOOD · UNDER THE BAR';
  else if (cross[0] < -HALF_WIDTH) result = 'NO GOOD · WIDE LEFT';
  else if (cross[0] > HALF_WIDTH) result = 'NO GOOD · WIDE RIGHT';
  return { path, duration: t, apex, good: result === 'GOOD', result };
}

type Project = (p: V3) => [number, number, number];

function camera(distance: number, w: number, h: number): Project {
  const eye: V3 = [-10, -20, 8];
  const target: V3 = [1, distance * 0.55, 3];
  let f: V3 = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
  const fl = Math.hypot(f[0], f[1], f[2]);
  f = [f[0] / fl, f[1] / fl, f[2] / fl];
  const rl = Math.hypot(f[1], f[0]);
  const r: V3 = [f[1] / rl, -f[0] / rl, 0];
  const u: V3 = [
    r[1] * f[2] - r[2] * f[1],
    r[2] * f[0] - r[0] * f[2],
    r[0] * f[1] - r[1] * f[0],
  ];
  const raw = (p: V3): [number, number, number] => {
    const d: V3 = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
    const z = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
    return [
      (d[0] * r[0] + d[1] * r[1] + d[2] * r[2]) / z,
      (d[0] * u[0] + d[1] * u[1] + d[2] * u[2]) / z,
      z,
    ];
  };
  const fit: V3[] = [
    [-FIELD, -3, 0],
    [FIELD, -3, 0],
    [-FIELD, distance + 6, 0],
    [FIELD, distance + 6, 0],
    [-HALF_WIDTH, distance, UPRIGHT_TOP],
    [HALF_WIDTH, distance, UPRIGHT_TOP],
    [0, distance * 0.5, 18],
  ];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  fit.forEach((point) => {
    const [x, y] = raw(point);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  });
  const padX = 16;
  const padTop = 26;
  const padBottom = 26;
  const scale = Math.min(
    (w - padX * 2) / (maxX - minX),
    (h - padTop - padBottom) / (maxY - minY),
  );
  const ox = (w - (maxX - minX) * scale) / 2;
  const oy = padTop + (h - padTop - padBottom - (maxY - minY) * scale) / 2;
  return (p) => {
    const [x, y, z] = raw(p);
    return [ox + (x - minX) * scale, oy + (maxY - y) * scale, scale / z];
  };
}

export default function mount(root: HTMLElement) {
  const settings = { distance: 42, angle: 31, speed: 66, aim: 0 };
  let flight: Flight | null = null;
  let started = 0;
  let mode: 'idle' | 'flying' | 'done' = 'idle';
  let autoplayed = false;
  let project: Project | null = null;
  let projectKey = '';

  const stage = createStage(root, {
    label:
      'Interactive field goal model. A ball follows a simulated trajectory from the kicker to the goalposts.',
    aspect: 0.56,
    frame(s, time) {
      if (!autoplayed) {
        autoplayed = true;
        if (reducedMotion()) {
          flight = simulate(
            settings.distance,
            settings.angle,
            settings.speed,
            settings.aim,
          );
          mode = 'done';
          report();
        } else kick(time);
      }
      if (mode === 'flying' && !started) started = time;
      const key = `${settings.distance}/${s.w}/${s.h}`;
      if (key !== projectKey) {
        project = camera(settings.distance, s.w, s.h);
        projectKey = key;
      }
      const elapsed =
        mode === 'flying'
          ? time - started
          : mode === 'done' && flight
            ? flight.duration
            : 0;
      if (mode === 'flying' && flight && elapsed >= flight.duration) {
        mode = 'done';
        report();
      }
      draw(s.ctx, s.w, s.h, project!, elapsed);
      return mode === 'flying';
    },
  });

  const set = stats(root, ['Packets', 'Hang time', 'Apex', 'Result'] as const);
  const say = announcer(root);

  function report() {
    if (!flight) return;
    set(
      'Packets',
      String(Math.floor(flight.duration / PACKET_INTERVAL) + 1).padStart(2),
    );
    set('Hang time', `${flight.duration.toFixed(2)} s`);
    set('Apex', `${(flight.apex * 3).toFixed(0).padStart(2)} ft`);
    // The canvas carries the full reason; the readout stays one short word.
    set(
      'Result',
      flight.good ? 'GOOD' : 'NO GOOD',
      flight.good ? 'good' : 'warn',
    );
    say(
      `${flight.result}. Hang time ${flight.duration.toFixed(1)} seconds, apex ${(flight.apex * 3).toFixed(0)} feet.`,
    );
  }

  function kick(time = 0) {
    flight = simulate(
      settings.distance,
      settings.angle,
      settings.speed,
      settings.aim,
    );
    if (reducedMotion()) {
      mode = 'done';
      report();
    } else {
      mode = 'flying';
      started = time;
      set('Result', 'IN FLIGHT');
    }
    stage.wake();
  }

  function reset() {
    flight = null;
    mode = 'idle';
    (['Packets', 'Hang time', 'Apex'] as const).forEach((key) => set(key, '—'));
    set('Result', 'READY');
    stage.wake();
  }

  const sliders = row(root, 'lab-controls lab-grid');
  slider(sliders, {
    label: 'Distance',
    min: 20,
    max: 60,
    value: settings.distance,
    format: (v) => `${v} yd`,
    input: (v) => ((settings.distance = v), reset()),
  });
  slider(sliders, {
    label: 'Launch angle',
    min: 18,
    max: 50,
    value: settings.angle,
    format: (v) => `${v}°`,
    input: (v) => ((settings.angle = v), reset()),
  });
  slider(sliders, {
    label: 'Ball speed',
    min: 45,
    max: 80,
    value: settings.speed,
    format: (v) => `${v} mph`,
    input: (v) => ((settings.speed = v), reset()),
  });
  slider(sliders, {
    label: 'Aim',
    min: -5,
    max: 5,
    step: 0.5,
    value: settings.aim,
    format: (v) =>
      v === 0 ? 'Center' : `${Math.abs(v)}° ${v < 0 ? 'left' : 'right'}`,
    input: (v) => ((settings.aim = v), reset()),
  });
  button(row(root), 'Kick ▸', () => kick(), true);

  function draw(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    cam: Project,
    elapsed: number,
  ) {
    const D = settings.distance;
    backdrop(ctx, w, h);
    const line = (a: V3, b: V3) => {
      const [ax, ay] = cam(a);
      const [bx, by] = cam(b);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    };

    // Field.
    const corners: V3[] = [
      [-FIELD, -3, 0],
      [FIELD, -3, 0],
      [FIELD, D + 6, 0],
      [-FIELD, D + 6, 0],
    ];
    ctx.beginPath();
    corners.forEach((corner, index) => {
      const [x, y] = cam(corner);
      if (index) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
    ctx.closePath();
    ctx.fillStyle = C.panel;
    ctx.fill();
    ctx.strokeStyle = '#405c66';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.lineWidth = 1;
    for (let y = 0; y <= D + 5; y += 5) {
      const fromPosts = Math.round(D - y);
      ctx.strokeStyle = fromPosts % 10 === 0 ? '#3d5a65' : '#243c45';
      line([-FIELD, y, 0], [FIELD, y, 0]);
    }
    ctx.strokeStyle = '#557480';
    line([-FIELD, D, 0], [FIELD, D, 0]);

    const posts = () => {
      ctx.strokeStyle = C.amber;
      ctx.lineCap = 'round';
      ctx.lineWidth = 2.5;
      line([0, D, 0], [0, D, CROSSBAR]);
      line([-HALF_WIDTH, D, CROSSBAR], [HALF_WIDTH, D, CROSSBAR]);
      line([-HALF_WIDTH, D, CROSSBAR], [-HALF_WIDTH, D, UPRIGHT_TOP]);
      line([HALF_WIDTH, D, CROSSBAR], [HALF_WIDTH, D, UPRIGHT_TOP]);
      ctx.lineCap = 'butt';
      ctx.lineWidth = 1;
    };
    posts();

    // Kicker mark.
    const [kx, ky] = cam([0, 0, 0]);
    ctx.fillStyle = C.cyan;
    ctx.beginPath();
    ctx.arc(kx, ky, 3, 0, Math.PI * 2);
    ctx.fill();
    label(ctx, `${D} YD`, kx + 8, ky + 14, C.muted);

    if (!flight) {
      // Aim preview: the first instants of the kick that would be sent.
      const preview = simulate(D, settings.angle, settings.speed, settings.aim);
      ctx.strokeStyle = C.cyan;
      ctx.setLineDash([2, 5]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      preview.path.forEach(({ t, p }, index) => {
        if (t > 0.45) return;
        const [x, y] = cam(p);
        if (index) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
      label(ctx, 'READY · PRESS KICK', w - 12, 18, C.muted, 'right');
    } else {
      const shown = flight.path.filter(({ t }) => t <= elapsed);
      const head = shown[shown.length - 1] ?? flight.path[0]!;

      // Ground shadow of the trail.
      ctx.strokeStyle = 'rgba(134, 215, 238, 0.16)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      shown.forEach(({ p }, index) => {
        const [x, y] = cam([p[0], p[1], 0]);
        if (index) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.stroke();

      // Rendered trail.
      ctx.strokeStyle = C.cyan;
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      shown.forEach(({ p }, index) => {
        const [x, y] = cam(p);
        if (index) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.stroke();
      ctx.lineCap = 'butt';

      // Incoming packets.
      let packets = 0;
      let nextPacket = 0;
      ctx.fillStyle = C.bright;
      for (const { t, p } of shown) {
        if (t + 1e-6 < nextPacket) continue;
        nextPacket += PACKET_INTERVAL;
        packets++;
        const [x, y] = cam(p);
        ctx.beginPath();
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      if (mode === 'flying') set('Packets', String(packets).padStart(2));

      if (head.p[1] > D) posts();

      // Ball and its shadow.
      const [sx, sy] = cam([head.p[0], head.p[1], 0]);
      const [bx, by, depth] = cam(head.p);
      const radius = clamp(depth * 0.42, 2.5, 6);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.beginPath();
      ctx.ellipse(sx, sy, radius * 1.3, radius * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = C.amber;
      ctx.beginPath();
      ctx.arc(bx, by, radius, 0, Math.PI * 2);
      ctx.fill();

      if (mode === 'done') {
        ctx.font = 'bold 13px Consolas, "Courier New", monospace';
        ctx.textAlign = 'right';
        ctx.fillStyle = flight.good ? C.green : C.amber;
        ctx.fillText(flight.result, w - 12, 20);
      } else {
        label(
          ctx,
          `RECEIVING · PACKET ${packets}`,
          w - 12,
          18,
          C.cyan,
          'right',
        );
      }
    }
    label(ctx, 'API → PARSE → RENDER', 12, h - 10, C.text);
  }

  set('Result', 'READY');
}
