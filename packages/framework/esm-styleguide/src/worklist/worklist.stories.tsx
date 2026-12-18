import React, { useState } from 'react';
import type { Meta, StoryObj } from 'storybook-react-rsbuild';
import { Worklist, WorklistSection, WorklistTile } from './worklist.component';

const meta: Meta<typeof WorklistTile> = {
  title: 'Components/Worklist',
  component: WorklistTile,
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj<typeof WorklistTile>;

const narrow: Story['decorators'] = [
  (Story) => (
    <div style={{ maxWidth: '16rem' }}>
      <Story />
    </div>
  ),
];

export const LinkTile: Story = {
  decorators: narrow,
  args: {
    title: 'Lost to follow-up',
    count: 12,
    description: 'No visit in the last 6 months',
    status: 'critical',
    to: '#',
  },
};

export const Loading: Story = {
  decorators: narrow,
  args: {
    title: 'Lost to follow-up',
    status: 'critical',
    to: '#',
  },
};

export const LoadFailed: Story = {
  decorators: narrow,
  args: {
    title: 'Lost to follow-up',
    status: 'critical',
    error: new Error('Internal Server Error'),
    to: '#',
  },
};

export const Empty: Story = {
  decorators: narrow,
  args: {
    title: 'Review due',
    count: 0,
    status: 'warning',
    to: '#',
  },
};

export const SelectedChoice: Story = {
  decorators: narrow,
  args: {
    title: 'Review due',
    count: 4,
    status: 'warning',
    selected: true,
    onSelect: () => {},
  },
};

export const UnselectedChoice: Story = {
  decorators: narrow,
  args: {
    title: 'Review due',
    count: 4,
    status: 'warning',
    selected: false,
    onSelect: () => {},
  },
};

const lists = [
  { id: 'lost', title: 'Lost to follow-up', count: 12, status: 'critical' as const },
  {
    id: 'review',
    title: 'Review due',
    count: 4,
    status: 'warning' as const,
    description: 'Seen more than six months ago',
  },
  { id: 'new', title: 'New referrals', count: 0, status: 'neutral' as const },
  { id: 'results', title: 'Results to review', count: 3, status: 'neutral' as const },
];

function WorklistsPage() {
  const [chosen, setChosen] = useState(lists[0].id);
  const chosenList = lists.find((list) => list.id === chosen) ?? lists[0];
  return (
    <div style={{ display: 'grid', gap: '1rem' }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 12rem))',
          gridAutoRows: '1fr',
          gap: '0.5rem',
        }}
      >
        {lists.map((list) => (
          <Worklist
            key={list.id}
            state={{ view: 'choice', selected: list.id === chosen, onSelect: () => setChosen(list.id) }}
            title={list.title}
            count={list.count}
            description={list.description}
            status={list.status}
          />
        ))}
      </div>
      <Worklist
        state={{ view: 'list' }}
        title={chosenList.title}
        list={
          <WorklistSection title={chosenList.title} actions={<button type="button">Download</button>}>
            <p style={{ padding: '1rem' }}>{`The ${chosenList.count} patients on this list.`}</p>
          </WorklistSection>
        }
      />
    </div>
  );
}

export const ListView: StoryObj = {
  decorators: [
    (Story) => (
      <div style={{ maxWidth: '40rem' }}>
        <Story />
      </div>
    ),
  ],
  render: () => <WorklistsPage />,
};
