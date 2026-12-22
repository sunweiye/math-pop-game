import type { ComputedRef, Ref, ShallowRef } from 'vue';
import type {
  Ball,
  Feedback,
  GameSnapshot,
  GameStatus,
  PauseReason,
  RoundRule,
  ThemeId,
  Track,
  TrackGeometry,
} from './model/types';

/** Pause and result dialogs owned by the round. */
export type GameModal = 'paused' | 'won' | 'gameOver';
/** The game's active dialog, or null when none is shown. */
export type ActiveModal = GameModal | 'setup' | null;

/** Reactive UI adapter for one engine and its single animation-frame loop. */
export interface UseGameApi {
  /** Read-only ref view of the current route and its logical SVG anchors. */
  geometry: Readonly<ShallowRef<TrackGeometry>>;
  /** Read-only ref view; null until mounting initializes the engine. */
  snapshot: Readonly<ShallowRef<GameSnapshot | null>>;
  /** Read-only ref view of sampled geometry; null before mounting. */
  track: Readonly<ShallowRef<Track | null>>;
  /** Writable template binding for the board path; null before mounting or after removal. */
  pathRef: ShallowRef<SVGPathElement | null>;
  /**
   * Starts a ready, visible round with an atomically accepted setup.
   * @param rule - Retained ready-state rule when omitted.
   * @param theme - Retained ready-state theme when omitted.
   * @returns Whether the engine accepted and started the round.
   */
  start(rule?: RoundRule, theme?: ThemeId): boolean;
  /**
   * Synchronizes elapsed time and requests one ball selection.
   * @param id - Stable live ball identifier.
   */
  select(id: number): void;
  /** Synchronizes elapsed time and clears the pending first pick. */
  cancelSelection(): void;
  /**
   * Synchronizes elapsed time and requests a pause.
   * @param reason - Pause cause; defaults to manual.
   */
  pause(reason?: PauseReason): void;
  /** Resumes a paused, visible round with a fresh wall-clock baseline. */
  resume(): void;
  /** Stops the loop and returns the retained setup to ready without starting a round. */
  restart(): void;
}

/** Current game views and focus targets read by game focus coordination. */
export interface UseFocusOptions {
  /** Reads the lifecycle state, or undefined before engine initialization. */
  status: () => GameStatus | undefined;
  /** Whether the application has temporarily taken control of input and focus. */
  isObscuredByHost: () => boolean;
  /** Reads the effective priority modal, or null when no modal is open. */
  modal: () => ActiveModal;
  /** Reads live balls from tail to head, or an empty list before the first snapshot. */
  balls: () => readonly Ball[];
  /** Whether input is unlocked and at least one live ball can accept a selection. */
  hasSelectableBall: () => boolean;
  /** Reads the board focus container, or null when absent. */
  frame: () => HTMLElement | null;
  /** Reads the active dialog container, or null when absent. */
  dialog: () => HTMLElement | null;
  /** Reads the ready-state start control, or null when absent. */
  startButton: () => HTMLButtonElement | null;
  /** Reads the running pause control, or null when absent. */
  pauseButton: () => HTMLButtonElement | null;
}

/** Focus command for game dialogs. */
export interface UseFocusApi {
  /** Remember the current focus target before pausing the round. */
  rememberFocus: () => void;
  /** Return to the settings opener when the shell releases focus. */
  rememberSettingsFocus: () => void;
}

/** Current presentation inputs used for transient, non-simulation feedback. */
export interface UseFeedbackOptions {
  /** Reads the latest input feedback, or undefined before engine initialization. */
  feedback: () => Feedback | undefined;
  /** Reads the lifecycle state, or undefined before engine initialization. */
  status: () => GameStatus | undefined;
  /** Whether the application has temporarily taken control of input and focus. */
  isObscuredByHost: () => boolean;
  /** Reads the effective priority modal, or null when none is open. */
  modal: () => ActiveModal;
  /** Reads the current board scale so a size change can cancel transient cues. */
  scale: () => number;
}

/** Motion preference and transient feedback states for the board and HUD. */
export interface UseFeedbackApi {
  /** Writable ref reflecting the current reduced-motion preference. */
  reducedMotion: Ref<boolean>;
  /** Whether a correct-pair pulse is currently active with motion enabled. */
  progressPulse: ComputedRef<boolean>;
  /** Whether a correct-pair static outline is active with reduced motion. */
  progressStatic: ComputedRef<boolean>;
  /** Whether incorrect-pair motion feedback is active with motion enabled. */
  errorActive: ComputedRef<boolean>;
}
