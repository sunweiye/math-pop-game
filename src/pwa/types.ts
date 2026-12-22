import type { Ref } from 'vue';

/** Active installation, update or cache dialog. The value `none` leaves the host in control. */
export type PwaPanel =
  | 'none'
  | 'status'
  | 'install'
  | 'ios'
  | 'unavailable'
  | 'installed'
  | 'update-confirm'
  | 'other-tab'
  | 'update-failed';

/** Shared installation, cache and update presentation state for any game host. */
export interface PwaState {
  /** Offline preparation state for the current accepted resource closure. */
  readonly cache: 'preparing' | 'ready' | 'error';
  /** Whether the browser currently reports no network connection. */
  readonly offline: boolean;
  /** Whether the application is displayed as an installed standalone app. */
  readonly standalone: boolean;
  /** Whether the browser has supplied a usable installation prompt. */
  readonly installAvailable: boolean;
  /** Whether a waiting Service Worker is available for confirmation. */
  readonly updateAvailable: boolean;
  /** Whether a confirmed update is being applied. */
  readonly updating: boolean;
  /** Currently selected shared PWA dialog presentation. */
  readonly panel: PwaPanel;
}

/** Minimal host capabilities consumed by the shared PWA workflow. */
export interface UsePwaOptions {
  /** Whether the active game is ready and has no dialog of its own. */
  isReady: () => boolean;
  /** Pause a running round, returning false if the host must leave the game in control. */
  pauseForStatus: () => boolean;
}

/** PWA commands and readonly state, independent of any game model. */
export interface UsePwaApi {
  /** Readonly reactive view of installation, cache and update status. */
  state: Readonly<Ref<PwaState>>;
  /** Open status from the start screen, pause active play, or return from installation. */
  openStatus: () => void;
  /** Open the applicable installation panel from app status. */
  openInstall: () => void;
  /** Invokes the captured installation prompt when its panel is active. */
  install: () => Promise<void>;
  /** Closes a dismissible PWA panel without interrupting an update. */
  closePanel: () => void;
  /** Whether the current game can offer an update without interrupting play. */
  canUpdate: () => boolean;
  /** Requests confirmation of a waiting update when the host is safe. */
  requestUpdate: () => void;
  /** Requests activation of the waiting worker after player confirmation. */
  confirmUpdate: () => Promise<void>;
  /** Retries offline resource preparation through the active worker. */
  retry: () => Promise<void>;
}
