import type { OPERATIONS, THEME_IDS } from './config';

/** A round is won when all balls are cleared and lost when the head reaches the drop threshold. */
export type GameStatus = 'ready' | 'running' | 'paused' | 'gameOver' | 'won';
/** Origin of a pause request. The frame loop caps long frames without issuing a pause. */
export type PauseReason = 'manual' | 'hidden' | 'long-frame' | 'pwa';
/** Pair matching uses the sum for addition and absolute difference for subtraction. */
export type Operation = (typeof OPERATIONS)[number];
/** Local scene identity, independent of arithmetic, route and difficulty. */
export type ThemeId = (typeof THEME_IDS)[number];
/** Temporary input or normal-flow cost caused by a valid mismatching pair. */
export type PenaltyKind = 'input-delay' | 'frozen-pair' | 'speed-up';

/** Equation rule checked at game-start and public rule-computation boundaries. */
export interface RoundRule {
  /** Equation target; runtime validation accepts only integers from 1 through 10. */
  readonly target: number;
  /** Addition matches a sum; subtraction matches the absolute difference. */
  readonly operation: Operation;
}

/** Complete chooser draft accepted atomically as one rule and theme selection. */
export interface RoundSelection extends RoundRule {
  /** Scene to retain for the round and subsequent session restarts. */
  readonly theme: ThemeId;
}

/** Static cost a theme applies after a valid mismatching pair. */
export interface PenaltyCost {
  /** Cost category applied by the theme. */
  readonly kind: PenaltyKind;
  /** Cost duration in simulation milliseconds; paused or hidden time does not count. */
  readonly durationMs: number;
  /** Normal-flow speed multiplier while a speed-up cost is active; 1 for other kinds. */
  readonly multiplier: number;
}

/** Detached presentation of active costs, timed only by the engine simulation. */
export interface PenaltyState {
  /** Active cost category; frozen pieces continue moving along the same route. */
  readonly kind: PenaltyKind;
  /** Positive simulation milliseconds left; the maximum across independent frozen IDs. */
  readonly remainingMs: number;
  /** All currently frozen live IDs, or an empty array for delay and speed costs. */
  readonly ballIds: readonly number[];
}

/** Canonical route and stock sizes derived from the rule's unordered pair count. */
export interface RuleTrackProfile {
  /** Number of U-turns in the route; zero selects the straight path. */
  readonly turns: 0 | 1 | 2 | 3;
  /** Maximum initial or full-clear entry batch size; short stock yields fewer balls. */
  readonly batchSize: 2 | 6;
  /** Finite ball budget for the entire round, including all stock pools. */
  readonly totalBalls: number;
}

/** Normal-flow speed input; geometry and inventory are derived from the rule. */
export interface DifficultyProfile {
  /** Base forward speed in logical SVG units per second, before flow scaling. */
  readonly baseSpeed: number;
}

/** One live queue ball with a stable identity, operand and position. */
export interface Ball {
  /** Engine-assigned identifier retained for this ball's lifetime. */
  readonly id: number;
  /** Operand assigned at birth and preserved while the ball remains live. */
  readonly value: number;
  /** Distance from the outlet in logical SVG units; may be negative during entry. */
  readonly s: number;
}

/** Display-ready operands and ball identities for the latest input outcome. */
export interface Feedback {
  /** Engine-assigned sequence number identifying this feedback update. */
  readonly id: number;
  /** Idle, first-pick, matching-pair or mismatching-pair presentation state. */
  readonly kind: 'idle' | 'selected' | 'correct' | 'incorrect';
  /** Left display operand; null denotes an empty slot, while zero is a value. */
  readonly left: number | null;
  /** Right display operand; null denotes an empty slot, while zero is a value. */
  readonly right: number | null;
  /** Involved ball IDs in pick order, even when operands are sorted; empty when idle. */
  readonly ballIds: readonly number[];
}

/** Detached engine state consumed by the game interface without advancing time. */
export interface GameSnapshot {
  /** Current round lifecycle state, including the terminal gameOver and won states. */
  readonly status: GameStatus;
  /** Equation target of the retained or active rule. */
  readonly target: number;
  /** Arithmetic operation of the retained or active rule. */
  readonly operation: Operation;
  /** Last confirmed scene; initially forest and retained across session restarts. */
  readonly theme: ThemeId;
  /** Active cost and remaining simulation time, or null when no cost is active. */
  readonly penalty: PenaltyState | null;
  /** Balls removed by valid pairs; zero in ready and totalBalls when won. */
  readonly clearedBalls: number;
  /** Live balls ordered from queue tail to head; empty in ready. */
  readonly balls: readonly Ball[];
  /** Round budget covering cleared balls, live balls and all unspawned inventory. */
  readonly totalBalls: number;
  /** Unspawned count including unopened pools; ready reports the full round budget. */
  readonly remainingToSpawn: number;
  /** Pending first-pick ball ID, or null when no first pick is selected. */
  readonly selectedId: number | null;
  /** Simulation milliseconds since reset; paused and terminal states do not advance. */
  readonly simulationMs: number;
  /** Entry, closure or input delay blocks selection; callers must also check status. */
  readonly inputLocked: boolean;
  /**
   * Remaining batch-entry travel in logical SVG units, or null outside entry.
   * Add it to each ball's s to obtain the reduced-motion target position.
   */
  readonly entryOffset: number | null;
  /** Latest selection or pairing feedback, including its update identity. */
  readonly feedback: Feedback;
  /** Recorded pause cause; null in ready, running and terminal states. */
  readonly pauseReason: PauseReason | null;
  /** Leading-ball danger level derived from path progress and clamped to 0..1. */
  readonly dangerIntensity: number;
}

