import type { DefineComponent } from 'vue';

/** A Vue game entry whose public instance exposes the capabilities used by the shell. */
export type GameComponent = new () => GameHostApi & {
  /** Require the game to declare every host input with a compatible type. */
  readonly $props: GameHostProps;
  /**
   * Check the reverse direction too: setup must accept the host inputs alone.
   * The $props check by itself allows narrower values and extra required props.
   */
  readonly $options: Pick<DefineComponent<GameHostProps>, 'setup'>;
};

/** Inputs the application shell passes to each mounted game. */
export interface GameHostProps {
  /**
   * When true, the game must yield focus to the host, ignore input, hide its
   * dialogs and close round setup. It must suppress transient
   * feedback and avoid starting transitions while the host overlay is active.
   * Changing this flag alone neither pauses nor resumes play.
   */
  readonly obscuredByHost: boolean;
}

/** Live capabilities of the mounted game, read through its Vue component ref. */
export interface GameHostApi {
  /** Whether the game is on its start screen and can offer an update. */
  readonly ready: boolean;
  /** Whether a game dialog or transition currently blocks the host controls. */
  readonly obscured: boolean;
  /**
   * Pause active play and report whether the round actually paused.
   * Games without this command cannot open status during play.
   */
  pauseForStatus?(): boolean;
  /** Whether the current game has detected a device failure that prevents sound. */
  readonly isSoundUnavailable?: boolean;
  /** Diagnostic reason for the current pause, or null when play is not paused. */
  readonly pauseReason: string | null;
  /** Handle Escape outside host dialogs when the game supports cancellation. */
  escape?(): void;
}
