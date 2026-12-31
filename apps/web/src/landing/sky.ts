/**
 * Night sky (adapted from the site-bonito recipe, in FlowForge colors): grid cells
 * that light under the pointer, a wave on click, twinkling stars, a comet now and
 * then and a floor of clouds. It stops drawing out of sight and paints one still
 * frame when motion is reduced.
 */
const CELL = 56;
const STAR_DENSITY = 1 / 9000;
const RIPPLE_SPEED = 0.55;
const RIPPLE_WIDTH = 90;
const RIPPLE_REACH = 700;
const POINTER_REACH = 170;
const COMET_EVERY_MS = 6500;
const COMET_LIFE_MS = 1100;
const CLOUD_DRIFT_PX = 40;
const CLOUD_DRIFT_MS = 26000;
const CLOUD_HEIGHT_SHARE = 0.34;
const MAX_PIXEL_RATIO = 2;
const TURQUOISE = 172;
/** Back to front: petrol, turquoise and a little lime at the horizon. */
const CLOUD_LAYERS = [
  { hue: 193, sat: 85, light: 24, alpha: 0.55, base: 0.55, min: 60, max: 130 },
  { hue: TURQUOISE, sat: 80, light: 30, alpha: 0.32, base: 0.76, min: 45, max: 100 },
  { hue: 77, sat: 92, light: 62, alpha: 0.13, base: 0.94, min: 30, max: 80 },
];

interface Star {
  x: number;
  y: number;
  radius: number;
  phase: number;
  speed: number;
}
interface Ripple {
  x: number;
  y: number;
  at: number;
}