/** One sample relating path arc length to logical SVG coordinates. */
export interface TrackPoint {
  /** Arc-length position from the path start, in logical SVG units. */
  readonly s: number;
  /** Horizontal SVG viewBox coordinate, in logical units. */
  readonly x: number;
  /** Vertical SVG viewBox coordinate, in logical units. */
  readonly y: number;
}

/** SVG route and anchors expressed in the board's 360 x 640 logical viewBox. */
export interface TrackGeometry {
  /** SVG d commands describing the route in logical board coordinates. */
  readonly path: string;
  /** Path origin used to anchor the current theme's outlet. */
  readonly start: {
    /** Horizontal SVG viewBox coordinate, in logical units. */
    readonly x: number;
    /** Vertical SVG viewBox coordinate, in logical units. */
    readonly y: number;
  };
  /** Path endpoint used to anchor the current theme's missed-item exit. */
  readonly end: {
    /** Horizontal SVG viewBox coordinate, in logical units. */
    readonly x: number;
    /** Vertical SVG viewBox coordinate, in logical units. */
    readonly y: number;
  };
}

/** Sampled arc-length map used to locate queue balls on a path. */
export interface Track {
  /** Measured path length in logical SVG units. */
  readonly length: number;
  /** Nonempty samples in increasing arc-length order, including path endpoints. */
  readonly points: readonly TrackPoint[];
}

/** Synchronous round commands; the caller supplies time and owns the frame loop. */
export interface GameEngine {
  /**
   * Reads current state without advancing simulation time.
   * @returns A detached snapshot with copied balls, feedback, penalty and ID arrays.
   */
  getSnapshot(): GameSnapshot;
  /**
   * Starts a ready round, generates its finite stock and begins batch entry.
   * @param rule - Rule to freeze for the round; omission uses the retained rule.
   * @param trackLength - Logical SVG path length; omission retains the current length.
   * @param theme - Scene to freeze with the rule; omission retains the confirmed theme.
   * @param speed - Optional positive normal-flow speed profile for this round.
   * @returns True when a ready engine accepts a valid rule, finite positive length
   * and speed, and a known theme. Rejection leaves the round and stock unchanged.
   */
  start(
    rule?: RoundRule,
    trackLength?: number,
    theme?: ThemeId,
    speed?: DifficultyProfile,
  ): boolean;
  /**
   * Advances a running simulation through its physical events.
   * @param deltaMs - Elapsed simulation milliseconds supplied by the caller.
   * @returns No value; non-running engines are unchanged. Frame-size policy is external.
   */
  advance(deltaMs: number): void;
  /**
   * Selects a ball, cancels a repeated first pick or resolves a second pick.
   * @param id - Identifier of a live ball in the current snapshot.
   * @returns No value; ignored unless running, selection is unlocked and the live ID
   * is not frozen. Rejected input does not refresh feedback or penalty deadlines.
   */
  select(id: number): void;
  /**
   * Clears the pending pick and feedback while running, except during batch entry.
   * @returns No value.
   */
  cancelSelection(): void;
  /**
   * Pauses a running round and records its cause; other states are unchanged.
   * @param reason - Pause category; omission defaults to manual.
   * @returns No value.
   */
  pause(reason?: PauseReason): void;
  /**
   * Returns a paused round to running and clears its pause cause, without advancing time.
   * @param speed - New normal-flow speed, applied without moving balls during the pause.
   * @returns No value; other states are unchanged.
   */
  resume(speed?: DifficultyProfile): void;
  /**
   * Resets to ready with an empty queue, zero simulation time and retained rule/theme.
   * Clears active costs without starting or drawing a new round.
   * @returns No value.
   */
  restart(): void;
}

/** Options for a pure engine whose caller owns time and route sampling. */
export interface EngineOptions {
  /** Positive path length in logical SVG units, validated when the round starts. */
  trackLength: number;
  /** Distance before the path end where a ball drops, in SVG units. Bare paths end at zero inset. */
  endInset?: number;
  /** Random source; defaults to Math.random when omitted. */
  random?: () => number;
  /** Normal-flow speed profile. Defaults to medium. */
  difficulty?: DifficultyProfile;
}

/** Fresh mutable logical coordinates returned by route interpolation. */
export interface TrackCoordinates {
  /** Horizontal logical SVG viewBox coordinate. */
  x: number;
  /** Vertical logical SVG viewBox coordinate. */
  y: number;
}

/** Arc-length sampling capability shared by SVG paths and pure logical-coordinate providers. */
export interface TrackSampler {
  /**
   * Measures the path's total arc length in logical SVG units.
   *
   * @returns Total arc length in logical SVG units.
   */
  getTotalLength(): number;
  /**
   * Samples the logical coordinates at the requested arc length.
   *
   * @param distance - Arc length from the path start, in logical SVG units.
   * @returns Horizontal and vertical logical SVG coordinates.
   */
  getPointAtLength(distance: number): TrackCoordinates;
}

/** Inclusive operand limits in ascending order. */
export type ValueRange = readonly [min: number, max: number];
/** One unordered arithmetic pair stored with the smaller value first. */
export type ValuePair = readonly [firstValue: number, secondValue: number];
