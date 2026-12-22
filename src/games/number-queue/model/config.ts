import type { DifficultyProfile, PenaltyCost, RoundRule, ThemeId } from './types';

/** Selectable integer targets in ascending order. */
export const TARGETS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
/** Arithmetic choices in setup order. */
export const OPERATIONS = ['add', 'subtract'] as const;
/** Supported scenes in preview order, independent of asset import order. */
export const THEME_IDS = ['forest', 'orchard', 'station', 'energy', 'ocean', 'workshop'] as const;

/** Medium-difficulty base forward speed in logical SVG units per second; other presets scale it. */
const REFERENCE_BASE_SPEED = 28 / 3;
/** Easy preset speed multiplier relative to the reference speed. */
const EASY_SPEED_FACTOR = 0.8;
/** Hard preset speed multiplier relative to the reference speed. */
const HARD_SPEED_FACTOR = 1.2;

/**
 * Base speeds before queue length, progress and penalties affect normal flow.
 * The equation determines track geometry and inventory independently of difficulty.
 */
export const DIFFICULTY_PRESETS = {
  easy: { baseSpeed: REFERENCE_BASE_SPEED * EASY_SPEED_FACTOR },
  medium: { baseSpeed: REFERENCE_BASE_SPEED },
  hard: { baseSpeed: REFERENCE_BASE_SPEED * HARD_SPEED_FACTOR },
} as const satisfies Record<string, DifficultyProfile>;

/** Speed profile used when the caller omits difficulty. */
export const DEFAULT_DIFFICULTY: DifficultyProfile = DIFFICULTY_PRESETS.medium;
/** Initial equation for a new engine before the player confirms a selection. */
export const DEFAULT_RULE: RoundRule = { target: 10, operation: 'add' };
/** Initial scene and associated error cost for a new engine. */
export const DEFAULT_THEME: ThemeId = 'forest';
/** Local error costs; durations use simulation milliseconds and multipliers affect normal flow only. */
export const THEME_PENALTIES = {
  forest: { kind: 'input-delay', durationMs: 1500, multiplier: 1 },
  orchard: { kind: 'frozen-pair', durationMs: 1600, multiplier: 1 },
  station: { kind: 'speed-up', durationMs: 1800, multiplier: 1.75 },
  energy: { kind: 'input-delay', durationMs: 1500, multiplier: 1 },
  ocean: { kind: 'frozen-pair', durationMs: 1600, multiplier: 1 },
  workshop: { kind: 'speed-up', durationMs: 1800, multiplier: 1.65 },
} as const satisfies Record<ThemeId, PenaltyCost>;
/**
 * Size of the shuffled prefix checked for a playable pair.
 * The rule profile separately limits how many balls enter the board at once.
 */
export const INITIAL_BALL_COUNT = 6;
/** Half the 52-unit ball face, shared by positioning and the drop threshold. */
export const BALL_RADIUS = 26;
/** Arc distance in logical SVG units between adjacent centers in a packed queue. */
export const BALL_SPACING = 56;
/** Simulation milliseconds for surviving balls to close gaps after a match. */
export const CLOSURE_MS = 300;
/**
 * Maximum wall time in milliseconds admitted per synchronization.
 * The adapter discards excess time to prevent a stalled frame from skipping ahead.
 */
export const MAX_FRAME_MS = 250;
/** Logical SVG distance from the outlet to the head before entry and tail after entry. */
export const ENTRY_CLEARANCE = 32;
/** Fixed part of a batch's entry duration in simulation milliseconds. */
export const ENTRY_BASE_MS = 120;
/** Additional simulation milliseconds per ball in the entering batch. */
export const ENTRY_PER_BALL_MS = 80;
