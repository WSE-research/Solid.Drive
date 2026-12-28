import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/features/onedrive-layout/hooks/useStyleLabel', () => ({
  useStyleLabel: () => (_key: string, fallback: string) => fallback,
}));

import { StarMark } from '../index';
import { StarredContext } from '@/features/onedrive-layout/contexts/StarredContext/StarredContext-file/starredContextValue';
import { starredValue } from '@/features/onedrive-layout/components/StarredItems/StarredItems-test/starredTestContext';

const STARRED = 'https://alice.example/my-solid-app/report.pdf/';

describe('StarMark', () => {
  it('draws a labelled star next to a starred item only', () => {
    const value = starredValue({ isStarred: (uri) => uri === STARRED });
    const { rerender } = render(
      <StarredContext.Provider value={value}>
        <StarMark itemUri={STARRED} />
      </StarredContext.Provider>,
    );
    const mark = screen.getByRole('img', { name: 'Starred' });
    expect(mark).toHaveClass('odl-star-mark');
    expect(mark).toHaveAttribute('title', 'Starred');
    expect(mark.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');

    rerender(
      <StarredContext.Provider value={value}>
        <StarMark itemUri="https://alice.example/other/" />
      </StarredContext.Provider>,
    );
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('draws nothing outside a provider', () => {
    render(<StarMark itemUri={STARRED} />);
    expect(screen.queryByRole('img')).toBeNull();
  });
});
