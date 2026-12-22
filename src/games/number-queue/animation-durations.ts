/** Time the progress card pulses after a correct answer. */
export const PROGRESS_PULSE_MS = 140;
/** Shared shake duration for the equation and both incorrect balls. */
export const ERROR_SHAKE_MS = 180;
/** Lifetime of the static success cue when reduced motion is enabled. */
export const REDUCED_SUCCESS_MS = 260;

/** Time for the tail to reach the rim. Each closer ball travels for a proportional interval. */
export const FALL_PULL_MAX_MS = 1050;
const FALL_DROP_MS = 185;
const FALL_GRACE_MS = 165;

/** Leave time for the tail's drop event to arrive before the fallback reveals the result. */
export const FALL_FALLBACK_MS = FALL_PULL_MAX_MS + FALL_DROP_MS + FALL_GRACE_MS;
/** Hold the final board still so players can see where the queue ended without motion. */
export const REDUCED_FALL_MS = 1200;

/** Keep board animations aligned with their timers. Each ball keeps its own pull delay. */
export const ANIMATION_DURATION_STYLE = {
  '--nq-progress-pulse-duration': `${PROGRESS_PULSE_MS}ms`,
  '--nq-error-shake-duration': `${ERROR_SHAKE_MS}ms`,
  '--nq-fall-drop-duration': `${FALL_DROP_MS}ms`,
} as const;
