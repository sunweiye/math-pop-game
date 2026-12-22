import type english from './i18n/locales/en.json';
import type { ThemeId } from './model/types';
import forestBackground from './assets/themes/forest/background.svg?no-inline';
import forestEntrance from './assets/themes/forest/entrance.svg?no-inline';
import forestEndpoint from './assets/themes/forest/endpoint.svg?no-inline';
import forestPiece from './assets/themes/forest/piece.svg?no-inline';
import forestSuccess from './assets/themes/forest/success.svg?no-inline';
import forestPenalty from './assets/themes/forest/penalty.svg?no-inline';
import forestPreview from './assets/themes/forest/preview.svg?no-inline';
import orchardBackground from './assets/themes/orchard/background.svg?no-inline';
import orchardEntrance from './assets/themes/orchard/entrance.svg?no-inline';
import orchardEndpoint from './assets/themes/orchard/endpoint.svg?no-inline';
import orchardPiece from './assets/themes/orchard/piece.svg?no-inline';
import orchardSuccess from './assets/themes/orchard/success.svg?no-inline';
import orchardPenalty from './assets/themes/orchard/penalty.svg?no-inline';
import orchardPreview from './assets/themes/orchard/preview.svg?no-inline';
import stationBackground from './assets/themes/station/background.svg?no-inline';
import stationEntrance from './assets/themes/station/entrance.svg?no-inline';
import stationEndpoint from './assets/themes/station/endpoint.svg?no-inline';
import stationPiece from './assets/themes/station/piece.svg?no-inline';
import stationSuccess from './assets/themes/station/success.svg?no-inline';
import stationPenalty from './assets/themes/station/penalty.svg?no-inline';
import stationPreview from './assets/themes/station/preview.svg?no-inline';
import energyBackground from './assets/themes/energy/background.svg?no-inline';
import energyEntrance from './assets/themes/energy/entrance.svg?no-inline';
import energyEndpoint from './assets/themes/energy/endpoint.svg?no-inline';
import energyPiece from './assets/themes/energy/piece.svg?no-inline';
import energySuccess from './assets/themes/energy/success.svg?no-inline';
import energyPenalty from './assets/themes/energy/penalty.svg?no-inline';
import energyPreview from './assets/themes/energy/preview.svg?no-inline';
import oceanBackground from './assets/themes/ocean/background.svg?no-inline';
import oceanEntrance from './assets/themes/ocean/entrance.svg?no-inline';
import oceanEndpoint from './assets/themes/ocean/endpoint.svg?no-inline';
import oceanPiece from './assets/themes/ocean/piece.svg?no-inline';
import oceanSuccess from './assets/themes/ocean/success.svg?no-inline';
import oceanPenalty from './assets/themes/ocean/penalty.svg?no-inline';
import oceanPreview from './assets/themes/ocean/preview.svg?no-inline';
import workshopBackground from './assets/themes/workshop/background.svg?no-inline';
import workshopEntrance from './assets/themes/workshop/entrance.svg?no-inline';
import workshopEndpoint from './assets/themes/workshop/endpoint.svg?no-inline';
import workshopPiece from './assets/themes/workshop/piece.svg?no-inline';
import workshopSuccess from './assets/themes/workshop/success.svg?no-inline';
import workshopPenalty from './assets/themes/workshop/penalty.svg?no-inline';
import workshopPreview from './assets/themes/workshop/preview.svg?no-inline';

/** Translation keys for the live announcements of penalties and their expiry. */
export type ThemeStatusKey = `themeStatus.${keyof typeof english.themeStatus}`;

/** Local presentation resources; this map contains no game rules or timers. */
interface ThemeArtwork {
  /** Local background illustration URL for the logical board. */
  readonly background: string;
  /** Local entrance art with its outlet at (100, 60). */
  readonly entrance: string;
  /** Local exit art centered at (44, 40). */
  readonly endpoint: string;
  /** Local 64 by 64 object art with a blank numeric face. */
  readonly piece: string;
  /** Local collection mark shown only during finite correct feedback. */
  readonly success: string;
  /** Local state glyph shown while the model cost is active. */
  readonly penalty: string;
  /** Independent chooser illustration without real queue values. */
  readonly preview: string;
  /** Route edge color before the danger tint is applied. */
  readonly edge: string;
  /** Route surface color before the danger tint is applied. */
  readonly lane: string;
  /** Route highlight color before the danger tint is applied. */
  readonly highlight: string;
  /** Repeating decorative SVG strokes, independent of route geometry. */
  readonly material: string;
  /** Translation key for the model-active cost message. */
  readonly statusKey: ThemeStatusKey;
}

export { THEME_IDS as themeIds } from './model/config';

/** Maps each selectable scene to local artwork, track colors and a translated status key. */
const THEME_ASSETS: Readonly<Record<ThemeId, ThemeArtwork>> = {
  forest: {
    background: forestBackground,
    entrance: forestEntrance,
    endpoint: forestEndpoint,
    piece: forestPiece,
    success: forestSuccess,
    penalty: forestPenalty,
    preview: forestPreview,
    edge: '#71965b',
    lane: '#e8ecc4',
    highlight: '#ffffed',
    material: 'M4 14q4-8 8 0m5 7 4-6',
    statusKey: 'themeStatus.forestWait',
  },
  orchard: {
    background: orchardBackground,
    entrance: orchardEntrance,
    endpoint: orchardEndpoint,
    piece: orchardPiece,
    success: orchardSuccess,
    penalty: orchardPenalty,
    preview: orchardPreview,
    edge: '#ac7751',
    lane: '#f5d6a4',
    highlight: '#fff4d8',
    material: 'M0 6h28M0 22h28',
    statusKey: 'themeStatus.orchardFreeze',
  },
  station: {
    background: stationBackground,
    entrance: stationEntrance,
    endpoint: stationEndpoint,
    piece: stationPiece,
    success: stationSuccess,
    penalty: stationPenalty,
    preview: stationPreview,
    edge: '#708ca1',
    lane: '#e4edf1',
    highlight: '#ffffff',
    material: 'M5 0v28M23 0v28M0 14h28',
    statusKey: 'themeStatus.stationSpeed',
  },
  energy: {
    background: energyBackground,
    entrance: energyEntrance,
    endpoint: energyEndpoint,
    piece: energyPiece,
    success: energySuccess,
    penalty: energyPenalty,
    preview: energyPreview,
    edge: '#7d89bc',
    lane: '#e2e8ff',
    highlight: '#ffffff',
    material: 'M0 14h8l6-8h14M14 6v16h14',
    statusKey: 'themeStatus.energyWait',
  },
  ocean: {
    background: oceanBackground,
    entrance: oceanEntrance,
    endpoint: oceanEndpoint,
    piece: oceanPiece,
    success: oceanSuccess,
    penalty: oceanPenalty,
    preview: oceanPreview,
    edge: '#5599ad',
    lane: '#d5f8f6',
    highlight: '#ffffff',
    material: 'M0 8q7-6 14 0t14 0M0 22q7-6 14 0t14 0',
    statusKey: 'themeStatus.oceanFreeze',
  },
  workshop: {
    background: workshopBackground,
    entrance: workshopEntrance,
    endpoint: workshopEndpoint,
    piece: workshopPiece,
    success: workshopSuccess,
    penalty: workshopPenalty,
    preview: workshopPreview,
    edge: '#ae8264',
    lane: '#ead4bc',
    highlight: '#fff7e6',
    material: 'M0 28 28 0M-14 28 14 0',
    statusKey: 'themeStatus.workshopSpeed',
  },
} as const;
export { THEME_ASSETS as themeAssets };
