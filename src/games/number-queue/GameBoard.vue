<script setup lang="ts">
import {
  computed,
  onUpdated,
  ref,
  shallowRef,
  watch,
  type ComponentPublicInstance,
  type VNode,
} from 'vue';
import { BALL_RADIUS, BALL_SPACING, ENTRY_CLEARANCE, THEME_PENALTIES } from './model/config';
import { pointAt } from './model/track';
import type { Ball, Feedback, Track, TrackGeometry, ThemeId, PenaltyState } from './model/types';
import { themeAssets } from './theme-assets';
import { FALL_PULL_MAX_MS } from './animation-durations';
import NumberBall from './NumberBall.vue';

/** A direction cue positioned in the board's logical coordinate system. */
interface SpeedArrow {
  /** Arc distance from the entrance that identifies this cue. */
  distance: number;
  /** Horizontal center beside the rail. */
  x: number;
  /** Vertical center beside the rail. */
  y: number;
  /** Clockwise rotation from the positive horizontal axis in SVG degrees. */
  degrees: number;
}

/**
 * Overlay regions for the HUD and start controls in the board coordinate system.
 */
interface Slots {
  /**
   * Render the HUD before the moving balls in board coordinates.
   * @returns The equation, progress indicator and game controls.
   */
  hud?(): VNode[];
  /**
   * Render controls after the ball and feedback layers.
   * @returns The start control on the ready screen.
   */
  controls?(): VNode[];
}

/**
 * Logical route, queue and feedback needed to render one frame of the board.
 */
interface Props {
  /** Animate the final queue toward the exit, or highlight it in place with reduced motion. */
  falling: boolean;
  /**
   * SVG path and anchors for the theme's entrance and exit artwork.
   */
  geometry: TrackGeometry;
  /**
   * Sampled route used for positions, or null before it is available.
   */
  track: Track | null;
  /**
   * Readonly real queue records supplied by the model.
   */
  balls: readonly Ball[];
  /**
   * Whether the board displays the independent ready-state example.
   */
  example: boolean;
  /**
   * Readonly deterministic example values independent of real queue records.
   */
  exampleValues: readonly number[];
  /**
   * Remaining model entry arc length, or null outside batch entry.
   */
  entryOffset: number | null;
  /**
   * Whether entry and loss feedback should use static positions.
   */
  reducedMotion: boolean;
  /**
   * Selected real item ID, or null when no operand is selected.
   */
  selectedId: number | null;
  /**
   * Whether interactive queue buttons are natively disabled.
   */
  disabled: boolean;
  /**
   * Latest public model feedback, or null before it is available.
   */
  feedback: Feedback | null;
  /**
   * Whether motion-based incorrect decoration is active.
   */
  errorActive: boolean;
  /**
   * Model-supplied intensity for blending safe and danger colors.
   */
  dangerIntensity: number;
  /**
   * Confirmed scene used by all board artwork.
   */
  theme: ThemeId;
  /**
   * Current public model cost state, or null when no cost is active.
   */
  penalty: PenaltyState | null;
  /**
   * Whether finite correct-feedback collection marks are visible.
   */
  successActive: boolean;
}

/**
 * Ball selection and live SVG path bindings passed back to the game adapter.
 */
interface Emits {
  /** The last visible ball has disappeared into the endpoint. */
  fallEnd: [];
  /**
   * Forward the selected ball's ID, independent of its position.
   */
  select: [id: number];
  /**
   * Publish the SVG route element, or null when the ref is cleared.
   */
  pathElement: [element: SVGPathElement | null];
}

defineSlots<Slots>();
const props = defineProps<Props>();
const emit = defineEmits<Emits>();
/**
 * Previous rendered distances by ball ID. A match removes the balls from the next
 * snapshot before the success artwork can be placed at their last visible positions.
 */
