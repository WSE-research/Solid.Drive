/**
 * One section of the Home overview: a heading, a "See all" button that
 * opens the section's destination, and the section's own content.
 *
 * @packageDocumentation
 */

import { useId } from 'react';
import type { FunctionComponent, ReactNode } from 'react';
import { ErrorBoundary } from '@/shared/components/ErrorBoundary';
import { useStyleLabel } from '@/features/onedrive-layout/hooks/useStyleLabel';

/**
 * Props for {@link HomeSection}.
 *
 * @public
 */
export interface HomeSectionProps {
  /** Names the section in `data-section`, for styling and tests. */
  id: string;
  title: string;
  /** Opens the section's destination. */
  onSeeAll: () => void;
  children: ReactNode;
}

/**
 * Renders a labelled region. Its content sits in an error boundary of its
 * own, so a section that fails to render shows a short message and the
 * other sections keep working.
 *
 * @public
 */
export const HomeSection: FunctionComponent<HomeSectionProps> = ({ id, title, onSeeAll, children }) => {
  const translate = useStyleLabel();
  const headingId = useId();
  return (
    <section className="odl-home-section" aria-labelledby={headingId} data-section={id}>
      <header className="odl-home-section__header">
        <h2 id={headingId} className="odl-home-section__title">
          {title}
        </h2>
        <button type="button" className="odl-home-section__see-all" onClick={onSeeAll}>
          {translate('oneDriveLayout.homeView.seeAll', 'See all')}
        </button>
      </header>
      <ErrorBoundary
        fallback={
          <p className="odl-home-section__problem" role="status">
            {translate('oneDriveLayout.homeView.sectionFailed', 'This section could not be shown.')}
          </p>
        }
      >
        {children}
      </ErrorBoundary>
    </section>
  );
};

/**
 * Props for {@link HomeSectionNote}.
 *
 * @public
 */
export interface HomeSectionNoteProps {
  /** `note` for a loading or empty text, `problem` for an error. */
  kind: 'note' | 'problem';
  children: ReactNode;
}

/**
 * The one-line text a section shows instead of, or above, its items.
 *
 * @public
 */
export const HomeSectionNote: FunctionComponent<HomeSectionNoteProps> = ({ kind, children }) =>
  kind === 'problem' ? (
    <p className="odl-home-section__problem" role="status">
      {children}
    </p>
  ) : (
    <p className="odl-home-section__note">{children}</p>
  );
