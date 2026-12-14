import React from 'react';
import { SWRConfig } from 'swr';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSessionStore as getRealSessionStore } from '@openmrs/esm-api';
import { resetConfigSystem } from '@openmrs/esm-config';
import { getAssignedExtensions, registerExtensionSlot, reset } from '@openmrs/esm-extensions';
import { featureFlagsStore, getFeatureFlag, setFeatureFlag } from '@openmrs/esm-feature-flags';
import {
  ExtensionSlot,
  getDefaultsFromConfigSchema,
  getSessionStore,
  useConfig,
  useLayoutType,
  usePatient,
} from '@openmrs/esm-framework';
import { mockSessionStore } from '@openmrs/esm-api/mock';
import { registerApp } from '@openmrs/esm-routes';
import { configSchema, type OmnibarConfig } from '../config-schema';
import Omnibar from '../omnibar/omnibar.extension';
import QueryResultsLink from '../query-results/query-results-link';
import QueryResultsPage from '../query-results/query-results.page';
import omnibarRoutes from '../routes.json';
import omnibarPackage from '../../package.json';

/**
 * Tests the omnibar feature flag through the real framework registration, feature-flag, and
 * extension stores (`@openmrs/esm-routes`, `@openmrs/esm-feature-flags`, `@openmrs/esm-extensions`),
 * verifying both the default disabled state and the enabled state across the top bar, shortcuts,
 * and patient chart Query results section.
 */

const slotComponents = vi.hoisted(() => new Map<string, React.ComponentType<Record<string, unknown>>>());

vi.mock('@openmrs/esm-framework', async (importOriginal) => {
  const framework = await importOriginal<typeof import('@openmrs/esm-framework')>();
  const { createContext, createElement, useContext, useMemo, useSyncExternalStore } = await import('react');
  const { getAssignedExtensions: getRealAssignedExtensions, getExtensionStore } =
    await import('@openmrs/esm-extensions');

  const emptySlot = Object.freeze({ candidateExtensions: [] });
  const ExtensionName = createContext('');

  const useRealAssignedExtensions = (slotName: string) => {
    const store = getExtensionStore();
    const slotState = useSyncExternalStore(
      (listener) => store.subscribe(listener),
      () => store.getState().slots?.[slotName] ?? emptySlot,
    );
    return useMemo(() => (slotState ? getRealAssignedExtensions(slotName) : []), [slotName, slotState]);
  };

  const Extension = ({ state }: { state?: Record<string, unknown> }) => {
    const Component = slotComponents.get(useContext(ExtensionName));
    return Component ? createElement(Component, state) : null;
  };

  return {
    ...framework,
    useAssignedExtensions: useRealAssignedExtensions,
    ExtensionSlot: ({
      name,
      select = (extensions) => extensions,
      children,
      state,
    }: {
      name: string;
      select?: (
        extensions: ReturnType<typeof getRealAssignedExtensions>,
      ) => ReturnType<typeof getRealAssignedExtensions>;
      children?:
        | React.ReactNode
        | ((
            extension: ReturnType<typeof getRealAssignedExtensions>[number],
            state?: Record<string, unknown>,
          ) => React.ReactNode);
      state?: Record<string, unknown>;
    }) =>
      select(useRealAssignedExtensions(name)).map((extension) =>
        createElement(
          ExtensionName.Provider,
          { key: extension.id, value: extension.name },
          (typeof children === 'function' ? children(extension, state) : children) ??
            createElement(Extension, { state }),
        ),
      ),
    Extension,
    DashboardExtension: ({ basePath, path, title }: { basePath?: string; path: string; title: string }) =>
      createElement('a', { href: `${basePath}/${encodeURIComponent(path)}` }, title),
  };
});

const topBarSlot = 'top-nav-actions-slot';
const chartDashboardSlot = 'patient-chart-dashboard-slot';
const queryResultsDashboardSlot = 'omnibar-query-results-dashboard-slot';
const providersSlot = 'omnibar-providers-slot';
const queryResultsSlot = 'omnibar-query-results-slot';
const patientUuid = '8673ee4f-e2ab-4077-ba55-4980f408773e';
const chartBasePath = `/openmrs/spa/patient/${patientUuid}/chart`;

const patient = { name: [{ given: ['Humprey'], family: 'Doe' }] } as fhir.Patient;

const flushExtensionStore = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });

