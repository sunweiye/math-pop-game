import type { ComponentInstance } from 'vue';
import type ActionIcon from '@/components/ui/ActionIcon.vue';
import type { Catalog } from '@/i18n/catalogs';
import type { PwaPanel } from '@/pwa/types';

/** Commands assigned to the primary buttons of the localized dialogs. */
type PwaAction = 'install' | 'openStatus' | 'closePanel' | 'confirmUpdate';
type ActionIconName = ComponentInstance<typeof ActionIcon>['$props']['name'];

type PwaMessageKey = `pwa.${keyof Catalog['messages']['pwa']}`;
type CommonMessageKey = `common.${keyof Catalog['messages']['common']}`;

/** Translation keys and primary command for an installation or update dialog. */
export interface PanelDefinition {
  /** PWA message key for the accessible dialog heading. */
  readonly titleKey: PwaMessageKey;
  /** PWA message key for the instructions or explanation below the heading. */
  readonly copyKey: PwaMessageKey;
  /** Shared message key for the primary button label. */
  readonly primaryKey: CommonMessageKey;
  /** Host command dispatched by the primary button. */
  readonly action: PwaAction;
  /** Shared label key for returning to status or postponing an update, if offered. */
  readonly secondaryKey?: CommonMessageKey;
}

export const PWA_PANELS = {
  install: {
    titleKey: 'pwa.installTitle',
    copyKey: 'pwa.installBody',
    primaryKey: 'common.install',
    action: 'install',
    secondaryKey: 'common.back',
  },
  ios: {
    titleKey: 'pwa.iosTitle',
    copyKey: 'pwa.iosBody',
    primaryKey: 'common.gotIt',
    action: 'closePanel',
    secondaryKey: 'common.back',
  },
  unavailable: {
    titleKey: 'pwa.unavailableTitle',
    copyKey: 'pwa.unavailableBody',
    primaryKey: 'common.gotIt',
    action: 'closePanel',
    secondaryKey: 'common.back',
  },
  installed: {
    titleKey: 'pwa.installedTitle',
    copyKey: 'pwa.installedBody',
    primaryKey: 'common.back',
    action: 'openStatus',
  },
  'update-confirm': {
    titleKey: 'pwa.updateConfirmTitle',
    copyKey: 'pwa.updateConfirmBody',
    primaryKey: 'common.updateNow',
    action: 'confirmUpdate',
    secondaryKey: 'common.later',
  },
  'other-tab': {
    titleKey: 'pwa.otherTabTitle',
    copyKey: 'pwa.otherTabBody',
    primaryKey: 'common.checkAgain',
    action: 'confirmUpdate',
    secondaryKey: 'common.later',
  },
  'update-failed': {
    titleKey: 'pwa.updateFailedTitle',
    copyKey: 'pwa.updateFailedBody',
    primaryKey: 'common.tryAgain',
    action: 'confirmUpdate',
    secondaryKey: 'common.later',
  },
} as const satisfies Record<Exclude<PwaPanel, 'none' | 'status'>, PanelDefinition>;

export const ACTION_ICONS = {
  install: 'install',
  openStatus: 'back',
  closePanel: 'check',
  confirmUpdate: 'update',
} as const satisfies Record<PwaAction, ActionIconName>;