const paintedPositions = new Map<number, number>();
const successMarks = shallowRef<readonly Pick<Ball, 'id' | 's'>[]>([]);
const isStaticEntry = ref(false);
const artwork = computed(() => themeAssets[props.theme]);
const isAnimatedFall = computed(() => props.falling && !props.reducedMotion);
// The engine owns expiry, including pauses and overlapping frozen pairs.
const penaltyPercent = computed(() => {
  if (!props.penalty) {
    return 0;
  }
  const remaining = props.penalty.remainingMs / THEME_PENALTIES[props.theme].durationMs;
  return props.reducedMotion ? Math.ceil(remaining * 4) * 25 : remaining * 100;
});

/** Place chevrons beside the track, aligned with the direction of travel on each bend. */
const speedArrows = computed(() => {
  const track = props.track;
  if (!track) {
    return [];
  }
  const arrows: SpeedArrow[] = [];
  for (let distance = 24; distance < track.length - 36; distance += 32) {
    const point = pointAt(track, distance);
    const next = pointAt(track, distance + 1);
    const angle = Math.atan2(next.y - point.y, next.x - point.x);
    const x = point.x + Math.sin(angle) * 35;
    const y = point.y - Math.cos(angle) * 35;
    // Inside a tight turn, neighboring chevrons can otherwise overlap.
    const last = arrows.at(-1);
    if (last && Math.hypot(last.x - x, last.y - y) < 20) {
      continue;
    }
    arrows.push({ distance, x, y, degrees: (angle * 180) / Math.PI });
  }
  return arrows;
});
const exampleBalls = computed(() =>
  props.exampleValues.map((value, index) => ({
    id: index,
    value,
    s: ENTRY_CLEARANCE + index * BALL_SPACING,
  })),
);
/**
 * Project example or live balls without modifying the snapshot. Reduced motion adds
 * the remaining entry travel to show final positions while simulation time advances.
 */
const displayedBalls = computed(() =>
  (props.example ? exampleBalls.value : props.balls)
    .map((ball) => ({
      ball,
      s: ball.s + (isStaticEntry.value ? (props.entryOffset ?? 0) : 0),
    }))
    .filter(({ s }) =>
      props.entryOffset !== null && !isStaticEntry.value ? s > -ENTRY_CLEARANCE : s >= 0,
    ),
);
// Scale each pull by its remaining distance so the moving balls keep their spacing.
function fallStyle(s: number) {
  const rim = (props.track?.length ?? 0) - BALL_RADIUS;
  const travel = Math.max(0, rim - s);
  const tailTravel = Math.max(1, rim - (displayedBalls.value[0]?.s ?? 0));
  return {
    '--fall-path': 'path("' + props.geometry.path + '")',
    '--fall-start': s + 'px',
    '--fall-radius': BALL_RADIUS + 'px',
    '--fall-delay': (travel / tailTravel) * FALL_PULL_MAX_MS + 'ms',
  };
}

