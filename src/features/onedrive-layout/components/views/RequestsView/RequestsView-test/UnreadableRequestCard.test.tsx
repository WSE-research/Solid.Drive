import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { AccessRequest } from '@/infrastructure/inbox/inboxAccess';

vi.mock('react-i18next', () => ({
  useTranslation: () => [(_key: string, fallback?: string) => fallback ?? _key],
}));

import { UnreadableRequestCard } from '../RequestsView-file/UnreadableRequestCard';

const request: AccessRequest = {
  messageUri: 'urn:msg:1',
  requesterWebId: 'https://alice.example/profile/card#me',
  accessTo: 'https://owner.example/files/photo/',
  requestType: 'file',
  timestamp: '',
};

describe('UnreadableRequestCard', () => {
  it('says that the request could not be displayed and shows nothing of it', () => {
    render(<UnreadableRequestCard request={request} busy={false} onDeny={vi.fn()} />);

    const card = screen.getByTestId('request-card');
    expect(card).toHaveTextContent('This request could not be displayed.');
    expect(card.getAttribute('data-unreadable')).toBe('true');
    expect(card).not.toHaveTextContent('alice');
    expect(card).not.toHaveTextContent('photo');
  });

  it('offers Deny and no Approve', () => {
    const onDeny = vi.fn();
    render(<UnreadableRequestCard request={request} busy={false} onDeny={onDeny} />);

    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }));
    expect(onDeny).toHaveBeenCalledWith(request);
  });

  it('disables Deny and tags the card while the request is being processed', () => {
    render(<UnreadableRequestCard request={request} busy onDeny={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Deny' })).toBeDisabled();
    expect(screen.getByTestId('request-card').getAttribute('data-busy')).toBe('true');
  });
});
