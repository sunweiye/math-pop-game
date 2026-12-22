import {
  onMounted,
  onUnmounted,
  shallowReadonly,
  shallowRef,
  toValue,
  type MaybeRefOrGetter,
} from 'vue';
import { BALL_RADIUS, DEFAULT_RULE, MAX_FRAME_MS } from '../model/config';
import { createEngine } from '../model/engine';
import { isValidRoundRule, isValidTheme } from '../model/rules';
import { generateRuleTrack, sampleTrack } from '../model/track';
import type {
  DifficultyProfile,
  GameEngine,
  GameSnapshot,
  PauseReason,
  RoundRule,
  ThemeId,
  Track,
} from '../model/types';
import type { UseGameApi } from '../types';

/**
 * Connects the number-queue engine to Vue state, animation frames and page visibility.
 *
 * @param difficulty - Speed profile sampled at mount, start and resume, never during a frame.
 * @returns Reactive game views, the SVG path binding and round controls.
 */
export function useGame(difficulty?: MaybeRefOrGetter<DifficultyProfile>): UseGameApi {
  const geometry = shallowRef(generateRuleTrack(DEFAULT_RULE));
  const snapshot = shallowRef<GameSnapshot | null>(null);
  const track = shallowRef<Track | null>(null);
  const pathRef = shallowRef<SVGPathElement | null>(null);
  let engine: GameEngine | null = null;
  let frameId: number | null = null;
  /**
   * Animation-frame scheduling epoch. Each stop increments it so callbacks from an
   * earlier loop become stale, even if a new loop starts before they are invoked.
   */
  let generation = 0;
  let lastWallTime = 0;
  let isDisposed = false;

  /** Cancels the pending frame and invalidates callbacks from the previous frame generation. */
  function stopFrame() {
    generation += 1;
    if (frameId !== null) {
      cancelAnimationFrame(frameId);
      frameId = null;
    }
  }

  /** Publishes the latest engine snapshot and stops frames when the round is not running. */
  function publish() {
    // Mounted initialization, guarded controls and the current frame loop publish an initialized engine.
    snapshot.value = engine!.getSnapshot();
    if (snapshot.value.status !== 'running') {
      stopFrame();
    }
  }

  /** Advances by capped wall-clock elapsed time and publishes state. */
  function synchronize() {
    const now = performance.now();
    // Every live engine command publishes synchronously, so checking status needs no new snapshot.
    if (snapshot.value?.status === 'running') {
      // performance.now() is normally monotonic; defensively clamp an earlier sample
      // so an anomalous value cannot produce negative elapsed time.
      const elapsed = Math.max(0, now - lastWallTime);
      // Keep the baseline from retreating too; storing an earlier now after clamping
      // elapsed could make the next sample count an already covered interval again.
      lastWallTime = Math.max(now, lastWallTime);
      // Discard excess wall time; the actual baseline above prevents later catch-up.
      engine!.advance(Math.min(elapsed, MAX_FRAME_MS));
    }
    publish();
  }

  /** Schedules one frame for a running round, ignoring disposed or outdated callbacks. */
  function scheduleFrame() {
    if (isDisposed || frameId !== null || snapshot.value?.status !== 'running') {
      return;
    }
    // Capture this loop's epoch; stopFrame invalidates it by incrementing generation.
    const token = generation;
    frameId = requestAnimationFrame(() => {
      // Stale callbacks must not clear a newer frame ID, advance the engine or schedule frames.
      if (isDisposed || token !== generation) {
        return;
      }
      frameId = null;
      synchronize();
      scheduleFrame();
    });
  }

  /** Pauses for a hidden page, resets the wall-clock baseline and publishes state. */
  function hide() {
    if (!engine || isDisposed) {
      return;
    }
    engine.pause('hidden');
    lastWallTime = performance.now();
    publish();
  }

  /** Handles document visibility changes by pausing when the page becomes hidden. */
  function visibilityChanged() {
    if (document.visibilityState === 'hidden') {
      hide();
    }
  }

  onMounted(() => {
    if (!pathRef.value) {
      return;
    }
    track.value = sampleTrack(pathRef.value);
    engine = createEngine({
      trackLength: track.value.length,
      endInset: BALL_RADIUS,
      difficulty: toValue(difficulty),
    });
    lastWallTime = performance.now();
    publish();
    document.addEventListener('visibilitychange', visibilityChanged);
    window.addEventListener('pagehide', hide);
  });

  onUnmounted(() => {
    isDisposed = true;
    stopFrame();
    engine?.restart();
    document.removeEventListener('visibilitychange', visibilityChanged);
    window.removeEventListener('pagehide', hide);
  });

  return {
    geometry: shallowReadonly(geometry),
    snapshot: shallowReadonly(snapshot),
    track: shallowReadonly(track),
    pathRef,
    /**
     * Validates the requested setup, prepares its track and starts a ready, visible round.
     *
     * @param rule - Equation rule; defaults to the current ready-state rule when omitted.
     * @param theme - Round theme; defaults to the current ready-state theme when omitted.
     * @returns Whether the engine accepted and started the requested round.
     */
    start(rule?: RoundRule, theme?: ThemeId) {
      if (
        !engine ||
        isDisposed ||
        snapshot.value?.status !== 'ready' ||
        document.visibilityState === 'hidden'
      ) {
        return false;
      }
      const requested = rule === undefined ? snapshot.value : rule;
      const requestedTheme = theme === undefined ? snapshot.value.theme : theme;
      if (!isValidRoundRule(requested) || !isValidTheme(requestedTheme)) {
        return false;
      }
      let nextGeometry = generateRuleTrack(requested);
      // An initialized engine has the track sampled immediately before its creation.
      let nextTrack = track.value!;
      if (nextGeometry.path === geometry.value.path) {
        nextGeometry = geometry.value;
      } else {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', nextGeometry.path);
        nextTrack = sampleTrack(path);
      }
      if (!engine.start(requested, nextTrack.length, requestedTheme, toValue(difficulty))) {
        return false;
      }
      geometry.value = nextGeometry;
      track.value = nextTrack;
      lastWallTime = performance.now();
      publish();
      scheduleFrame();
      return true;
    },
    /**
     * Synchronizes time before requesting a ball selection and publishing the result.
     *
     * @param id - Stable identifier of the ball to select.
     */
    select(id: number) {
      if (!engine || isDisposed) {
        return;
      }
      synchronize();
      engine.select(id);
      publish();
    },
    /** Synchronizes time, requests selection cancellation and publishes the resulting state. */
    cancelSelection() {
      if (!engine || isDisposed) {
        return;
      }
      synchronize();
      engine.cancelSelection();
      publish();
    },
    /**
     * Synchronizes time before requesting a pause and publishing the resulting state.
     *
     * @param reason - Pause reason; defaults to a manual pause.
     */
    pause(reason: PauseReason = 'manual') {
      if (!engine || isDisposed) {
        return;
      }
      synchronize();
      engine.pause(reason);
      publish();
    },
    /** Resumes a paused, visible round with a fresh wall-clock baseline and schedules frames. */
    resume() {
      if (
        !engine ||
        isDisposed ||
        snapshot.value?.status !== 'paused' ||
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      engine.resume(toValue(difficulty));
      lastWallTime = performance.now();
      publish();
      scheduleFrame();
    },
    /** Stops frames, resets the engine to its ready state and publishes the reset snapshot. */
    restart() {
      if (!engine || isDisposed) {
        return;
      }
      stopFrame();
      engine.restart();
      lastWallTime = performance.now();
      publish();
    },
  };
}