/** The model lists the tail first. Ignore the earlier pull and leading balls. */
function finishFall(event: AnimationEvent, index: number) {
  if (isAnimatedFall.value && index === 0 && event.animationName === 'nq-drop') {
    emit('fallEnd');
  }
}
const dangerStyle = computed(() => {
  const intensity = Math.min(1, Math.max(0, props.dangerIntensity));
  /** Blend two six-digit hex colors channel by channel using the clamped danger intensity. */
  function mix(safe: string, danger: string) {
    const channels = [1, 3, 5].map((offset) =>
      Math.round(
        Number.parseInt(safe.slice(offset, offset + 2), 16) * (1 - intensity) +
          Number.parseInt(danger.slice(offset, offset + 2), 16) * intensity,
      ),
    );
    return `rgb(${channels.join(', ')})`;
  }
  return {
    '--track-edge': mix(artwork.value.edge, '#D66A75'),
    '--track-glass': mix(artwork.value.lane, '#FFE1DB'),
    '--track-highlight': mix(artwork.value.highlight, '#FFFAE8'),
    '--theme-danger-rim': mix('#FFD13B', '#F27564'),
    '--danger': String(intensity),
  };
});
watch(
  () => props.feedback?.id,
  () => {
    successMarks.value =
      !props.example && props.feedback?.kind === 'correct'
        ? props.feedback.ballIds
            .flatMap((id) => {
              const s = paintedPositions.get(id);
              return s === undefined ? [] : [{ id, s }];
            })
            .slice(0, 2)
        : [];
  },
);
watch(
  () => props.successActive,
  (isSuccessActive) => {
    if (!isSuccessActive) {
      successMarks.value = [];
    }
  },
);
watch([() => props.example, () => props.theme], () => {
  successMarks.value = [];
  paintedPositions.clear();
});
watch(
  [() => props.entryOffset, () => props.reducedMotion],
  ([offset, isReducedMotion], previous) => {
    if (offset === null) {
      isStaticEntry.value = false;
    } else if (isReducedMotion) {
      isStaticEntry.value = true;
    } else if (previous?.[0] === null) {
      isStaticEntry.value = false;
    }
  },
  { immediate: true, flush: 'sync' },
);
/** Identify animated balls still crossing the outlet so their hidden side stays clipped. */
function isPartialEntry(s: number) {
  return props.entryOffset !== null && !isStaticEntry.value && s < ENTRY_CLEARANCE;
}
/**
 * Translate an item from its center on the path to its CSS origin.
 *
 * @param s - Logical arc distance. Negative values extend the first straight segment backwards.
 * @param radius - Half the rendered item's logical width and height.
 * @returns Translation and an optional clipping offset for an entering number ball.
 */
function position(s: number, radius = BALL_RADIUS) {
  let point: ReturnType<typeof pointAt>;
  if (s < 0) {
    point = { x: props.geometry.start.x + s, y: props.geometry.start.y };
  } else if (props.track) {
    point = pointAt(props.track, s);
  } else {
    point = { x: 0, y: 0 };
  }
  return {
    transform: `translate(${point.x - radius}px, ${point.y - radius}px)`,
    '--entry-clip-left': isPartialEntry(s) ? `${BALL_RADIUS - s}px` : undefined,
  };
}
/** Forward the mounted SVG path for sampling and clear the binding when Vue removes it. */
function setPath(element: Element | ComponentPublicInstance | null) {
  // Vue binds this ref only to the SVG path and clears it with null.
  emit('pathElement', element as SVGPathElement | null);
}
onUpdated(() => {
  paintedPositions.clear();
  if (!props.example) {
    for (const { ball, s } of displayedBalls.value) {
      paintedPositions.set(ball.id, s);
    }
  }
});
</script>

