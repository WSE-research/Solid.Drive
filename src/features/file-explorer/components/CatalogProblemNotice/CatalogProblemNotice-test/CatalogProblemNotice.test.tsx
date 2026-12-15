import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('react-i18next', () => ({
  useTranslation: () => [(key: string, options?: Record<string, unknown>) => `${key}:${JSON.stringify(options)}`],
}));

import { CatalogProblemNotice } from '../CatalogProblemNotice-file/CatalogProblemNotice';

const catalogUri = 'https://pod.example/catalog.ttl';

describe('CatalogProblemNotice', () => {
  it('renders nothing when the catalog has no problem', () => {
    const { container } = render(<CatalogProblemNotice problem={null} catalogUri={catalogUri} />);

    expect(container).toBeEmptyDOMElement();
  });

  it.each(['unreadable', 'damaged', 'not-a-catalog'] as const)('says what is wrong with a catalog that is %s, naming its address', (problem) => {
    render(<CatalogProblemNotice problem={problem} catalogUri={catalogUri} />);

    expect(screen.getByRole('alert')).toHaveTextContent(`fileExplorer.catalogProblem.${problem}:{"catalog":"${catalogUri}"}`);
  });

  it('still says it when the address is not known yet', () => {
    render(<CatalogProblemNotice problem="damaged" catalogUri={undefined} />);

    expect(screen.getByRole('alert')).toHaveTextContent('fileExplorer.catalogProblem.damaged:{"catalog":""}');
  });
});