/** Seeded, so a resize redraws the same clouds. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
  return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
};

export function startSky(canvas: HTMLCanvasElement, still: boolean): () => void {
  const context = canvas.getContext('2d');
  const host = canvas.parentElement;
  if (!context || !host) return () => {};
  const tone = (alpha: number, light = 60) => `hsla(${TURQUOISE}, 90%, ${light}%, ${alpha})`;

  let width = 0;
  let height = 0;
  let stars: Star[] = [];
  let clouds: { layer: HTMLCanvasElement; floor: number } | null = null;
  let pointer: { x: number; y: number } | null = null;
  let ripples: Ripple[] = [];
  let frame = 0;
  let visible = true;

  const paintClouds = (ratio: number) => {
    const floor = Math.round(height * CLOUD_HEIGHT_SHARE);
    const layer = document.createElement('canvas');
    layer.width = (width + CLOUD_DRIFT_PX * 2) * ratio;
    layer.height = floor * ratio;
    const pen = layer.getContext('2d')!;
    pen.scale(ratio, ratio);
    const next = random(7);
    for (const { hue, sat, light, alpha, base, min, max } of CLOUD_LAYERS) {
      for (let x = -max; x < width + CLOUD_DRIFT_PX * 2 + max; x += min * 0.7) {
        const radius = min + next() * (max - min);
        const y = floor * base + (next() - 0.5) * radius;
        const puff = pen.createRadialGradient(x, y, 0, x, y, radius);
        const color = `${hue}, ${sat}%, ${light}%`;
        puff.addColorStop(0, `hsla(${color}, ${alpha})`);
        puff.addColorStop(0.65, `hsla(${color}, ${alpha * 0.45})`);
        puff.addColorStop(1, `hsla(${color}, 0)`);
        pen.fillStyle = puff;
        pen.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      }
    }
    return { layer, floor };
  };

  const resize = () => {
    const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    stars = Array.from({ length: Math.round(width * height * STAR_DENSITY) }, () => ({
      x: Math.random() * width,
      y: Math.random() * height * 0.8,
      radius: Math.random() * 1.2 + 0.3,
      phase: Math.random() * Math.PI * 2,
      speed: Math.random() * 1.6 + 0.4,
    }));
    clouds = paintClouds(ratio);
  };

  const draw = (now: number) => {
    context.clearRect(0, 0, width, height);
    ripples = ripples.filter((ripple) => (now - ripple.at) * RIPPLE_SPEED < RIPPLE_REACH);

    context.lineWidth = 1;
    for (let x = ((width % CELL) / 2) - CELL; x < width; x += CELL) {
      for (let y = 0; y < height; y += CELL) {
        // The grid fades toward the horizon so the clouds stay clean.
        const fade = Math.max(0, 1 - y / (height * 0.72));
        if (fade === 0) continue;
        const cx = x + CELL / 2;
        const cy = y + CELL / 2;
        let glow = pointer ? Math.max(0, 1 - Math.hypot(pointer.x - cx, pointer.y - cy) / POINTER_REACH) * 0.3 : 0;
        for (const ripple of ripples) {
          const edge = (now - ripple.at) * RIPPLE_SPEED;
          const gap = Math.abs(Math.hypot(ripple.x - cx, ripple.y - cy) - edge);
          if (gap < RIPPLE_WIDTH) glow += (1 - gap / RIPPLE_WIDTH) * (1 - edge / RIPPLE_REACH) * 0.5;
        }
        if (glow > 0.01) {
          context.fillStyle = tone(glow * fade);
          context.fillRect(x + 1, y + 1, CELL - 1, CELL - 1);
        }
        context.strokeStyle = tone(0.09 * fade);
        context.strokeRect(x + 0.5, y + 0.5, CELL, CELL);
      }
    }

    for (const star of stars) {
      const alpha = still ? 0.55 : 0.35 + 0.55 * Math.abs(Math.sin((now / 1000) * star.speed + star.phase));
      context.fillStyle = tone(alpha, 94);
      context.beginPath();
      context.arc(star.x, star.y, star.radius, 0, Math.PI * 2);
      context.fill();
    }

    const cycle = now % COMET_EVERY_MS;
    if (!still && cycle < COMET_LIFE_MS) {
      const progress = cycle / COMET_LIFE_MS;
      const seed = Math.floor(now / COMET_EVERY_MS);
      const x = ((seed * 397) % 100) * 0.01 * width + progress * 320;
      const y = 90 + ((seed * 131) % 100) * 0.01 * height * 0.2 + progress * 130;
      const trail = context.createLinearGradient(x - 110, y - 45, x, y);
      trail.addColorStop(0, tone(0));
      trail.addColorStop(1, `rgba(196, 247, 71, ${Math.sin(progress * Math.PI)})`);
      context.strokeStyle = trail;
      context.lineWidth = 2;
      context.beginPath();
      context.moveTo(x - 110, y - 45);
      context.lineTo(x, y);
      context.stroke();
    }

    if (clouds) {
      const drift = still ? 0 : Math.sin((now / CLOUD_DRIFT_MS) * Math.PI * 2) * CLOUD_DRIFT_PX;
      context.drawImage(clouds.layer, drift - CLOUD_DRIFT_PX, height - clouds.floor, width + CLOUD_DRIFT_PX * 2, clouds.floor);
    }
  };

  const loop = (now: number) => {
    draw(now);
    if (visible && !still && !document.hidden) frame = requestAnimationFrame(loop);
  };
  const resume = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(loop);
  };
  const local = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const move = (event: PointerEvent) => {
    pointer = local(event);
  };
  const leave = () => {
    pointer = null;
  };
  const press = (event: PointerEvent) => {
    if (still || (event.target as Element).closest('a, button, input, select, [data-stack]')) return;
    ripples.push({ ...local(event), at: performance.now() });
  };

  const sizes = new ResizeObserver(() => {
    resize();
    resume();
  });
  sizes.observe(canvas);
  const sight = new IntersectionObserver(([entry]) => {
    visible = Boolean(entry?.isIntersecting);
    if (visible) resume();
  });
  sight.observe(canvas);
  document.addEventListener('visibilitychange', resume);
  host.addEventListener('pointermove', move);
  host.addEventListener('pointerleave', leave);
  host.addEventListener('pointerdown', press);

  return () => {
    cancelAnimationFrame(frame);
    sizes.disconnect();
    sight.disconnect();
    document.removeEventListener('visibilitychange', resume);
    host.removeEventListener('pointermove', move);
    host.removeEventListener('pointerleave', leave);
    host.removeEventListener('pointerdown', press);
  };
}
