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

export function fitBitmapOutline(outline: Point[], tolerance: number): BitmapCurveNode[] {
  const count = outline.length;
  const at = (index: number) => outline[(index + count) % count];
  const sharp = outline.map((point, i) =>
    dot(direction(at(i - 1), point), direction(point, at(i + 1))) < Math.cos(54 * Math.PI / 180));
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

type Cubic = [Point, Point, Point, Point];
const mix = (a: Point, b: Point, t: number) => move(a, subtract(b, a), t);

function splitCubic([start, first, second, end]: Cubic, t: number): [Cubic, Cubic] {
  const a = mix(start, first, t);
  const b = mix(first, second, t);
  const c = mix(second, end, t);
  const d = mix(a, b, t);
  const e = mix(b, c, t);
  const point = mix(d, e, t);
  return [[start, a, d, point], [point, e, c, end]];
}

export function roundBitmapCorners(nodes: BitmapCurveNode[], radius: number): BitmapCurveNode[] {
  if (!radius) return nodes;
  const count = nodes.length;
  const next = (index: number) => (index + 1) % count;
  const previous = (index: number) => (index + count - 1) % count;
  const cuts = nodes.map((node, i) => {
    const before = nodes[previous(i)];
    const after = nodes[next(i)];
    const incoming = direction(node.handleIn ?? before, node);
    const outgoing = direction(node, node.handleOut ?? after);
    if (dot(incoming, outgoing) >= Math.cos(Math.PI / 8)) return 0;
    return Math.min(radius, length(subtract(node, before)) / 4, length(subtract(after, node)) / 4);
  });
  if (!cuts.some(Boolean)) return nodes;

  const spans = nodes.map((start, i) => {
    const end = nodes[next(i)];
    const chord = length(subtract(end, start));
    const from = chord ? cuts[i] / chord : 0;
    const to = chord ? 1 - cuts[next(i)] / chord : 1;
    const curved = Boolean(start.handleOut || end.handleIn);
    const cubic: Cubic = [start, start.handleOut ?? mix(start, end, 1 / 3), end.handleIn ?? mix(start, end, 2 / 3), end];
    const [prefix] = splitCubic(cubic, to);
    const [, trimmed] = splitCubic(prefix, from / to);
    return { cubic: trimmed, curved };
  });
  return nodes.flatMap((_, i) => {
    const before = spans[previous(i)];
    const after = spans[i];
    const [, , incoming, entry] = before.cubic;
    const [exit, outgoing] = after.cubic;
    if (!cuts[i]) return [{ ...exit, handleIn: before.curved ? incoming : undefined, handleOut: after.curved ? outgoing : undefined }];
    const handleLength = Math.min(cuts[i] * 2 / 3, length(subtract(exit, entry)) / 2);
    return [
      { ...entry, handleIn: before.curved ? incoming : undefined, handleOut: move(entry, direction(incoming, entry), handleLength) },
      { ...exit, handleIn: move(exit, direction(outgoing, exit), handleLength), handleOut: after.curved ? outgoing : undefined },
    ];
  });
}