const toggleOmnibarFlag = async (enabled: boolean) => {
  await act(async () => {
    setFeatureFlag('omnibar', enabled);
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
};

const signInRealSession = () =>
  getRealSessionStore().setState({
    loaded: true,
    session: {
      authenticated: true,
      sessionId: 'session',
      user: {
        uuid: 'user',
        privileges: [
          { uuid: 'Get Patients', display: 'Get Patients' },
          { uuid: 'Get Observations', display: 'Get Observations' },
        ],
        roles: [],
      },
    },
  } as never);

const dispatchShortcut = (init: KeyboardEventInit) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
};

const renderFlagGatedSlots = () =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <ExtensionSlot name={topBarSlot} />
      <ExtensionSlot name={chartDashboardSlot} state={{ basePath: chartBasePath }} />
      <ExtensionSlot name={queryResultsDashboardSlot} state={{ patientUuid, patient }} />
    </SWRConfig>,
  );

describe('omnibar feature flag (O3-6416)', () => {
  beforeAll(() => vi.stubGlobal('fetch', () => new Promise(() => {})));
  afterAll(() => vi.unstubAllGlobals());

  beforeEach(() => {
    reset();
    resetConfigSystem();
    window.localStorage.clear();
    featureFlagsStore.setState({ flags: {} });

    slotComponents.clear();
    slotComponents.set('omnibar', Omnibar as unknown as React.ComponentType<Record<string, unknown>>);
    slotComponents.set(
      'omnibar-query-results-dashboard',
      QueryResultsLink as unknown as React.ComponentType<Record<string, unknown>>,
    );
    slotComponents.set(
      'omnibar-query-results-page',
      QueryResultsPage as unknown as React.ComponentType<Record<string, unknown>>,
    );

    vi.mocked(useLayoutType).mockReturnValue('small-desktop');
    vi.mocked(useConfig<OmnibarConfig>).mockReturnValue(getDefaultsFromConfigSchema(configSchema) as OmnibarConfig);
    vi.mocked(usePatient).mockReturnValue({
      isLoading: false,
      patient,
      patientUuid,
      error: null,
    });
    vi.mocked(getSessionStore).mockReturnValue(mockSessionStore);
    mockSessionStore.setState({
      loaded: true,
      session: { authenticated: true, sessionId: 'session', user: { uuid: 'user' } },
    } as never);
    signInRealSession();

    registerApp(omnibarPackage.name, omnibarRoutes);
    registerExtensionSlot('@openmrs/esm-primary-navigation-app', topBarSlot);
    registerExtensionSlot('@openmrs/esm-patient-chart-app', chartDashboardSlot);
    registerExtensionSlot(omnibarPackage.name, queryResultsDashboardSlot);
    registerExtensionSlot(omnibarPackage.name, providersSlot);
    registerExtensionSlot(omnibarPackage.name, queryResultsSlot);
  });

  afterEach(() => {
    window.history.pushState({}, '', '/');
    window.localStorage.clear();
    featureFlagsStore.setState({ flags: {} });
  });

  it('declares the omnibar feature flag in routes.json, off by default, and preserves an enabled flag on re-registration', async () => {
    const flag = featureFlagsStore.getState().flags.omnibar;
    expect(flag).toBeDefined();
    expect(flag.enabled).toBe(false);
    expect(flag.label).toBe('Omnibar');
    expect(flag.description).toBeTruthy();
    expect(getFeatureFlag('omnibar')).toBe(false);

    await toggleOmnibarFlag(true);
    expect(window.localStorage.getItem('openmrs:feature-flag:omnibar')).toBe('true');

    // Reloading/re-registering the app must keep an implementer's enabled setting intact.
    registerApp(omnibarPackage.name, omnibarRoutes);
    expect(getFeatureFlag('omnibar')).toBe(true);
  });

  it('excludes the top-bar omnibar and Query results extensions while off, includes them when enabled, and keeps internal slots registered', async () => {
    await flushExtensionStore();

    expect(getAssignedExtensions(topBarSlot)).toEqual([]);
    expect(getAssignedExtensions(chartDashboardSlot)).toEqual([]);
    expect(getAssignedExtensions(queryResultsDashboardSlot)).toEqual([]);
    expect(getAssignedExtensions(providersSlot).map((extension) => extension.name)).toEqual([
      'omnibar-patient-search-provider',
      'omnibar-chart-lookup-provider',
      'omnibar-destinations-provider',
    ]);
    expect(getAssignedExtensions(queryResultsSlot).map((extension) => extension.name)).toEqual([
      'omnibar-chart-values-view',
    ]);

    await toggleOmnibarFlag(true);

    expect(getAssignedExtensions(topBarSlot).map((extension) => extension.name)).toEqual(['omnibar']);
    expect(getAssignedExtensions(chartDashboardSlot)).toEqual([
      expect.objectContaining({
        name: 'omnibar-query-results-dashboard',
        featureFlag: 'omnibar',
        meta: expect.objectContaining({
          slot: queryResultsDashboardSlot,
          path: 'query-results',
          title: 'Query results',
        }),
      }),
    ]);
    expect(getAssignedExtensions(queryResultsDashboardSlot).map((extension) => extension.name)).toEqual([
      'omnibar-query-results-page',
    ]);
  });

  it.each(['field', 'icon'] as const)(
    'renders nothing in %s mode (including direct Query results URLs) and ignores Ctrl+K, Cmd+K, and "/" while off',
    async (appearance) => {
      vi.mocked(useConfig<OmnibarConfig>).mockReturnValue({
        ...(getDefaultsFromConfigSchema(configSchema) as OmnibarConfig),
        appearance,
      });
      await flushExtensionStore();
      window.history.pushState({}, '', `${chartBasePath}/query-results?q=cd4`);

      renderFlagGatedSlots();

      expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
      expect(screen.queryByTestId('searchPatientIcon')).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Query results' })).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Results for “cd4”' })).not.toBeInTheDocument();
      expect(screen.queryByText(/search .* chart from the search bar/i)).not.toBeInTheDocument();

      expect(dispatchShortcut({ key: 'k', ctrlKey: true }).defaultPrevented).toBe(false);
      expect(dispatchShortcut({ key: 'k', metaKey: true }).defaultPrevented).toBe(false);
      expect(dispatchShortcut({ key: '/' }).defaultPrevented).toBe(false);

      expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    },
  );

  it('renders the top bar omnibar (with Ctrl/Cmd+K and "/") and Query results section when turned on, and hides them when turned off again', async () => {
    const user = userEvent.setup();
    await flushExtensionStore();
    window.history.pushState({}, '', `${chartBasePath}/query-results`);

    renderFlagGatedSlots();

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();

    await toggleOmnibarFlag(true);

    const input = await screen.findByRole('combobox');
    expect(input).toHaveAttribute('aria-expanded', 'false');

    const link = screen.getByRole('link', { name: 'Query results' });
    expect(link).toHaveAttribute('href', `${chartBasePath}/query-results`);
    expect(screen.getByText(/Search Humprey Doe’s chart from the search bar at the top/i)).toBeInTheDocument();

    await user.keyboard('{Control>}k{/Control}');
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('aria-expanded', 'true');

    await user.keyboard('{Escape}');
    expect(input).toHaveAttribute('aria-expanded', 'false');

    await user.keyboard('{Meta>}k{/Meta}');
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('aria-expanded', 'true');

    await user.keyboard('{Escape}');
    expect(input).toHaveAttribute('aria-expanded', 'false');

    link.focus();
    await user.keyboard('/');
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('aria-expanded', 'true');
    expect(input).toHaveValue('/');

    await toggleOmnibarFlag(false);

    await waitFor(() => expect(screen.queryByRole('combobox')).not.toBeInTheDocument());
    expect(screen.queryByRole('link', { name: 'Query results' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Search Humprey Doe’s chart from the search bar/i)).not.toBeInTheDocument();

    expect(dispatchShortcut({ key: 'k', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(dispatchShortcut({ key: 'k', metaKey: true }).defaultPrevented).toBe(false);
    expect(dispatchShortcut({ key: '/' }).defaultPrevented).toBe(false);
  });

  it('renders the Query results heading for an active query only while the flag is enabled, and supports icon trigger mode', async () => {
    const user = userEvent.setup();
    vi.mocked(useConfig<OmnibarConfig>).mockReturnValue({
      ...(getDefaultsFromConfigSchema(configSchema) as OmnibarConfig),
      appearance: 'icon',
    });
    await flushExtensionStore();
    window.history.pushState({}, '', `${chartBasePath}/query-results?q=cd4`);

    renderFlagGatedSlots();
    expect(screen.queryByTestId('searchPatientIcon')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Results for “cd4”' })).not.toBeInTheDocument();

    await toggleOmnibarFlag(true);

    const iconTrigger = await screen.findByTestId('searchPatientIcon');
    expect(screen.getByRole('heading', { name: 'Results for “cd4”' })).toBeInTheDocument();

    await user.click(iconTrigger);
    expect(screen.getByRole('combobox')).toHaveFocus();

    await toggleOmnibarFlag(false);

    await waitFor(() => expect(screen.queryByTestId('searchPatientIcon')).not.toBeInTheDocument());
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Results for “cd4”' })).not.toBeInTheDocument();
  });
});
