// Shared plumbing for the interactive project models: a canvas that sizes
// itself, only animates while it is on screen, and a few accessible controls.

export const C = {
  bg: '#081115',
  panel: '#0f2027',
  grid: '#16292f',
  line: '#38535e',
  muted: '#65818c',
  text: '#9ec2ce',
  bright: '#d7eef4',
  cyan: '#86d7ee',
  amber: '#e9bb7d',
  green: '#8fe0af',
  red: '#f0907f',
  violet: '#b1bdff',
} as const;

export const FONT = '10px Consolas, "Courier New", monospace';

export const reducedMotion = () =>
  matchMedia('(prefers-reduced-motion: reduce)').matches;

export const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const easeInOut = (t: number) =>
  t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;

/** Small deterministic generator so every visitor sees the same example. */
export function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Stage {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** Drawing size in CSS pixels. */
  w: number;
  h: number;
  /** Ask for a redraw; the loop keeps running while frame() returns true. */
  wake(): void;
}

interface StageOptions {
  label: string;
  /** Height as a fraction of width. */
  aspect?: number;
  minHeight?: number;
  maxHeight?: number;
  /** Let the canvas own touch gestures (needed for dragging and drawing). */
  capture?: boolean;
  /** Draw one frame. Return true to keep animating. */
  frame(stage: Stage, time: number, dt: number): boolean;
}

export function createStage(root: HTMLElement, options: StageOptions): Stage {
  const { aspect = 0.5, minHeight = 210, maxHeight = 420 } = options;
  const canvas = document.createElement('canvas');
  canvas.className = 'lab-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', options.label);
  if (options.capture) canvas.style.touchAction = 'none';
  root.append(canvas);
  const ctx = canvas.getContext('2d')!;
  let visible = false;
  let sized = false;
  let raf = 0;
  let last = 0;

  const tick = (now: number) => {
    raf = 0;
    if (!visible || !sized) return;
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    if (options.frame(stage, now / 1000, dt)) raf = requestAnimationFrame(tick);
  };
  const wake = () => {
    if (raf || !visible || !sized) return;
    last = performance.now();
    raf = requestAnimationFrame(tick);
  };
  const stage: Stage = { canvas, ctx, w: 0, h: 0, wake };

  const resize = () => {
    const width = canvas.clientWidth;
    if (!width) {
      sized = false;
      return;
    }
    const height = Math.round(clamp(width * aspect, minHeight, maxHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.style.height = `${height}px`;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    stage.w = width;
    stage.h = height;
    sized = true;
    wake();
  };
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver((entries) => {
    visible = entries.some((entry) => entry.isIntersecting);
    wake();
  }).observe(canvas);
  document.addEventListener('visibilitychange', wake);
  return stage;
}

/** Pointer position in the canvas's CSS-pixel space. */
export function pointerPosition(
  canvas: HTMLCanvasElement,
  event: PointerEvent,
) {
  const box = canvas.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

interface DragHandlers {
  down?(x: number, y: number): boolean | void;
  move?(x: number, y: number, dragging: boolean): void;
  up?(x: number, y: number): void;
}

export function onPointer(canvas: HTMLCanvasElement, handlers: DragHandlers) {
  let dragging = false;
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const { x, y } = pointerPosition(canvas, event);
    if (handlers.down?.(x, y) === false) return;
    dragging = true;
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  canvas.addEventListener('pointermove', (event) => {
    const { x, y } = pointerPosition(canvas, event);
    handlers.move?.(x, y, dragging);
  });
  const end = (event: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    const { x, y } = pointerPosition(canvas, event);
    handlers.up?.(x, y);
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
}

// ---------------------------------------------------------------- controls

let uid = 0;

export function row(root: HTMLElement, className = 'lab-controls') {
  const element = document.createElement('div');
  element.className = className;
  root.append(element);
  return element;
}

interface SliderOptions {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  format(value: number): string;
  input(value: number): void;
}

export function slider(parent: HTMLElement, options: SliderOptions) {
  const id = `lab-field-${++uid}`;
  const field = document.createElement('div');
  field.className = 'lab-field';
  const label = document.createElement('label');
  label.htmlFor = id;
  label.textContent = options.label;
  const input = document.createElement('input');
  input.type = 'range';
  input.id = id;
  input.min = String(options.min);
  input.max = String(options.max);
  input.step = String(options.step ?? 1);
  input.value = String(options.value);
  const output = document.createElement('output');
  output.htmlFor.add(id);
  const show = () => {
    const text = options.format(Number(input.value));
    output.textContent = text;
    input.setAttribute('aria-valuetext', text);
  };
  input.addEventListener('input', () => {
    show();
    options.input(Number(input.value));
  });
  show();
  field.append(label, input, output);
  parent.append(field);
  return {
    get value() {
      return Number(input.value);
    },
    /** Set without firing the input callback. */
    set(value: number) {
      input.value = String(value);
      show();
    },
  };
}

export function button(
  parent: HTMLElement,
  text: string,
  click: () => void,
  primary = false,
) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = primary ? 'lab-button primary' : 'lab-button';
  element.textContent = text;
  element.addEventListener('click', click);
  parent.append(element);
  return element;
}

export function choice<T extends string>(
  parent: HTMLElement,
  label: string,
  options: readonly (readonly [T, string])[],
  initial: T,
  change: (value: T) => void,
) {
  const group = document.createElement('div');
  group.className = 'lab-choice';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  const caption = document.createElement('span');
  caption.className = 'lab-choice-label';
  caption.textContent = label;
  group.append(caption);
  const buttons = options.map(([value, text]) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'lab-button';
    element.textContent = text;
    element.setAttribute('aria-pressed', String(value === initial));
    element.addEventListener('click', () => {
      set(value);
      change(value);
    });
    group.append(element);
    return [value, element] as const;
  });
  const set = (value: T) =>
    buttons.forEach(([option, element]) =>
      element.setAttribute('aria-pressed', String(option === value)),
    );
  parent.append(group);
  return { set };
}

export function check(
  parent: HTMLElement,
  text: string,
  checked: boolean,
  change: (checked: boolean) => void,
) {
  const label = document.createElement('label');
  label.className = 'lab-check';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.addEventListener('change', () => change(input.checked));
  label.append(input, document.createTextNode(text));
  parent.append(label);
  return input;
}

/** A row of labelled figures under the canvas. Returns one setter per label. */
export function stats<K extends string>(
  root: HTMLElement,
  labels: readonly K[],
) {
  const list = document.createElement('dl');
  list.className = 'lab-stats';
  list.dataset.count = String(labels.length);
  const values = {} as Record<K, HTMLElement>;
  labels.forEach((label) => {
    const cell = document.createElement('div');
    const term = document.createElement('dt');
    term.textContent = label;
    const value = document.createElement('dd');
    value.textContent = '—';
    cell.append(term, value);
    list.append(cell);
    values[label] = value;
  });
  root.append(list);
  return (label: K, text: string, tone: '' | 'good' | 'warn' = '') => {
    const element = values[label];
    if (element.textContent !== text) element.textContent = text;
    element.dataset.tone = tone;
  };
}

/** Polite announcements for results that only appear on the canvas. */
export function announcer(root: HTMLElement) {
  const element = document.createElement('p');
  element.className = 'sr-only';
  element.setAttribute('role', 'status');
  root.append(element);
  return (text: string) => {
    element.textContent = text;
  };
}

export function label(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string = C.text,
  align: CanvasTextAlign = 'left',
) {
  ctx.font = FONT;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

export function backdrop(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 24.5; x < w; x += 24) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let y = 24.5; y < h; y += 24) {
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();
}
