import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Worklist, WorklistSection, WorklistTile } from './worklist.component';

describe('WorklistTile', () => {
  it('links to its list, showing the count, title and description', () => {
    render(
      <WorklistTile title="Lost to follow-up" count={12} description="No visit in 6 months" to="/home/worklists" />,
    );

    const link = screen.getByRole('link', { name: /12\s*lost to follow-up\s*no visit in 6 months/i });
    expect(link).toHaveAttribute('href', '/home/worklists');
  });

  it('shows a count of zero rather than a skeleton', () => {
    render(<WorklistTile title="Overdue" count={0} to="/home/worklists" />);

    expect(screen.getByRole('link', { name: /0\s*overdue/i })).toBeInTheDocument();
  });

  it('is coloured by its status, neutral by default', () => {
    const { rerender } = render(<WorklistTile title="Overdue" count={3} to="/x" status="critical" />);
    expect(screen.getByRole('link').className).toMatch(/critical/);

    rerender(<WorklistTile title="Overdue" count={3} to="/x" />);
    expect(screen.getByRole('link').className).toMatch(/neutral/);
    expect(screen.getByRole('link').className).not.toMatch(/critical/);
  });

  it('shows a skeleton and no number while the count is loading', () => {
    const { container } = render(<WorklistTile title="Overdue" to="/x" />);

    expect(screen.getByRole('link', { name: 'Loading Overdue' })).toBeInTheDocument();
    // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
    expect(container.querySelector('.cds--skeleton__text')).toBeInTheDocument();
    expect(screen.queryByText(/\d/)).not.toBeInTheDocument();
  });

  it('says it could not load, and shows no count, when the list failed', () => {
    render(<WorklistTile title="Overdue" count={5} error={new Error('500')} to="/x" />);

    expect(screen.getByText('Could not load this list')).toBeInTheDocument();
    expect(screen.getByText('-')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByText('5')).not.toBeInTheDocument();
  });

  it('is a button pressed when chosen, and not pressed otherwise', () => {
    const { rerender } = render(<WorklistTile title="Overdue" count={3} selected onSelect={vi.fn()} />);
    expect(screen.getByRole('button', { name: /overdue/i })).toHaveAttribute('aria-pressed', 'true');

    rerender(<WorklistTile title="Overdue" count={3} selected={false} onSelect={vi.fn()} />);
    expect(screen.getByRole('button', { name: /overdue/i })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('is chosen by a click, and by Enter or Space from the keyboard', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<WorklistTile title="Overdue" count={3} onSelect={onSelect} />);

    await user.click(screen.getByRole('button', { name: /overdue/i }));
    expect(onSelect).toHaveBeenCalledTimes(1);

    await user.tab();
    await user.tab({ shift: true });
    expect(screen.getByRole('button', { name: /overdue/i })).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onSelect).toHaveBeenCalledTimes(3);
  });
});

describe('Worklist', () => {
  const list = <p>The patients</p>;

  it('shows a link tile, and not its list, in the tile view', () => {
    render(<Worklist state={{ view: 'tile', to: '/home/worklists?list=a' }} title="Overdue" count={2} list={list} />);

    expect(screen.getByRole('link', { name: /2\s*overdue/i })).toHaveAttribute('href', '/home/worklists?list=a');
    expect(screen.queryByText('The patients')).not.toBeInTheDocument();
  });

  it('shows a choice, and not its list, in the choice view, choosing it on click', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Worklist state={{ view: 'choice', selected: true, onSelect }} title="Overdue" count={2} list={list} />);

    const choice = screen.getByRole('button', { name: /2\s*overdue/i });
    expect(choice).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('The patients')).not.toBeInTheDocument();
    await user.click(choice);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('shows only its list in the list view', () => {
    render(<Worklist state={{ view: 'list' }} title="Overdue" count={2} list={list} />);

    expect(screen.getByText('The patients')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('passes its status, description and error to its tile', () => {
    render(
      <Worklist
        state={{ view: 'tile', to: '/x' }}
        title="Overdue"
        description="Past their review date"
        status="warning"
        error={new Error('500')}
        list={list}
      />,
    );

    expect(screen.getByRole('link').className).toMatch(/warning/);
    expect(screen.getByText('Past their review date')).toBeInTheDocument();
    expect(screen.getByText('Could not load this list')).toBeInTheDocument();
  });
});

describe('WorklistSection', () => {
  it('shows its title as a heading, its actions and its content', () => {
    render(
      <WorklistSection title="Overdue" actions={<button>Download</button>}>
        <p>The patients</p>
      </WorklistSection>,
    );

    expect(screen.getByRole('heading', { name: 'Overdue' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(screen.getByText('The patients')).toBeInTheDocument();
  });

  it('shows no actions when none are given', () => {
    render(
      <WorklistSection title="Overdue">
        <p>The patients</p>
      </WorklistSection>,
    );

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