<template>
  <div
    class="logical-stage nq-theme"
    :class="{ 'is-static-fall': falling && reducedMotion }"
    :data-theme="theme"
    :data-penalty="penalty?.kind"
    :style="dangerStyle"
  >
    <img class="theme-background" :src="artwork.background" alt="" />
    <svg class="track" viewBox="0 0 360 640" aria-hidden="true">
      <defs>
        <pattern :id="`theme-track-${theme}`" width="28" height="28" patternUnits="userSpaceOnUse">
          <path :d="artwork.material" fill="none" stroke="var(--track-edge)" stroke-width="2" />
        </pattern>
      </defs>
      <path :d="geometry.path" class="track-edge" stroke="var(--track-edge)" />
      <path :d="geometry.path" class="track-glass" stroke="var(--track-glass)" />
      <path
        :d="geometry.path"
        class="theme-track-material"
        :stroke="`url(#theme-track-${theme})`"
      />
      <path
        :ref="setPath"
        :d="geometry.path"
        class="track-highlight"
        stroke="var(--track-highlight)"
      />
      <g v-if="penalty?.kind === 'speed-up'" class="speed-arrows">
        <path
          v-for="arrow in speedArrows"
          :key="arrow.distance"
          :transform="`translate(${arrow.x} ${arrow.y}) rotate(${arrow.degrees})`"
          d="M-9 -7H0L8 0L0 7H-9L-2 0Z"
        />
      </g>
    </svg>
    <img
      class="theme-entrance"
      :class="{ 'is-correct': successActive, 'has-penalty': !!penalty }"
      :src="artwork.entrance"
      :style="{ left: `${geometry.start.x - 100}px`, top: `${geometry.start.y - 60}px` }"
      alt=""
    />
    <div
      class="theme-endpoint"
      :style="{ left: `${geometry.end.x - 44}px`, top: `${geometry.end.y - 40}px` }"
      aria-hidden="true"
    >
      <img :src="artwork.endpoint" alt="" width="88" height="80" />
      <svg class="theme-danger" viewBox="0 0 88 80">
        <ellipse
          cx="44"
          cy="40"
          rx="33"
          ry="27"
          fill="none"
          stroke="var(--theme-danger-rim)"
          stroke-width="4"
        />
        <path d="M43 23v12m0 7v2" fill="none" stroke="currentColor" stroke-width="4" />
      </svg>
      <svg v-if="falling && reducedMotion" class="fall-marker" viewBox="0 0 44 48">
        <path
          d="M16 39a19 19 0 1 1 12 0l-6 7z"
          fill="currentColor"
          stroke="var(--nq-icon-contrast)"
          stroke-width="3"
          stroke-linejoin="round"
        />
        <path
          d="M15 14l14 14m0-14L15 28"
          stroke="var(--nq-icon-contrast)"
          stroke-width="5"
          stroke-linecap="round"
        />
      </svg>
    </div>
    <div
      v-if="!falling || !reducedMotion"
      class="theme-state"
      :class="{ 'has-penalty': !!penalty }"
      :style="{ left: `${geometry.start.x - 28}px`, top: `${geometry.start.y - 72}px` }"
      aria-hidden="true"
    >
      <template v-if="penalty">
        <img :src="artwork.penalty" alt="" width="28" height="28" />
        <span class="penalty-countdown">
          <span :style="{ width: penaltyPercent + '%' }"></span>
        </span>
      </template>
      <svg v-else viewBox="0 0 28 28">
        <circle cx="14" cy="14" r="13" fill="var(--nq-icon-contrast)" stroke="currentColor" />
        <path d="m7 14 5 5 9-10" fill="none" stroke="currentColor" stroke-width="3" />
      </svg>
    </div>
    <slot name="hud" />
    <div
      v-for="({ ball, s }, index) in displayedBalls"
      :key="`${example ? 'example' : 'ball'}-${ball.id}`"
      class="ball-position"
      :class="{ 'is-entering': isPartialEntry(s), 'is-falling': isAnimatedFall }"
      :style="isAnimatedFall ? fallStyle(s) : position(s)"
      @animationend.self="finishFall($event, index)"
      :aria-hidden="example || isPartialEntry(s) ? true : undefined"
    >
      <NumberBall
        :ball-id="ball.id"
        :value="ball.value"
        :decorative="example || isPartialEntry(s)"
        :show-value="!isPartialEntry(s)"
        :selected="!example && selectedId === ball.id"
        :disabled="disabled"
        :is-error="feedback?.kind === 'incorrect' && feedback.ballIds.includes(ball.id)"
        :error-active="errorActive && !!feedback?.ballIds.includes(ball.id)"
        :theme="theme"
        :unavailable="
          !example && (penalty?.kind === 'input-delay' || !!penalty?.ballIds.includes(ball.id))
        "
        :frozen="!example && !!penalty?.ballIds.includes(ball.id)"
        @select="emit('select', $event)"
      />
    </div>
    <template v-if="successActive">
      <img
        v-for="mark in successMarks"
        :key="mark.id"
        class="theme-success"
        :style="position(mark.s, 20)"
        :src="artwork.success"
        alt=""
        aria-hidden="true"
        width="40"
        height="40"
      />
    </template>
    <slot name="controls" />
  </div>
</template>
