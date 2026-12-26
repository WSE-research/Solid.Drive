import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/features/onedrive-layout/hooks/useStyleLabel', () => ({
  useStyleLabel: () => (_key: string, fallback: string) => fallback,
}));

import { HomeSection, HomeSectionNote } from '../HomeView-file/HomeSection';

const Broken = () => {
  throw new Error('broken');
};

describe('HomeSection', () => {
  it('is a region named by its heading, with a See all button that opens its destination', () => {
    const onSeeAll = vi.fn();
    render(
      <HomeSection id="folders" title="Recently changed folders" onSeeAll={onSeeAll}>
        <p>content</p>
      </HomeSection>,
    );
    const region = screen.getByRole('region', { name: 'Recently changed folders' });
    expect(region).toHaveAttribute('data-section', 'folders');
    expect(screen.getByRole('heading', { level: 2, name: 'Recently changed folders' })).toBeInTheDocument();
    expect(screen.getByText('content')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'See all' }));
    expect(onSeeAll).toHaveBeenCalledTimes(1);
  });

  it('shows a short message when its content fails, and keeps its heading and See all', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <>
        <HomeSection id="broken" title="Broken" onSeeAll={vi.fn()}>
          <Broken />
        </HomeSection>
        <HomeSection id="fine" title="Fine" onSeeAll={vi.fn()}>
          <p>still here</p>
        </HomeSection>
      </>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('This section could not be shown.');
    expect(screen.getByRole('heading', { name: 'Broken' })).toBeInTheDocument();
    expect(screen.getByText('still here')).toBeInTheDocument();
    vi.mocked(console.error).mockRestore();
  });
});

describe('HomeSectionNote', () => {
  it('announces a problem, and shows a plain note without announcing it', () => {
    const { rerender } = render(<HomeSectionNote kind="problem">failed</HomeSectionNote>);
    expect(screen.getByRole('status')).toHaveTextContent('failed');
    rerender(<HomeSectionNote kind="note">empty</HomeSectionNote>);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('empty')).toHaveClass('odl-home-section__note');
  });
});
