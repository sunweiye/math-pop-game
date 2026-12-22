import { onUnmounted, readonly, ref, watch, type Ref } from 'vue';
import type { GameSnapshot, ThemeId } from '../model/types';

/** Waveform and start/end frequencies in Hz for each scene's synthesized entry sound. */
const ARRIVALS = {
  forest: ['sine', 660, 990],
  orchard: ['triangle', 392, 523],
  station: ['sine', 440, 554],
  energy: ['triangle', 740, 1108],
  ocean: ['sine', 262, 784],
  workshop: ['triangle', 294, 330],
} as const satisfies Record<ThemeId, readonly [OscillatorType, number, number]>;

/**
 * Play one short cue per simulation event. All sounds are synthesized locally.
 *
 * @param snapshot - Published engine snapshots, including intermediate synchronous updates.
 * @param isSoundEnabled - Whether the player has opted into sound effects.
 * @returns Temporary playback unavailability, independent of the saved sound preference.
 */
export function useAudio(
  snapshot: Readonly<Ref<GameSnapshot | null>>,
  isSoundEnabled: () => boolean,
): Readonly<Ref<boolean>> {
  const isSoundUnavailable = ref(typeof AudioContext !== 'function');
  let audioContext: AudioContext | undefined;

  /** Drop scheduled tones as well as audible ones so resume cannot replay a stale cue. */
  function silence() {
    const active = audioContext;
    audioContext = undefined;
    try {
      if (active && active.state !== 'closed') {
        void active.close().catch(() => {
          // A browser may have already released the audio device.
        });
      }
    } catch {
      // Synchronous cleanup failures do not indicate a playback failure.
    }
  }

  /** Ignore late responses from a context released on pause, mute or unmount. */
  async function resume(active: AudioContext): Promise<void> {
    try {
      await active.resume();
      if (audioContext === active) {
        isSoundUnavailable.value = false;
      }
    } catch {
      if (audioContext === active) {
        isSoundUnavailable.value = true;
        silence();
      }
    }
  }

  /** Schedule a quiet pitch glide with a short attack and a smooth release. Times are seconds. */
  function tone(
    audio: AudioContext,
    wave: OscillatorType,
    from: number,
    to: number,
    duration: number,
    delay = 0,
  ) {
    const start = audio.currentTime + delay;
    const end = start + duration;
    const oscillator = audio.createOscillator();
    const volume = audio.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, end);
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(0.06, start + 0.012);
    volume.gain.exponentialRampToValueAtTime(0.0001, end);
    oscillator.connect(volume);
    volume.connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(end);
  }

  watch(
    isSoundEnabled,
    (isEnabled) => {
      if (!isEnabled) {
        silence();
      }
    },
    { flush: 'sync' },
  );

  watch(
    snapshot,
    (current, previous) => {
      if (
        !isSoundEnabled() ||
        !current ||
        current.status === 'ready' ||
        current.status === 'paused'
      ) {
        silence();
        return;
      }
      try {
        // Start and resume publish synchronously inside a user gesture, before the next frame.
        if (current.status === 'running' && previous?.status !== 'running') {
          if (typeof AudioContext !== 'function') {
            isSoundUnavailable.value = true;
            return;
          }
          audioContext ??= new AudioContext();
          if (audioContext.state === 'running') {
            isSoundUnavailable.value = false;
          } else {
            // Schedule the first cue immediately while resume handles playback errors.
            void resume(audioContext);
          }
        }

        if (!audioContext || !previous) {
          return;
        }

        if (current.status === 'gameOver' && previous.status === 'running') {
          tone(audioContext, 'sine', 392, 110, 0.44);
          return;
        }

        const changed = current.feedback.id !== previous.feedback.id;
        const correct = changed && current.feedback.kind === 'correct';
        if (correct) {
          tone(audioContext, 'sine', 523, 587, 0.16);
          tone(audioContext, 'sine', 784, 880, 0.22, 0.09);
        } else if (changed && current.feedback.kind === 'incorrect') {
          tone(audioContext, 'triangle', 330, 247, 0.18);
        }
        // A new rule can increase stock. During play, both single arrivals and batch refills reduce it.
        if (
          current.status === 'running' &&
          (previous.status === 'ready' || current.remainingToSpawn < previous.remainingToSpawn)
        ) {
          const [wave, from, to] = ARRIVALS[current.theme];
          const delay = correct ? 0.22 : 0;
          tone(audioContext, wave, from, to, 0.12, delay);
          if (current.entryOffset !== null) {
            tone(audioContext, wave, from * 1.25, to * 1.25, 0.12, delay + 0.085);
          }
        }
      } catch {
        // Audio device failures must never interrupt a game command.
        isSoundUnavailable.value = true;
        silence();
      }
    },
    { flush: 'sync' },
  );

  onUnmounted(silence);

  return readonly(isSoundUnavailable);
}
