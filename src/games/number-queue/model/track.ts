import { getRuleTrackProfile } from './rules';
import type {
  RoundRule,
  Track,
  TrackCoordinates,
  TrackGeometry,
  TrackPoint,
  TrackSampler,
} from './types';

// Variants are indexed by the rule profile's number of U-turns (0..3).
// Coordinates use the board's 360 x 640 SVG viewBox, not screen pixels.
// M moves to the start, H draws a horizontal segment, and each A draws a
// radius-50 semicircle. Alternating arcs reverse direction between rows.
// Index 0 is straight; each later variant adds one U-turn. Rule combinations
// choose the shape, while difficulty only changes the ball speed.
const RULE_TRACK_PATHS = [
  'M 100 212 H 312',
  'M 100 212 H 250 A 50 50 0 0 1 250 312 H 64',
  'M 100 212 H 250 A 50 50 0 0 1 250 312 H 110 A 50 50 0 0 0 110 412 H 264',
  'M 100 212 H 250 A 50 50 0 0 1 250 312 H 110 A 50 50 0 0 0 110 412 H 250 A 50 50 0 0 1 250 512 H 191',
] as const;
// Each point matches the last H command of the path at the same index.
// GameBoard centers the selected theme's endpoint artwork on this point.
const RULE_TRACK_ENDS = [
  { x: 312, y: 212 },
  { x: 64, y: 312 },
  { x: 264, y: 412 },
  { x: 191, y: 512 },
] as const;
// All paths start at M 100 212 so every theme can use the same entrance anchor.
// GameBoard scales the track and entrance together to keep them aligned.
const RULE_TRACK_START = { x: 100, y: 212 } as const;

/**
 * Selects the canonical route from the rule's pair-class profile without sampling its SVG path.
 *
 * @param rule - Supported rule; difficulty and current live values do not choose the route.
 * @returns The path string and new start/end coordinate objects, leaving the shared tables intact.
 * @throws RangeError when the rule is unsupported.
 */
export function generateRuleTrack(rule: RoundRule): TrackGeometry {
  const { turns } = getRuleTrackProfile(rule);
  return {
    path: RULE_TRACK_PATHS[turns],
    start: { ...RULE_TRACK_START },
    end: { ...RULE_TRACK_ENDS[turns] },
  };
}

/**
 * Samples a logical SVG path at unit arc-length intervals and at its exact endpoint.
 *
 * @remarks
 * The caller supplies a usable sampler with a finite nonnegative length and finite coordinates;
 * this helper does not validate those values. Only the two sampler methods are required.
 * Distances and coordinates stay in logical SVG units, independent of screen scaling.
 *
 * @param path - Sampler whose coordinates correspond to the same arc-length metric as its length.
 * @returns A new ordered sample array and total length, including an endpoint for zero length.
 */
export function sampleTrack(path: TrackSampler): Track {
  // Keep the exact length: the final sample may be less than one unit after the previous sample.
  const length = path.getTotalLength();
  const points: TrackPoint[] = [];
  for (let sampleDistance = 0; sampleDistance < length; sampleDistance += 1) {
    const { x, y } = path.getPointAtLength(sampleDistance);
    points.push({ s: sampleDistance, x, y });
  }
  const { x, y } = path.getPointAtLength(length);
  points.push({ s: length, x, y });
  return { length, points };
}

/**
 * Looks up a position by binary search and linear interpolation between neighboring samples.
 *
 * @remarks
 * The track must contain nonempty samples in increasing arc-length order, as sampleTrack
 * produces. This is interpolation of sampled coordinates, not analytic evaluation of an SVG arc.
 *
 * @param track - Ordered logical-distance samples; input points are not modified.
 * @param s - Finite logical arc distance; values beyond either endpoint clamp to that endpoint.
 * @returns A new coordinate object for the clamped endpoint or interpolated interior position.
 */
export function pointAt(track: Track, s: number): TrackCoordinates {
  const points = track.points;
  // Track requires nonempty ordered samples; sampleTrack always appends the endpoint.
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (s <= first.s) {
    return { x: first.x, y: first.y };
  }
  if (s >= last.s) {
    return { x: last.x, y: last.y };
  }

  // Maintain a bracketing interval until the two indexes name adjacent distance samples.
  let lowerIndex = 0;
  let upperIndex = points.length - 1;
  while (upperIndex - lowerIndex > 1) {
    const middle = Math.floor((lowerIndex + upperIndex) / 2);
    // The binary-search interval keeps middle between valid low and high indexes.
    if (points[middle]!.s <= s) {
      lowerIndex = middle;
    } else {
      upperIndex = middle;
    }
  }
  // The binary search preserves two in-range neighboring sample indexes.
  const lowerPoint = points[lowerIndex]!;
  const upperPoint = points[upperIndex]!;
  // Normalize within the sample gap, which can be shorter than one unit at the exact endpoint.
  const fraction = (s - lowerPoint.s) / (upperPoint.s - lowerPoint.s);
  return {
    x: lowerPoint.x + (upperPoint.x - lowerPoint.x) * fraction,
    y: lowerPoint.y + (upperPoint.y - lowerPoint.y) * fraction,
  };
}
