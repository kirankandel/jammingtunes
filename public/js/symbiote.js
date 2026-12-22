// The outline of the black liquid that carries dark mode across the screen: tendrils shoot out of
// the switch first, then the body floods after them. Every frame is an SVG path with the same
// number of points, so the browser can animate from one to the next as a clip-path.

const POINTS = 480;
const FRAMES = 16;
const LIMBS = 15;
const STRANDS = 34;
// Past this many half-widths a tendril no longer moves the outline.
const NEGLIGIBLE = 8;

const clamp = (value) => Math.min(1, Math.max(0, value));

function createTendrils(count, { width, length, delay, bend }, random) {
  const between = ([from, to]) => from + (to - from) * random();
  return Array.from({ length: count }, (_, index) => ({
    angle: ((index + 0.8 * random()) / count) * 2 * Math.PI,
    halfWidth: between(width),
    length: between(length),
    delay: between(delay),
    bend: between(bend),
  }));
}

// A few long limbs, and many thin strands fraying their edges.
const createCreature = (random) => [
  ...createTendrils(LIMBS, { width: [0.05, 0.13], length: [0.2, 0.6], delay: [0, 0.2], bend: [-0.5, 0.5] }, random),
  ...createTendrils(STRANDS, { width: [0.014, 0.03], length: [0.06, 0.24], delay: [0.05, 0.45], bend: [-1.2, 1.2] }, random),
];

function angleBetween(a, b) {
  const difference = Math.abs(a - b) % (2 * Math.PI);
  return Math.min(difference, 2 * Math.PI - difference);
}

/** One outline at `progress`: 0 is the edge of the hole it comes from, 1 covers everything within `reach`. */
function outline({ x, y, rim, reach, tendrils, wobble }, progress) {
  const body = reach * 1.12 * progress ** 1.9;
  const growing = tendrils.map((tendril) => ({
    ...tendril,
    grown: 1 - (1 - clamp((progress - tendril.delay) / 0.6)) ** 2,
    // Its angle narrows as it grows, or it would fan out with distance.
    halfWidth: tendril.halfWidth * (1 - 0.6 * progress),
  }));
  const points = [];
  for (let index = 0; index < POINTS; index++) {
    const angle = (index / POINTS) * 2 * Math.PI;
    let stretch = 0;
    let lean = 0;
    for (const { angle: middle, halfWidth, length, bend, grown } of growing) {
      const apart = angleBetween(angle, middle);
      if (apart > halfWidth * NEGLIGIBLE) continue;
      // Pointed at the tip and webbed where two meet, the way something sticky pulls apart.
      const pull = length * grown * Math.exp(-Math.sqrt(apart * apart + 0.000016) / halfWidth);
      stretch += pull;
      lean += bend * pull;
    }
    const uneven = 1 + 0.05 * Math.sin(3 * angle + wobble) * (1 - progress);
    const radius = rim + body * uneven + reach * stretch;
    const direction = angle + lean;
    points.push(`${(x + radius * Math.cos(direction)).toFixed(1)} ${(y + radius * Math.sin(direction)).toFixed(1)}`);
  }
  return `M${points.join("L")}Z`;
}

/**
 * @param {{ x: number, y: number, rim: number, width: number, height: number, random?: () => number }} options
 *   the middle and radius of the hole it starts from, and the size of the screen it has to cover
 * @returns {string[]} clip-path values, frame by frame
 */
export function symbioteFrames({ x, y, rim, width, height, random = Math.random }) {
  const reach = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
  const shape = { x, y, rim, reach, tendrils: createCreature(random), wobble: random() * 2 * Math.PI };
  return Array.from({ length: FRAMES }, (_, index) => `path("${outline(shape, index / (FRAMES - 1))}")`);
}

// Fewer than on the page: it's a small shape, and it's built at the moment of the tap.
const SINKING_STEPS = 20;
const SINKING_POINTS = 140;
// The hole is a 44px circle seen from slightly above, so what's deeper sits lower.
const HOLE_CENTRE = 22;
const DEPTH = 5;

// A few thick strands hold on longest; the thin ones between them are scattered, not evenly spaced.
const createStrands = (random) => [
  ...createTendrils(3, { width: [0.2, 0.34], length: [23, 25], delay: [0.6, 0.86], bend: [0, 0] }, random),
  ...createTendrils(7, { width: [0.05, 0.12], length: [15, 25], delay: [0.25, 0.7], bend: [0, 0] }, random).map((strand) => ({ ...strand, angle: strand.angle + 1.2 * random() })),
];

/**
 * The liquid in the hole as it sinks out of sight. It grips the rim, strands stretch and spring back
 * one by one, and all of it twists as it's pulled down. Reversed, it climbs out.
 * @param {() => number} [random]
 * @returns {string[]} clip-path values for a 44px box, from full to gone
 */
export function sinkingFrames(random = Math.random) {
  const strands = createStrands(random);
  const wobble = random() * 2 * Math.PI;
  const turn = random() < 0.5 ? -1 : 1;
  return Array.from({ length: SINKING_STEPS + 1 }, (_, step) => `path("${sunkenOutline({ strands, wobble, turn }, step / SINKING_STEPS)}")`);
}

function sunkenOutline({ strands, wobble, turn }, progress) {
  const body = 26 * (1 - progress) ** 1.25;
  const points = [];
  for (let index = 0; index < SINKING_POINTS; index++) {
    const angle = (index / SINKING_POINTS) * 2 * Math.PI;
    let radius = body * (1 + 0.09 * Math.sin(3 * angle + wobble + 5 * progress) * Math.sin(Math.PI * progress));
    for (const { angle: middle, halfWidth, length, delay: letsGo } of strands) {
      const hold = 1 - clamp((progress - letsGo) / 0.13) ** 0.7;
      const apart = angleBetween(angle, middle) / (halfWidth * (1 - 0.45 * progress));
      radius = Math.max(radius, body + (length - body) * hold * Math.exp(-(apart ** 0.85)));
    }
    const direction = angle + turn * 1.5 * progress * (1 - Math.min(1, radius / 24));
    points.push(`${(HOLE_CENTRE + radius * Math.cos(direction)).toFixed(2)} ${(HOLE_CENTRE + DEPTH * progress + radius * Math.sin(direction)).toFixed(2)}`);
  }
  return `M${points.join("L")}Z`;
}
