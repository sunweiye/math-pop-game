import type { LocaleSelection } from '@/i18n/locale';

/** Translation-only copy shared by the independent Vue and static recovery entries. */
export interface RecoveryCopy {
  /** Browser document title in the selected actual translation language. */
  title: string;
  /** Application name displayed on the recovery page. */
  brand: string;
  /** Heading explaining that the offline application is unavailable. */
  heading: string;
  /** Explanation of why offline play is unavailable. */
  copy: string;
  /** Label of the native GET retry action. */
  button: string;
}

/**
 * Selects the strings shared by the static recovery page and its Vue enhancement.
 *
 * @param selection - Resolved catalog for the visitor.
 * @returns Plain text for both renderers, before any HTML escaping.
 */
export function getRecoveryCopy(selection: Pick<LocaleSelection, 'catalog'>): RecoveryCopy {
  const messages = selection.catalog.messages;
  return {
    title: messages.app.title,
    brand: messages.app.brand,
    heading: messages.pwa.missingTitle,
    copy: messages.pwa.missingBody,
    button: messages.common.tryAgain,
  };
}
