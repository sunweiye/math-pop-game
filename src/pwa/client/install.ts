import type { PwaState, UsePwaApi } from '@/pwa/types';

/** Browser installation outcome consumed by the prompt workflow. */
interface InstallChoice {
  /** Whether the browser's installation prompt was accepted or dismissed. */
  outcome: 'accepted' | 'dismissed';
}

/** Deferred browser installation event captured by beforeinstallprompt. */
interface InstallEvent extends Event {
  /**
   * Opens the browser's deferred installation prompt.
   * @returns Completion of the browser prompt request.
   */
  prompt(): Promise<void>;
  /** Browser outcome after the captured installation prompt is used. */
  userChoice: Promise<InstallChoice>;
}

type Listen = (target: EventTarget, event: string, handler: EventListener) => void;

/** Browser installation controls and their lifecycle hooks. */
interface Installation extends Pick<UsePwaApi, 'openInstall' | 'install'> {
  /** Read the current display mode, including the iOS standalone flag. */
  isStandalone(): boolean;
  /** Attach prompt and display listeners to the host's cleanup list. */
  mount(listen: Listen): void;
}

/** Capture the deferred prompt once per browser event, starting at host mount. */
export function createInstallation(
  readState: () => PwaState,
  patch: (value: Partial<PwaState>) => void,
): Installation {
  const display = matchMedia('(display-mode: standalone)');
  let installEvent: InstallEvent | undefined;

  /** Recognize installed display mode and the standalone flag exposed by iOS. */
  function isStandalone(): boolean {
    // The optional platform extension is read only and compared with the boolean true.
    return (
      display.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  }

  function mount(listen: Listen): void {
    listen(display, 'change', () => patch({ standalone: isStandalone() }));
    listen(window, 'beforeinstallprompt', (event) => {
      event.preventDefault();
      // This listener is registered only for the browser deferred-install event.
      installEvent = event as InstallEvent;
      patch({ installAvailable: true });
    });
    listen(window, 'appinstalled', () => {
      installEvent = undefined;
      patch({ installAvailable: false, standalone: isStandalone() });
    });
  }

  /** Choose native installation, browser guidance or the installed view. */
  function openInstall(): void {
    const { panel: currentPanel, updating, standalone } = readState();
    if (currentPanel !== 'status' || updating) {
      return;
    }
    const isIos =
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    let panel: PwaState['panel'];
    if (standalone) {
      panel = 'installed';
    } else if (installEvent) {
      panel = 'install';
    } else if (isIos) {
      panel = 'ios';
    } else {
      panel = 'unavailable';
    }
    patch({ panel });
  }

  /** Consume the deferred browser prompt once, including when the visitor dismisses it. */
  async function install(): Promise<void> {
    const event = installEvent;
    if (!event || readState().panel !== 'install') {
      return;
    }
    installEvent = undefined;
    patch({ installAvailable: false });
    try {
      await event.prompt();
      await event.userChoice;
      patch({ panel: 'none' });
    } catch {
      patch({ panel: 'unavailable' });
    }
  }

  return { isStandalone, mount, openInstall, install };
}
