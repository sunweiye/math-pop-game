import {
  BALL_SPACING,
  CLOSURE_MS,
  DEFAULT_DIFFICULTY,
  DEFAULT_RULE,
  DEFAULT_THEME,
  ENTRY_BASE_MS,
  ENTRY_CLEARANCE,
  ENTRY_PER_BALL_MS,
  THEME_PENALTIES,
} from './config';
import {
  admitSubtractionPairs,
  createRoundPools,
  getRuleTrackProfile,
  isMatch,
  isValidRoundRule,
  isValidTheme,
} from './rules';
import type {
  Ball,
  DifficultyProfile,
  EngineOptions,
  Feedback,
  GameEngine,
  GameSnapshot,
  GameStatus,
  PauseReason,
  RoundRule,
  ThemeId,
} from './types';

/** Physical anchor data for the current queue closure. */
interface ClosureState {
  /** Simulation milliseconds at which the closure started. */
  startAt: number;
  /** Accumulated transport distance at closure start, in logical SVG units. */
  startQ: number;
  /** Tail anchor position at closure start, in logical SVG units. */
  anchor: number;
  /** Survivor offsets from the tail anchor, in the current queue order. */
  offsets: number[];
}

/** Physical travel data for the current fast batch entry. */
interface EntryState {
  /** Simulation milliseconds at which batch entry started. */
  startAt: number;
  /** Complete entry duration in simulation milliseconds. */
  duration: number;
  /** Complete entry travel distance in logical SVG units. */
  travel: number;
}

/**
 * Normalizes spare queue capacity into the strength of the early-route speed boost.
 *
 * @param ballCount - Live queue length; empty and singleton queues use the same lower bound.
 * @param trackLength - Logical SVG arc length used to estimate capacity at BALL_SPACING intervals.
 * @returns A factor in [0, 1], decreasing as the queue fills its estimated capacity.
 */
function countFactor(ballCount: number, trackLength: number) {
  // Use at least two slots so the capacity normalization denominator cannot vanish.
  const capacity = Math.max(2, Math.floor(trackLength / BALL_SPACING) + 1);
  return Math.max(0, Math.min(1, (capacity - Math.max(1, ballCount)) / (capacity - 1)));
}

/**
 * Evaluates normal transport speed from queue length and the head's route progress.
 *
 * @param headS - Head arc position in logical SVG units; progress is clamped to the route.
 * @param trackLength - Positive logical SVG arc length supplied by the caller.
 * @param baseSpeed - Reference speed in logical SVG units per second, including any active cost.
 * @param ballCount - Live queue length used to normalize the available capacity.
 * @returns Transport speed between baseSpeed and twice baseSpeed for a nonnegative reference speed.
 */
export function getFlowSpeed(
  headS: number,
  trackLength: number,
  baseSpeed: number,
  ballCount: number,
): number {
  // Only the first 75% receives a boost; the final quarter always uses the reference speed.
  const ratio = Math.max(0, Math.min(1, headS / trackLength));
  return baseSpeed * (1 + countFactor(ballCount, trackLength) * Math.max(0, 1 - ratio / 0.75));
}

/**
 * Creates an isolated finite-inventory simulation driven only by explicit advance calls.
 *
 * @remarks
 * The destructured setup supplies a positive logical-SVG trackLength, an RNG returning
 * [0, 1), and a difficulty base speed in logical units per second. The latter two default
 * to Math.random and DEFAULT_DIFFICULTY; these setup assumptions are not validated here.
 * Creation prepares an empty ready state without drawing RNG. Accepted start calls generate
 * inventory; all motion and cost deadlines then share the caller-driven simulation clock.
 *
 * @returns Commands and detached snapshots backed by this engine's private mutable state.
 */
