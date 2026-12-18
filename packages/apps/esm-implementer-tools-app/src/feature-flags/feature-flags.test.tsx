import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { featureFlagsStore, setFeatureFlag } from '@openmrs/esm-framework/src/internal';
import { FeatureFlags } from './feature-flags.component';

const mockSetFeatureFlag = vi.mocked(setFeatureFlag);

describe('FeatureFlags', () => {
  beforeEach(() => {
    featureFlagsStore.setState({ flags: {} });
  });

  afterEach(() => {
    featureFlagsStore.setState({ flags: {} });
  });

  it('displays site-configured flags with disabled toggles and a site configuration badge', async () => {
    const user = userEvent.setup();

    featureFlagsStore.setState({
      flags: {
        'site-enabled-flag': {
          enabled: true,
          label: 'Site Enabled Flag',
          description: 'Forced on via site configuration',
          isSiteConfigured: true,
        },
        'site-rollback-flag': {
          enabled: false,
          label: 'Site Rollback Flag',
          description: 'Forced off via site configuration',
          isSiteConfigured: true,
        },
        'local-flag': {
          enabled: false,
          label: 'Local Browser Flag',
          description: 'Toggleable per browser',
          isSiteConfigured: false,
        },
      },
    });

    render(<FeatureFlags />);

    const siteEnabledRow = screen.getByRole('row', { name: /Site Enabled Flag/i });
    const siteEnabledToggle = within(siteEnabledRow).getByRole('switch');
    expect(siteEnabledToggle).toBeDisabled();
    expect(siteEnabledToggle).toBeChecked();
    expect(within(siteEnabledRow).getByText('Set by site configuration')).toBeInTheDocument();

    const siteRollbackRow = screen.getByRole('row', { name: /Site Rollback Flag/i });
    const siteRollbackToggle = within(siteRollbackRow).getByRole('switch');
    expect(siteRollbackToggle).toBeDisabled();
    expect(siteRollbackToggle).not.toBeChecked();
    expect(within(siteRollbackRow).getByText('Set by site configuration')).toBeInTheDocument();

    await user.click(siteEnabledToggle);
    await user.click(siteRollbackToggle);
    expect(mockSetFeatureFlag).not.toHaveBeenCalled();
  });

  it('keeps unconfigured flags toggleable per browser', async () => {
    const user = userEvent.setup();

    featureFlagsStore.setState({
      flags: {
        'local-flag': {
          enabled: false,
          label: 'Local Browser Flag',
          description: 'Toggleable per browser',
        },
      },
    });

    render(<FeatureFlags />);

    const localRow = screen.getByRole('row', { name: /Local Browser Flag/i });
    const localToggle = within(localRow).getByRole('switch');
    expect(localToggle).toBeEnabled();
    expect(localToggle).not.toBeChecked();
    expect(within(localRow).queryByText('Set by site configuration')).not.toBeInTheDocument();

    await user.click(localToggle);
    expect(mockSetFeatureFlag).toHaveBeenCalledTimes(1);
    expect(mockSetFeatureFlag).toHaveBeenCalledWith('local-flag', true);
  });

  it('reactively updates rows when featureFlagsStore changes', () => {
    featureFlagsStore.setState({
      flags: {
        'dynamic-flag': {
          enabled: true,
          label: 'Dynamic Flag',
          description: 'Initially toggled locally',
          isSiteConfigured: false,
        },
      },
    });

    render(<FeatureFlags />);

    const row = screen.getByRole('row', { name: /Dynamic Flag/i });
    expect(within(row).getByRole('switch')).toBeEnabled();
    expect(within(row).getByRole('switch')).toBeChecked();
    expect(within(row).queryByText('Set by site configuration')).not.toBeInTheDocument();

    act(() => {
      featureFlagsStore.setState({
        flags: {
          'dynamic-flag': {
            enabled: false,
            label: 'Dynamic Flag',
            description: 'Initially toggled locally',
            isSiteConfigured: true,
          },
        },
      });
    });

    expect(within(row).getByRole('switch')).toBeDisabled();
    expect(within(row).getByRole('switch')).not.toBeChecked();
    expect(within(row).getByText('Set by site configuration')).toBeInTheDocument();
  });
});
