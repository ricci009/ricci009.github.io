// Upgrades each static project illustration to an interactive model. The SVG
// stays in the page as the fallback when scripts are unavailable.
const loaders = {
  kick: () => import('./kick'),
  camera: () => import('./camera'),
  sync: () => import('./sync'),
  lines: () => import('./lines'),
  golf: () => import('./golf'),
  sketch: () => import('./sketch'),
};
type Kind = keyof typeof loaders;

const captions: Record<Kind, string> = {
  kick: 'Set the distance, angle, speed and aim, then kick. Samples arrive as packets; the renderer draws the trail and calls the result.',
  camera:
    'Cut between cameras as the director. Each frame is reduced to a 63-bit DCT fingerprint, and the program feed is matched to the nearest camera even when it is delayed and degraded.',
  sync: 'Tracked positions run ahead of the video. Drag the delay until they sit on the detections, or let the solver search for the lowest matching cost.',
  lines:
    'Drag the points and change the join. The same centre line becomes different triangles and texture coordinates.',
  golf: 'Click the green. The click is cast as a ray onto the terrain mesh, and the rings and distance line follow the surface it hits.',
  sketch:
    'Draw a stroke. It is resampled, split at its corners, scored against candidate shapes, then animated into the best fit.',
};
const NOTE =
  'Interactive model · simplified and written for this site, not broadcast code or measured data.';

document.querySelectorAll<HTMLElement>('[data-lab]').forEach(async (host) => {
  const kind = host.dataset.lab as Kind;
  const figure = host.closest('figure');
  if (!(kind in loaders) || !figure || !('ResizeObserver' in window)) return;
  try {
    const module = await loaders[kind]();
    module.default(host);
  } catch {
    host.replaceChildren();
    return;
  }
  figure.classList.add('lab-ready');
  const set = (selector: string, text: string) => {
    const element = figure.querySelector(selector);
    if (element) element.textContent = text;
  };
  set('[data-lab-caption]', captions[kind]);
  set('[data-lab-note]', NOTE);
  set('[data-lab-badge]', 'INTERACTIVE');
});