export function createEngine({
  trackLength,
  endInset = 0,
  random = Math.random,
  difficulty = DEFAULT_DIFFICULTY,
}: EngineOptions): GameEngine {
  // Absolute simulation-time comparisons allow this small tolerance for analytic event rounding.
  const eventTolerance = 1e-8;
  // These identities belong to the engine lifetime, so restart never reuses a ball or feedback ID.
  let nextId = 0;
  let nextFeedbackId = 0;
  // Confirmed settings survive restart; status gates input and simulation advancement.
  let status: GameStatus = 'ready';
  let rule: RoundRule = { ...DEFAULT_RULE };
  let theme: ThemeId = DEFAULT_THEME;
  // Absolute simulation-ms deadlines: one shared speed/delay cost, but one deadline per frozen ID.
  // Refreshing a cost replaces its deadline; frozen balls keep moving with the rest of the queue.
  let penaltyUntil: number | null = null;
  const frozenUntil = new Map<number, number>();
  // The rule fixes budget and batch size. Live balls are ordered from tail (index 0) to head.
  // Keep the full route for speed and sampling. The ball drops when its center reaches the rim.
  let dropAt = trackLength - endInset;
  // Only balanced, compatible pairs can join survivors from an earlier pool.
  let { totalBalls, batchSize } = getRuleTrackProfile(rule);
  let balls: Ball[] = [];
  let stock: number[] = [];
  let unopened: number[][] = [];
  /**
   * Counts all unspawned inventory, including pools not yet admitted to the live cohort.
   *
   * @returns Remaining finite stock without counting live or already cleared balls.
   */
  function getRemainingBallCount(): number {
    return stock.length + unopened.reduce((total, pool) => total + pool.length, 0);
  }
  // A new head resets its miss allowance: one mate-less draw may miss before a mate is forced.
  // selectedId is a live pending pick, independent of which head currently receives protection.
  let protectedFrontId: number | null = null;
  let frontMisses: 0 | 1 = 0;
  let selectedId: number | null = null;
  // One simulation clock drives every deadline. Transport is cumulative logical SVG distance,
  // excluding entry travel and closure's relative drift; births use distance thresholds, not timers.
  let simulationMs = 0;
  let transportDistance = 0;
  let nextBirthDistance = BALL_SPACING;
  let pauseReason: PauseReason | null = null;
  let feedback: Feedback;
  // Rebase at physical events so frame subdivision never becomes a new integration origin.
  // The anchor stores time, transport and live positions for the current analytic motion segment.
  let motionStartMs = 0;
  let motionStartTransport = 0;
  let motionStartHeadS = 0;
  // Head velocity is slope * headS + intercept + closure drift, in logical SVG units per ms.
  // slope is dv/ds (1/ms), not constant acceleration; intercept and drift are logical units/ms.
  let motionSlopePerMs = 0;
  let motionInterceptPerMs = 0;
  let closureHeadDriftPerMs = 0;
  let motionStartPositions: number[] = [];
  // Closure blends survivor offsets while transport continues; entry instead uses linear travel
  // from negative off-track positions. Both retain real IDs/values and block normal births/picks.
  let closure: ClosureState | null = null;
  let entry: EntryState | null = null;

  /**
   * Replaces equation feedback with a fresh engine-lifetime ID and a copied click-order ID list.
   *
   * @param kind - Feedback state to publish; this helper does not apply an error cost.
   * @param ballIds - Participating live IDs, defaulting to an empty list for idle feedback.
   * @param left - Left equation slot, or null when absent.
   * @param right - Right equation slot, or null when absent.
   */
  function notify(
    kind: Feedback['kind'],
    ballIds: readonly number[] = [],
    left: number | null = null,
    right: number | null = null,
  ) {
    feedback = { id: nextFeedbackId++, kind, left, right, ballIds: [...ballIds] };
  }

  /**
   * Anchors the current physical state and derives coefficients for its next analytic segment.
   *
   * @remarks
   * Queue size, closure drift, active speed cost and the 75% boundary determine coefficients.
   * This changes the motion reference without advancing simulation time or consuming RNG.
   */
  function rebaseMotion() {
    motionStartMs = simulationMs;
    motionStartTransport = transportDistance;
    motionStartPositions = balls.map(({ s }) => s);
    motionStartHeadS = balls.at(-1)?.s ?? 0;
    // Closure retains one offset per live survivor and is never created for an empty queue.
    closureHeadDriftPerMs = closure
      ? ((balls.length - 1) * BALL_SPACING - closure.offsets.at(-1)!) / CLOSURE_MS
      : 0;
    // At the boundary, a negative effective head velocity selects the region being re-entered.
    const slowZoneStartS = 0.75 * trackLength;
    const cost = THEME_PENALTIES[theme];
    const baseSpeed =
      difficulty.baseSpeed *
      (cost.kind === 'speed-up' && penaltyUntil !== null ? cost.multiplier : 1);
    const isBeforeSlowZone =
      motionStartHeadS < slowZoneStartS ||
      (motionStartHeadS === slowZoneStartS &&
        getFlowSpeed(motionStartHeadS, trackLength, baseSpeed, balls.length) / 1000 +
          closureHeadDriftPerMs <
          0);
    const amount = countFactor(balls.length, trackLength);
    // Convert units/second to units/ms and express the early-zone speed as a linear function of s.
    motionSlopePerMs = isBeforeSlowZone ? (-baseSpeed * amount) / (slowZoneStartS * 1000) : 0;
    motionInterceptPerMs = (baseSpeed * (isBeforeSlowZone ? 1 + amount : 1)) / 1000;
  }

  /**
   * Locates the next active cost expiry on the shared simulation timeline.
   *
   * @returns The earliest absolute simulation-ms deadline, or Infinity when no cost is active.
   */
  function penaltyTime() {
    return Math.min(penaltyUntil ?? Infinity, ...frozenUntil.values());
  }

  /**
   * Applies or refreshes the theme's error cost without stacking speed multipliers or delays.
   *
   * @param ballIds - Incorrect live pair; freeze costs refresh only these IDs' independent deadlines.
   * @remarks A newly active speed cost rebases motion; extending the same multiplier need not rebase.
   */
  function applyPenalty(ballIds: readonly number[]) {
    const cost = THEME_PENALTIES[theme];
    const until = simulationMs + cost.durationMs;
    if (cost.kind === 'frozen-pair') {
      for (const id of ballIds) {
        frozenUntil.set(id, until);
      }
    } else {
      const hasActivePenalty = penaltyUntil !== null;
      penaltyUntil = until;
      if (cost.kind === 'speed-up' && !hasActivePenalty) {
        rebaseMotion();
      }
    }
  }

  /**
   * Places the current batch behind the outlet and starts its separate linear entry phase.
   *
   * @remarks
   * Called for a nonempty refilled batch. Duration is 120 + 80 per ball in simulation ms;
   * travel ends with the tail at ENTRY_CLEARANCE and the remaining balls one spacing apart.
   * Entry does not accumulate normal transport or use the normal-flow speed multiplier.
   */
  function beginEntry() {
    entry = {
      startAt: simulationMs,
      duration: ENTRY_BASE_MS + balls.length * ENTRY_PER_BALL_MS,
      travel: 2 * ENTRY_CLEARANCE + (balls.length - 1) * BALL_SPACING,
    };
    // Entry was assigned synchronously above and cannot change during this map.
    balls = balls.map((ball, i) => ({
      ...ball,
      s: ENTRY_CLEARANCE + i * BALL_SPACING - entry!.travel,
    }));
  }

  /**
   * Admits a new batch after the live queue is empty, opening the next pool only when stock is empty.
   *
   * @remarks
   * Callers guarantee remaining balanced inventory. The final batch may contain fewer than
   * batchSize values; a stock swap ensures the batch has a match without changing multiplicities.
   * New IDs are allocated once, head protection resets, and a running round begins fast entry.
   */
  function refill() {
    if (!stock.length) {
      // Refill is called only with admitted stock or a nonempty unopened pool.
      stock = unopened.shift()!;
    }
    const values = stock.splice(0, batchSize);
    if (!values.some((a, i) => values.slice(i + 1).some((b) => isMatch(a, b, rule)))) {
      // Refill draws a nonempty batch from the current admitted pool.
      const headValue = values.at(-1)!;
      const index = stock.findIndex((value) => isMatch(headValue, value, rule));
      // The batch is nonempty and the balanced current pool contains its missing front mate.
      const value = values[0]!;
      values[0] = stock[index]!;
      stock[index] = value;
    }
    balls = values.map((value, i) => ({ id: nextId++, value, s: i * BALL_SPACING }));
    protectedFrontId = null;
    frontMisses = 0;
    nextBirthDistance = getRemainingBallCount() ? transportDistance + BALL_SPACING : Infinity;
    if (status === 'running') {
      beginEntry();
    } else {
      rebaseMotion();
    }
  }

  /**
   * Implements public restart by clearing the round back to an empty, zero-time ready state.
   *
   * @remarks
   * Keeps confirmed rule/theme, route, budget and engine-lifetime ID counters. No RNG is drawn;
   * idle feedback receives a new feedback ID, while stock, costs and transition state are cleared.
   */
  function reset() {
    status = 'ready';
    selectedId = null;
    simulationMs = 0;
    transportDistance = 0;
    protectedFrontId = null;
    frontMisses = 0;
    pauseReason = null;
    closure = null;
    entry = null;
    penaltyUntil = null;
    frozenUntil.clear();
    balls = [];
    stock = [];
    unopened = [];
    nextBirthDistance = Infinity;
    notify('idle');
  }

  /**
   * Commits a terminal state and clears transient input, entry, closure and cost state.
   *
   * @param result - Loss by default, or win after the live queue and all finite inventory are empty.
   * @remarks Retains current positions, feedback, time and unused inventory for the final snapshot.
   */
  function endGame(result: 'gameOver' | 'won' = 'gameOver') {
    status = result;
    selectedId = null;
    pauseReason = null;
    nextBirthDistance = Infinity;
    closure = null;
    entry = null;
    penaltyUntil = null;
    frozenUntil.clear();
  }

  /**
   * Settles events due at the current simulation time without taking a caller-sized time step.
   *
   * @remarks
   * Endpoint loss wins ties. Cost expiry then precedes entry completion, closure completion and
   * an eligible single birth. An unfinished entry returns after cost processing; closure blocks
   * birth through birthTime. Completion and births rebase the next physical motion segment.
   */
  function settleEvents() {
    if (balls.some(({ s }) => s >= dropAt)) {
      endGame();
      return;
    }
    if (penaltyUntil !== null && simulationMs + eventTolerance >= penaltyUntil) {
      penaltyUntil = null;
      if (THEME_PENALTIES[theme].kind === 'speed-up') {
        rebaseMotion();
      }
    }
    for (const [id, until] of frozenUntil) {
      if (simulationMs + eventTolerance >= until) {
        frozenUntil.delete(id);
      }
    }
    if (entry) {
      const completedAt = entry.startAt + entry.duration;
      if (simulationMs + eventTolerance < completedAt) {
        return;
      }
      simulationMs = completedAt;
      balls = balls.map((ball, i) => ({ ...ball, s: ENTRY_CLEARANCE + i * BALL_SPACING }));
      entry = null;
      // The tail ends entry at clearance; the next normal birth needs spacing minus that offset.
      nextBirthDistance = getRemainingBallCount()
        ? transportDistance + BALL_SPACING - ENTRY_CLEARANCE
        : Infinity;
      rebaseMotion();
    }
    if (closure && simulationMs + eventTolerance >= closure.startAt + CLOSURE_MS) {
      closure = null;
      rebaseMotion();
    }
    if (birthTime() <= simulationMs + eventTolerance) {
      if (!stock.length) {
        // Only subtraction targets 1–3 have a second pool. A due birth guarantees inventory.
        const admitted = admitSubtractionPairs(balls, unopened.shift()!, rule.target);
        stock = admitted.stock;
        if (admitted.deferred.length) {
          unopened.push(admitted.deferred);
        }
      }
      // Retain any settled distance overshoot as a real position rather than moving the queue back.
      const birthPosition = Math.max(0, transportDistance - nextBirthDistance);
      const headBall = balls.at(-1);
      if (!headBall || headBall.id !== protectedFrontId) {
        protectedFrontId = headBall?.id ?? null;
        frontMisses = 0;
      }
      const hasMate =
        headBall !== undefined &&
        balls.some((ball) => ball.id !== headBall.id && isMatch(headBall.value, ball.value, rule));
      let index: number;
      // Force a stock mate only after one mate-less miss for this same head; all legal picks stay valid.
      if (headBall && !hasMate && frontMisses === 1) {
        index = stock.findIndex((value) => isMatch(headBall.value, value, rule));
        frontMisses = 0;
      } else {
        index = Math.floor(random() * stock.length);
        // With nonempty stock, a draw in [0, 1) always selects a valid index.
        frontMisses = headBall && !hasMate && !isMatch(headBall.value, stock[index]!, rule) ? 1 : 0;
      }
      // The stock index is valid by the RNG precondition or the protected-front mate invariant.
      const value = stock.splice(index, 1)[0]!;
      balls.unshift({ id: nextId++, value, s: birthPosition });
      nextBirthDistance = getRemainingBallCount() ? nextBirthDistance + BALL_SPACING : Infinity;
      rebaseMotion();
    }
  }

  /**
   * Inverts the anchored head trajectory to locate a target position on the simulation timeline.
   *
   * @param target - Head arc position in logical SVG units.
   * @returns An absolute simulation-ms time no earlier than now, or Infinity if unreachable
   * under the current coefficients. A target already at the anchor is due now.
   */
  function headTime(target: number) {
    const velocity =
      motionSlopePerMs * motionStartHeadS + motionInterceptPerMs + closureHeadDriftPerMs;
    const distance = target - motionStartHeadS;
    if (distance === 0) {
      return simulationMs;
    }
    if (velocity === 0 || distance * velocity < 0) {
      return Infinity;
    }
    if (motionSlopePerMs === 0) {
      return Math.max(simulationMs, motionStartMs + distance / velocity);
    }
    // Solve the exponential displacement; ratio <= -1 reaches or passes its asymptotic limit.
    const ratio = (motionSlopePerMs * distance) / velocity;
    if (ratio <= -1) {
      return Infinity;
    }
    // log1p avoids cancellation when the inverse-motion ratio is near zero.
    return Math.max(simulationMs, motionStartMs + Math.log1p(ratio) / motionSlopePerMs);
  }

  /**
   * Schedules a normal single birth from transport spacing and available tail clearance.
   *
   * @returns An absolute simulation-ms time, now if already due, or Infinity while entry,
   * closure, exhausted inventory or insufficient spacing blocks birth.
   */
  function birthTime() {
    if (entry || closure || !getRemainingBallCount()) {
      return Infinity;
    }
    // The nonempty-queue condition protects this tail access.
    if (
      balls.length &&
      balls[0]!.s - (transportDistance - nextBirthDistance) < BALL_SPACING - 1e-7
    ) {
      return Infinity;
    }
    if (transportDistance >= nextBirthDistance) {
      return simulationMs;
    }
    return headTime(motionStartHeadS + nextBirthDistance - motionStartTransport);
  }

  /**
   * Evaluates positions and transport from physical-event anchors at an absolute simulation time.
   *
   * @param time - Simulation-ms evaluation time within the current analytic segment.
   * @remarks
   * Does not assign simulationMs or consume RNG. Entry interpolates real off-track positions;
   * normal motion solves ds/dt = slope * s + intercept + closure drift, with a constant-speed
   * branch when slope is zero. Closure's relative displacement is excluded from birth transport.
   */
  function moveTo(time: number) {
    if (entry) {
      const offset = entry.travel * (1 - (time - entry.startAt) / entry.duration);
      balls = balls.map((ball, i) => ({
        ...ball,
        s: ENTRY_CLEARANCE + i * BALL_SPACING - offset,
      }));
      return;
    }
    // Evaluate from the event anchor, not the preceding frame; expm1 stays accurate near zero.
    const elapsed = time - motionStartMs;
    const velocity =
      motionSlopePerMs * motionStartHeadS + motionInterceptPerMs + closureHeadDriftPerMs;
    const head =
      motionStartHeadS +
      (motionSlopePerMs === 0
        ? velocity * elapsed
        : (velocity * Math.expm1(motionSlopePerMs * elapsed)) / motionSlopePerMs);
    // Common transport is head displacement minus closure's independent relative drift.
    transportDistance =
      motionSlopePerMs === 0
        ? motionStartTransport + motionInterceptPerMs * elapsed
        : motionStartTransport + head - motionStartHeadS - closureHeadDriftPerMs * elapsed;
    if (closure) {
      const { startAt, startQ, anchor, offsets } = closure;
      // Blend survivor offsets to regular spacing while their shared transport continues.
      const fraction = (time - startAt) / CLOSURE_MS;
      // Closure keeps this survivor order; births remain blocked until closure ends.
      balls = balls.map((ball, i) => ({
        ...ball,
        s:
          anchor +
          transportDistance -
          startQ +
          (1 - fraction) * offsets[i]! +
          fraction * i * BALL_SPACING,
      }));
    } else {
      // Evaluate from the last physical event, never from a frame-dependent velocity.
      // Queue-changing physical events rebase one start position per live ball.
      balls = balls.map((ball, i) => ({
        ...ball,
        s: motionStartPositions[i]! + transportDistance - motionStartTransport,
      }));
    }
  }

  /**
   * Implements public advance by splitting caller-supplied time at the earliest physical event.
   *
   * @param deltaMs - Caller-supplied finite nonnegative simulation milliseconds; not validated here.
   * @remarks
   * Nonrunning states do nothing. This pure engine has no wall clock or frame cap; the Vue
   * adapter applies its own cap. Each step handles endpoint loss before other coincident events,
   * and rebases at the slow-zone boundary before settling costs, entry, closure and birth.
   * Unused time after a terminal event is not advanced.
   */
  function advance(deltaMs: number) {
    if (status !== 'running') {
      return;
    }
    const until = simulationMs + deltaMs;
    settleEvents();
    while (status === 'running' && simulationMs < until) {
      const terminalAt = entry
        ? entry.startAt + ((dropAt + ENTRY_CLEARANCE) / entry.travel) * entry.duration
        : headTime(dropAt);
      const slowZoneStartS = 0.75 * trackLength;
      const bendAt =
        entry || motionStartHeadS === slowZoneStartS ? Infinity : headTime(slowZoneStartS);
      // Absolute event times share one timeline, so a cost expiry cannot be skipped by a long call.
      const next = Math.min(
        until,
        penaltyTime(),
        birthTime(),
        entry ? entry.startAt + entry.duration : Infinity,
        closure ? closure.startAt + CLOSURE_MS : Infinity,
        bendAt,
        terminalAt,
      );
      moveTo(next);
      simulationMs = next;
      if (terminalAt <= simulationMs + eventTolerance) {
        const index = balls.length - 1;
        // A running physical event retains a live head at this last index.
        balls[index] = { ...balls[index]!, s: dropAt };
        endGame();
        return;
      }
      if (bendAt <= simulationMs + eventTolerance) {
        const index = balls.length - 1;
        // A running physical event retains a live head at this last index.
        balls[index] = { ...balls[index]!, s: slowZoneStartS };
        rebaseMotion();
      }
      settleEvents();
    }
  }

  /**
   * Implements public cancellation by clearing the pending pick and restoring idle feedback.
   *
   * @remarks Does nothing outside a running, non-entry phase or when feedback is already idle.
   * Existing error costs are neither cleared nor refreshed; cancellation never adds a new cost.
   */
  function cancelSelection() {
    if (status !== 'running' || entry || feedback.kind === 'idle') {
      return;
    }
    selectedId = null;
    notify('idle');
  }

  /**
   * Implements public selection, validating live identity and current input restrictions first.
   *
   * @param id - Live ball ID; absent or individually frozen IDs are ignored.
   * @remarks
   * Entry, closure and input-delay costs reject picks. Re-selecting the pending ID cancels;
   * a first pick sets the equation slot, with subtraction values below target placed on the right.
   * The second pick clears pending selection and preserves click order in feedback IDs while
   * subtraction displays max minus min. Correct pairs remove exactly those IDs and refill, win
   * or start closure; incorrect pairs remain live and apply the configured cost.
   */
  function select(id: number) {
    if (
      status !== 'running' ||
      entry ||
      closure ||
      (THEME_PENALTIES[theme].kind === 'input-delay' && penaltyUntil !== null) ||
      frozenUntil.has(id)
    ) {
      return;
    }
    const ball = balls.find((candidate) => candidate.id === id);
    if (!ball) {
      return;
    }
    if (selectedId === id) {
      cancelSelection();
      return;
    }
    if (selectedId === null) {
      selectedId = id;
      if (rule.operation === 'subtract' && ball.value < rule.target) {
        notify('selected', [id], null, ball.value);
      } else {
        notify('selected', [id], ball.value);
      }
      return;
    }
    // The pending pick remains live; removal, restart and termination clear it.
    const firstBall = balls.find((candidate) => candidate.id === selectedId)!;
    selectedId = null;
    const [left, right] =
      rule.operation === 'subtract'
        ? [Math.max(firstBall.value, ball.value), Math.min(firstBall.value, ball.value)]
        : [firstBall.value, ball.value];
    if (isMatch(firstBall.value, ball.value, rule)) {
      // Both selected live balls remain queued until the removal below.
      const anchor = balls[0]!.s;
      balls = balls.filter((candidate) => candidate.id !== firstBall.id && candidate.id !== id);
      notify('correct', [firstBall.id, id], left, right);
      if (!balls.length) {
        if (!getRemainingBallCount()) {
          endGame('won');
        } else {
          refill();
        }
      } else {
        closure = {
          startAt: simulationMs,
          startQ: transportDistance,
          anchor,
          offsets: balls.map(({ s }) => s - anchor),
        };
        rebaseMotion();
      }
    } else {
      notify('incorrect', [firstBall.id, id], left, right);
      applyPenalty([firstBall.id, id]);
    }
  }

  reset();
  return {
    /**
     * Copies the current public state without advancing time or consuming RNG.
     *
     * @returns A detached snapshot with remaining inventory across all pools, derived cleared count,
     * longest remaining cost duration, real positions and copied feedback IDs. Ready inventory is
     * represented by the retained budget; frozen IDs do not set the global inputLocked flag.
     */
    getSnapshot(): GameSnapshot {
      const remainingToSpawn = status === 'ready' ? totalBalls : getRemainingBallCount();
      // One display duration covers the latest expiry, while each frozen ID retains its own deadline.
      const remainingMs = Math.max(penaltyUntil ?? 0, ...frozenUntil.values()) - simulationMs;
      return {
        status,
        target: rule.target,
        operation: rule.operation,
        theme,
        penalty:
          remainingMs > 0
            ? { kind: THEME_PENALTIES[theme].kind, remainingMs, ballIds: [...frozenUntil.keys()] }
            : null,
        totalBalls,
        remainingToSpawn,
        clearedBalls: totalBalls - balls.length - remainingToSpawn,
        balls: balls.map((ball) => ({ ...ball })),
        selectedId,
        simulationMs,
        inputLocked:
          entry !== null ||
          closure !== null ||
          (THEME_PENALTIES[theme].kind === 'input-delay' && penaltyUntil !== null),
        entryOffset: entry
          ? entry.travel * (1 - (simulationMs - entry.startAt) / entry.duration)
          : null,
        feedback: { ...feedback, ballIds: [...feedback.ballIds] },
        pauseReason,
        dangerIntensity: Math.max(0, Math.min(1, (3 * (balls.at(-1)?.s ?? 0)) / dropAt - 2)),
      };
    },
    /**
     * Starts only from ready after validating the complete requested setup before RNG or mutation.
     *
     * @param requested - Rule to confirm; defaults to the retained rule.
     * @param requestedLength - Positive finite logical-SVG route length; defaults to the retained length.
     * @param requestedTheme - Theme to confirm; defaults to the retained theme.
     * @param speed - Base speed to apply after accepting this round.
     * @returns False for an invalid setup or non-ready state with no RNG/state effects; otherwise
     * generates finite pools once, confirms settings and starts the first real batch entry.
     */
    start(
      requested: RoundRule = rule,
      requestedLength: number = trackLength,
      requestedTheme: ThemeId = theme,
      speed: DifficultyProfile = difficulty,
    ) {
      if (
        status !== 'ready' ||
        !isValidRoundRule(requested) ||
        !isValidTheme(requestedTheme) ||
        !Number.isFinite(speed.baseSpeed) ||
        speed.baseSpeed <= 0 ||
        !Number.isFinite(requestedLength) ||
        !Number.isFinite(endInset) ||
        endInset < 0 ||
        requestedLength <= endInset
      ) {
        return false;
      }
      const profile = getRuleTrackProfile(requested);
      const pools = createRoundPools(random, requested, profile.totalBalls);
      rule = { target: requested.target, operation: requested.operation };
      theme = requestedTheme;
      difficulty = speed;
      totalBalls = profile.totalBalls;
      trackLength = requestedLength;
      dropAt = trackLength - endInset;
      batchSize = profile.batchSize;
      unopened = pools;
      status = 'running';
      refill();
      return true;
    },
    advance,
    select,
    cancelSelection,
    /**
     * Pauses a running engine without advancing time or altering active deadlines.
     *
     * @param reason - Pause reason retained for the snapshot; defaults to manual.
     * @remarks A nonrunning engine is unchanged; wall-clock synchronization belongs to the adapter.
     */
    pause(reason = 'manual') {
      if (status !== 'running') {
        return;
      }
      status = 'paused';
      pauseReason = reason;
    },
    /**
     * Returns a paused engine to running and clears its pause reason.
     *
     * @param speed - Optional speed selected while paused.
     * @remarks Other states are unchanged; no elapsed time is supplied or caught up here.
     */
    resume(speed: DifficultyProfile = difficulty) {
      if (status !== 'paused') {
        return;
      }
      if (
        speed.baseSpeed !== difficulty.baseSpeed &&
        Number.isFinite(speed.baseSpeed) &&
        speed.baseSpeed > 0
      ) {
        difficulty = speed;
        // Anchor at the paused positions so the new speed cannot affect past travel.
        rebaseMotion();
      }
      status = 'running';
      pauseReason = null;
    },
    restart: reset,
  };
}
