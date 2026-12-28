import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import type { CatalogEntry } from '@/types';

vi.mock('react-i18next', () => ({
  useTranslation: () => [(_key: string, fallback?: string) => fallback ?? _key],
}));

import { RecentPeriodTable } from '../RecentView-file/RecentPeriodTable';

const NOW = new Date(2026, 11, 23, 15, 0);

const makeEntry = (index: number, modified: Date, overrides: Partial<CatalogEntry> = {}): CatalogEntry => ({
  uri: `https://owner.example/my-solid-app/file-${index}/index.ttl`,
  conformsTo: 'http://schema.org/DigitalDocument',
  title: `File ${index}`,
  description: '',
  modified: modified.toISOString(),
  publisher: 'https://owner.example/profile/card#me',
  mediaType: 'application/pdf',
  byteSize: 1,
  accessURL: '',
  ...overrides,
});

/** Entries one hour apart, newest first, starting at 14:00 today. */
const hourly = (count: number): CatalogEntry[] =>
  Array.from({ length: count }, (_unused, index) => makeEntry(index, new Date(2026, 11, 23, 14 - index)));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RecentPeriodTable', () => {
  it('names the date column after what it shows, the last change, and not "Opened"', () => {
    render(<RecentPeriodTable entries={hourly(1)} shown={50} onShowMore={vi.fn()} ownerName="Alice" onOpen={vi.fn()} now={NOW} />);
    expect(screen.getByText('Name')).toBeInTheDocument();
    expect(screen.getByText('Modified')).toBeInTheDocument();
    expect(screen.getByText('Owner')).toBeInTheDocument();
    expect(screen.queryByText('Opened')).not.toBeInTheDocument();
  });

  it('lists the items under period headings, newest first, and leaves out empty periods', () => {
    const entries = [
      makeEntry(1, new Date(2026, 11, 23, 9)),
      makeEntry(2, new Date(2026, 11, 22, 9)),
      makeEntry(3, new Date(2026, 5, 1)),
      makeEntry(4, new Date(2024, 0, 1)),
    ];
    const { container } = render(
      <RecentPeriodTable entries={entries} shown={50} onShowMore={vi.fn()} ownerName="Alice" onOpen={vi.fn()} now={NOW} />,
    );
    expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual([
      'Today',
      'Yesterday',
      'Earlier this year',
      'Older',
    ]);
    const groups = [...container.querySelectorAll('recent-files-group')];
    expect(groups.map((group) => group.getAttribute('data-period'))).toEqual(['today', 'yesterday', 'thisYear', 'older']);
    expect(within(groups[0] as HTMLElement).getByText('File 1')).toBeInTheDocument();
    expect(within(groups[3] as HTMLElement).getByText('File 4')).toBeInTheDocument();
  });

  it('shows only the first rows it is told to, and a Show more button where nothing watches the scrolling', () => {
    const onShowMore = vi.fn();
    render(<RecentPeriodTable entries={hourly(60)} shown={50} onShowMore={onShowMore} ownerName="Alice" onOpen={vi.fn()} now={NOW} />);
    expect(screen.getAllByRole('row')).toHaveLength(50);
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(onShowMore).toHaveBeenCalledTimes(1);
  });

  it('offers no more rows once all are shown', () => {
    const { container } = render(
      <RecentPeriodTable entries={hourly(10)} shown={50} onShowMore={vi.fn()} ownerName="Alice" onOpen={vi.fn()} now={NOW} />,
    );
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
    expect(container.querySelector('recent-files-sentinel')).toBeNull();
  });

  it('adds the next rows when the end of the list scrolls into view', () => {
    const observers: { callback: IntersectionObserverCallback; targets: Element[]; disconnected: boolean }[] = [];
    class FakeObserver {
      private readonly record: (typeof observers)[number];
      constructor(callback: IntersectionObserverCallback) {
        this.record = { callback, targets: [], disconnected: false };
        observers.push(this.record);
      }
      observe(target: Element) {
        this.record.targets.push(target);
      }
      disconnect() {
        this.record.disconnected = true;
      }
    }
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    const onShowMore = vi.fn();
    const { container } = render(
      <RecentPeriodTable entries={hourly(60)} shown={50} onShowMore={onShowMore} ownerName="Alice" onOpen={vi.fn()} now={NOW} />,
    );
    const sentinel = container.querySelector('recent-files-sentinel');
    expect(sentinel).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
    const observer = observers[observers.length - 1];
    expect(observer.targets).toEqual([sentinel]);

    act(() => observer.callback([{ isIntersecting: false } as IntersectionObserverEntry], observer as unknown as IntersectionObserver));
    expect(onShowMore).not.toHaveBeenCalled();
    act(() => observer.callback([{ isIntersecting: true } as IntersectionObserverEntry], observer as unknown as IntersectionObserver));
    expect(onShowMore).toHaveBeenCalledTimes(1);
    expect(observer.disconnected).toBe(true);
  });

  it('opens the clicked row', () => {
    const onOpen = vi.fn();
    const entries = hourly(2);
    render(<RecentPeriodTable entries={entries} shown={50} onShowMore={vi.fn()} ownerName="Alice" onOpen={onOpen} now={NOW} />);
    fireEvent.click(screen.getByText('File 1'));
    expect(onOpen).toHaveBeenCalledWith(entries[1]);
  });
});
