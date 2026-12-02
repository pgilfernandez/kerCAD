type Point = { x: number; y: number };
type BitmapCurveNode = Point & { handleIn?: Point; handleOut?: Point };
type Span = { start: Point; first?: Point; second?: Point };

const subtract = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const length = (p: Point) => Math.hypot(p.x, p.y);
const direction = (from: Point, to: Point): Point => {
  const delta = subtract(to, from);
  const magnitude = length(delta) || 1;
  return { x: delta.x / magnitude, y: delta.y / magnitude };
};
const move = (point: Point, tangent: Point, amount: number): Point => ({
  x: point.x + tangent.x * amount, y: point.y + tangent.y * amount,
});

function lineError(point: Point, start: Point, end: Point) {
  const chord = subtract(end, start);
  const projected = Math.max(0, Math.min(1, dot(subtract(point, start), chord) / (dot(chord, chord) || 1)));
  return length(subtract(point, move(start, chord, projected)));
}

function fitSpan(points: Point[], tangents: [Point, Point], tolerance: number, output: Span[], depth = 0) {
  const start = points[0];
  const end = points[points.length - 1];
  if (points.every((point) => lineError(point, start, end) <= tolerance)) {
    output.push({ start });
    return;
  }
  const distances = [0];
  for (let i = 1; i < points.length; i++) distances.push(distances[i - 1] + length(subtract(points[i], points[i - 1])));
  const arcLength = distances[distances.length - 1];
  const [outward, inward] = tangents;
  const samples = points.map((point, i) => {
    const t = distances[i] / arcLength;
    const u = 1 - t;
    const first = 3 * t * u * u;
    const second = 3 * t * t * u;
    const baseline = move(start, subtract(end, start), second + t ** 3);
    return { point, baseline, first, second };
  });
  let aa = 0, ab = 0, bb = 0, ar = 0, br = 0;
  for (const { point, baseline, first, second } of samples) {
    const residual = subtract(point, baseline);
    aa += first * first;
    ab += first * second * dot(outward, inward);
    bb += second * second;
    ar += first * dot(outward, residual);
    br += second * dot(inward, residual);
  }
  const determinant = aa * bb - ab * ab;
  const maxHandle = arcLength * 0.75;
  const rawFirst = determinant > 1e-10 ? (ar * bb - br * ab) / determinant : 0;
  const rawSecond = determinant > 1e-10 ? (br * aa - ar * ab) / determinant : 0;
  const firstLength = rawFirst > 0 ? Math.min(rawFirst, maxHandle) : arcLength / 3;
  const secondLength = rawSecond > 0 ? Math.min(rawSecond, maxHandle) : arcLength / 3;
  let worst = 0;
  let split = 1;
  for (let i = 1; i < samples.length - 1; i++) {
    const { point, baseline, first, second } = samples[i];
    const fitted = move(move(baseline, outward, first * firstLength), inward, second * secondLength);
    const error = length(subtract(point, fitted));
    if (error > worst) { worst = error; split = i; }
  }
  if (worst <= tolerance) {
    output.push({ start, first: move(start, outward, firstLength), second: move(end, inward, secondLength) });
  } else if (depth < 12) {
    const forward = direction(points[split - 1], points[split + 1]);
    fitSpan(points.slice(0, split + 1), [outward, { x: -forward.x, y: -forward.y }], tolerance, output, depth + 1);
    fitSpan(points.slice(split), [forward, inward], tolerance, output, depth + 1);
  } else {
    for (let i = 1; i < points.length; i++) output.push({ start: points[i - 1] });
  }
}

export function fitBitmapOutline(outline: Point[], smoothing: number, tolerance: number): BitmapCurveNode[] {
  const count = outline.length;
  const at = (index: number) => outline[(index + count) % count];
  const sharp = outline.map((point, i) =>
    dot(direction(at(i - 1), point), direction(point, at(i + 1))) < Math.cos(Math.min(80, 45 * smoothing) * Math.PI / 180));
  const breaks = outline.flatMap((_, i) => sharp[i] ? [i] : []);
  // Give long closed curves multiple fitting spans without introducing corners at the joins.
  if (breaks.length < 2) {
    const start = breaks[0] ?? 0;
    breaks.length = 0;
    for (let i = 0; i < Math.min(4, count); i++) breaks.push(start + Math.floor(i * count / 4));
  }
  const spans: Span[] = [];
  for (let i = 0; i < breaks.length; i++) {
    const start = breaks[i];
    const end = breaks[i + 1] ?? breaks[0] + count;
    const points = Array.from({ length: end - start + 1 }, (_, offset) => at(start + offset));
    const outgoing = sharp[start % count] ? direction(at(start), at(start + 1)) : direction(at(start - 1), at(start + 1));
    const incoming = sharp[end % count] ? direction(at(end), at(end - 1)) : direction(at(end + 1), at(end - 1));
    fitSpan(points, [outgoing, incoming], tolerance, spans);
  }
  if (spans.length < 3) return outline;
  return spans.map((span, i) => ({
    ...span.start,
    handleOut: span.first,
    handleIn: spans[(i + spans.length - 1) % spans.length].second,
  }));
}
