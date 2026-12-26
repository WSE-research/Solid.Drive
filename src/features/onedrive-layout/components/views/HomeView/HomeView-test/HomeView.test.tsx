import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

const props = vi.hoisted(() => ({ folders: null as unknown, starred: null as unknown }));
vi.mock('../HomeView-file/RecentFoldersSection', () => ({
  RecentFoldersSection: (received: unknown) => {
    props.folders = received;
    return <section data-section="folders" />;
  },
}));
vi.mock('../HomeView-file/SharedWithYouSection', () => ({
  SharedWithYouSection: () => <section data-section="shared" />,
}));
vi.mock('../HomeView-file/StarredSection', () => ({
  StarredSection: (received: unknown) => {
    props.starred = received;
    return <section data-section="starred" />;
  },
}));

import { HomeView } from '../index';

describe('HomeView', () => {
  it('shows the folders, the recently shared items and the starred items, in this order', () => {
    const onOpenFolder = vi.fn();
    const { container } = render(
      <HomeView storageRootUri="https://alice.example/" catalogUri="https://alice.example/catalog.ttl" onOpenFolder={onOpenFolder} />,
    );
    const view = container.querySelector('onedrive-view');
    expect(view).toHaveAttribute('data-view-id', 'home');
    expect([...container.querySelectorAll('section')].map((section) => section.getAttribute('data-section'))).toEqual([
      'folders',
      'shared',
      'starred',
    ]);
    expect(props.folders).toEqual({
      storageRootUri: 'https://alice.example/',
      catalogUri: 'https://alice.example/catalog.ttl',
      onOpenFolder,
    });
    expect(props.starred).toEqual({ onOpenFolder });
  });
});
