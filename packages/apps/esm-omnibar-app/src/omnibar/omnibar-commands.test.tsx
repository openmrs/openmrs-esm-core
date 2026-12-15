import React, { useEffect } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getDefaultsFromConfigSchema,
  getSessionStore,
  interpolateUrl,
  navigate,
  translateFrom,
  useAssignedExtensions,
  useConfig,
  useLayoutType,
  usePatient,
  usePrimaryIdentifierCode,
} from '@openmrs/esm-framework';
// The framework mock re-exports this module, so this is the store getSessionStore returns.
import { mockSessionStore } from '@openmrs/esm-api/mock';
import { configSchema, type CommandConfig, type OmnibarConfig } from '../config-schema';
import routes from '../routes.json';
import en from '../../translations/en.json';
import { takeSubmission } from '../query-results/submission';
import Omnibar from './omnibar.extension';
import DestinationsProvider from '../providers/destinations.provider';
import {
  OMNIBAR_QUERY_RESULTS_SLOT,
  type OmnibarProviderMeta,
  type OmnibarProviderProps,
  type OmnibarResult,
  type OmnibarViewMeta,
} from './types';

/**
 * A line the bar writes with its commands in `<bdi>`s, such as "Try /lab weight · /lab cd4", found by
 * its whole text: getByText alone reads only the text outside them. Each such line sets its own direction.
 */
const line = (text: string) => (_: string, element: Element | null) =>
  Boolean(element?.matches('[dir="auto"]')) && element?.textContent === text;

// As in omnibar.test.tsx: the framework mock's ExtensionSlot mounts nothing, so these behave like the
// real ones. `select` filters the assigned extensions and <Extension state> passes state as props.
const providerComponents = vi.hoisted(() => new Map<string, React.ComponentType<OmnibarProviderProps>>());

vi.mock('@openmrs/esm-framework', async (importOriginal) => {
  const framework = await importOriginal<typeof import('@openmrs/esm-framework')>();
  const { createContext, createElement, useContext } = await import('react');
  const ExtensionName = createContext('');
  const Extension = ({ state }) => {
    const Component = providerComponents.get(useContext(ExtensionName));
    return Component ? createElement(Component, state) : null;
  };
  return {
    ...framework,
    ExtensionSlot: ({ name, select = (extensions) => extensions, children, state }) =>
      select(framework.useAssignedExtensions(name)).map((extension) =>
        createElement(
          ExtensionName.Provider,
          { key: extension.id, value: extension.name },
          (typeof children === 'function' ? children(extension, state) : children) ??
            createElement(Extension, { state }),
        ),
      ),
    Extension,
  };
});

const omnibarModule = '@openmrs/esm-omnibar-app';
const chartPatient = '8673ee4f-e2ab-4077-ba55-4980f408773e';

interface TestProvider {
  name: string;
  meta: OmnibarProviderMeta;
  component: React.ComponentType<OmnibarProviderProps>;
  moduleName?: string;
}

/** Mounts these providers, and these Query results views, each in its own slot. */
function mount(
  providers: Array<TestProvider>,
  views: Array<{ name: string; meta: OmnibarViewMeta; moduleName?: string }> = [],
) {
  providerComponents.clear();
  for (const { name, component } of providers) {
    providerComponents.set(name, component);
  }
  const asExtension = ({ name, meta, moduleName = omnibarModule }) => ({
    id: name,
    name,
    moduleName,
    meta,
    config: null,
  });
  const providerExtensions = providers.map(asExtension);
  const viewExtensions = views.map(asExtension);
  vi.mocked(useAssignedExtensions).mockImplementation(
    (slot: string) => (slot === OMNIBAR_QUERY_RESULTS_SLOT ? viewExtensions : providerExtensions) as never,
  );
}

const views = routes.extensions
  .filter((extension) => extension.slot === OMNIBAR_QUERY_RESULTS_SLOT)
  .map((extension) => ({ name: extension.name, meta: extension.meta as OmnibarViewMeta }));

const withConfig = (
  changes: { enterBehavior?: 'submit' | 'open-highlight'; commands?: Array<Partial<CommandConfig>> } = {},
) => {
  const defaults = getDefaultsFromConfigSchema(configSchema) as OmnibarConfig;
  vi.mocked(useConfig<OmnibarConfig>).mockReturnValue({
    ...defaults,
    queryResults: { ...defaults.queryResults, enterBehavior: changes.enterBehavior ?? 'submit' },
    commands: (changes.commands as Array<CommandConfig>) ?? defaults.commands,
  });
};

/** The omnibar's own translations, as the app shell would load them for its module. */
const fromEn = (key: string) =>
  key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], en);

const landedOn = () => interpolateUrl(vi.mocked(navigate).mock.calls.at(-1)[0].to);
const queryResultsFor = (params: Record<string, string>) =>
  `/openmrs/spa/patient/${chartPatient}/chart/query-results?${new URLSearchParams(params)}`;

/** A provider that records every query and context it gets, and reports one row per query. */
function recording(name: string, rows: (query: string) => Array<OmnibarResult> = () => []) {
  const seen: Array<{ query: string; command?: string }> = [];
  const Recording: React.FC<OmnibarProviderProps> = ({ query, context, report }) => {
    useEffect(() => {
      seen.push({ query, command: context.command?.id });
      report({ query, title: name, status: 'ready', results: rows(query) });
    }, [query, context, report]);
    return null;
  };
  return { seen, component: Recording };
}

const row = (id: string, to = `/${id}`): OmnibarResult => ({ id, title: id, target: { type: 'navigate', to } });

const metaFor = (name: string) =>
  routes.extensions.find((extension) => extension.name === name).meta as OmnibarProviderMeta;

const inChart = () => window.history.pushState({}, '', `/openmrs/spa/patient/${chartPatient}/chart/Results`);

describe('slash commands in the bar', () => {
  beforeEach(() => {
    vi.mocked(useLayoutType).mockReturnValue('small-desktop');
    withConfig();
    vi.mocked(translateFrom).mockImplementation((moduleName: string, key: string, fallback?: string) => {
      const text = moduleName === omnibarModule ? fromEn(key) : undefined;
      return typeof text === 'string' ? text : (fallback ?? key);
    });
    vi.mocked(usePatient).mockReturnValue({
      patient: { id: chartPatient, name: [{ given: ['Jane'], family: 'Doe' }] },
      patientUuid: chartPatient,
      isLoading: false,
      error: null,
    } as never);
    vi.mocked(getSessionStore).mockReturnValue(mockSessionStore);
    mockSessionStore.setState({
      loaded: true,
      session: { authenticated: true, sessionId: 's', user: { uuid: 'nurse' } },
    } as never);
  });
  afterEach(() => window.history.pushState({}, '', '/'));

  const builtIns = (viewList = views) => {
    const patients = recording('Patients', (query) => [
      row(`patient-${query || 'recent'}`, '/openmrs/spa/patient/0c1d2e3f-4a5b-4c6d-8e7f-901234567890/chart'),
    ]);
    const labs = recording('In this chart', (query) => (query ? [row(`lab-${query}`)] : []));
    const pages = recording('Go to', (query) => (query ? [row(`page-${query}`)] : []));
    mount(
      [
        {
          name: 'omnibar-patient-search-provider',
          meta: metaFor('omnibar-patient-search-provider'),
          component: patients.component,
        },
        {
          name: 'omnibar-chart-lookup-provider',
          meta: metaFor('omnibar-chart-lookup-provider'),
          component: labs.component,
        },
        {
          name: 'omnibar-destinations-provider',
          meta: metaFor('omnibar-destinations-provider'),
          component: pages.component,
        },
      ],
      viewList,
    );
    return { patients, labs, pages };
  };

  describe('opening', () => {
    it('opens with "/" outside a field, with "/" in the field and the commands listed', async () => {
      const user = userEvent.setup();
      builtIns();
      render(<Omnibar />);

      await user.keyboard('/');

      expect(screen.getByRole('combobox')).toHaveValue('/');
      const list = screen.getByRole('listbox', { name: 'Commands' });
      expect(
        within(list)
          .getAllByRole('option')
          .map((option) => option.textContent),
      ).toEqual([
        expect.stringContaining('Patients'),
        expect.stringContaining('Pages'),
        expect.stringContaining('Chart values'),
      ]);
      expect(screen.getByText('↑ ↓ to move, Enter or Tab to choose a command, Esc to close')).toBeInTheDocument();
    });

    it('opens for plain text with Ctrl K', async () => {
      const user = userEvent.setup();
      builtIns();
      render(<Omnibar />);

      await user.keyboard('{Control>}k{/Control}');

      expect(screen.getByRole('combobox')).toHaveValue('');
      expect(screen.queryByRole('listbox', { name: 'Commands' })).not.toBeInTheDocument();
    });

    it('types "/" as text in the middle of a query', async () => {
      const user = userEvent.setup();
      const { patients } = builtIns();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), 'a/b');

      expect(screen.getByRole('combobox')).toHaveValue('a/b');
      expect(screen.queryByRole('listbox', { name: 'Commands' })).not.toBeInTheDocument();
      expect(patients.seen.at(-1)).toEqual({ query: 'a/b', command: undefined });
    });
  });

  describe('the list', () => {
    it('filters by alias prefix, and mounts no provider while it shows', async () => {
      const user = userEvent.setup();
      const { patients, labs } = builtIns();
      inChart();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/re');
      const options = within(screen.getByRole('listbox', { name: 'Commands' })).getAllByRole('option');
      expect(options).toHaveLength(1);
      expect(options[0]).toHaveTextContent('Chart values');
      expect(options[0]).toHaveTextContent('/lab /labs /results /obs /value');
      expect(options[0]).toHaveTextContent('Lab results and other values in this chart');
      expect(patients.seen.filter((seen) => seen.query.startsWith('/'))).toEqual([]);
      expect(labs.seen.filter((seen) => seen.query.startsWith('/'))).toEqual([]);
    });

    it('says plainly when the word names no command', async () => {
      const user = userEvent.setup();
      builtIns();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/zz');
      expect(screen.getByText(line('No command /zz'))).toBeInTheDocument();
      // In its own direction, so a right-to-left sentence can't move the slash to the end
      expect(screen.getByText('/zz').tagName).toBe('BDI');
    });

    it('greys out a command with no provider in this scope, says why, and won’t choose it', async () => {
      const user = userEvent.setup();
      const { labs } = builtIns();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/la');
      const lab = screen.getByRole('option', { name: /chart values/i });
      expect(lab).toHaveAttribute('aria-disabled', 'true');
      expect(lab).toHaveTextContent('Open a patient’s chart first');

      await user.click(lab);
      await user.keyboard('{Enter}');
      expect(screen.queryByText('Chart values', { selector: '[class*="commandChip"] *' })).not.toBeInTheDocument();
      expect(screen.getByRole('combobox')).toHaveValue('/la');

      // Typed in full, it stays text, and says why.
      await user.type(screen.getByRole('combobox'), 'b cd4');
      expect(screen.getByText('Chart values: Open a patient’s chart first')).toBeInTheDocument();
      expect(labs.seen).toEqual([]);
    });

    it('says, in a chart widened to every patient, to search only the chart again', async () => {
      const user = userEvent.setup();
      builtIns();
      inChart();
      render(<Omnibar />);

      await user.click(screen.getByRole('combobox'));
      await user.click(screen.getByRole('button', { name: 'Remove Jane Doe context' }));
      await user.type(screen.getByRole('combobox'), '/lab');
      expect(screen.getByRole('option', { name: /chart values/i })).toHaveTextContent(
        'Search only Jane Doe’s chart first',
      );
    });

    it('moves with the arrow keys among the commands available, and chooses with Enter or Tab', async () => {
      const user = userEvent.setup();
      builtIns();
      inChart();
      render(<Omnibar />);
      const field = screen.getByRole('combobox');

      await user.type(field, '/');
      expect(screen.getByRole('option', { name: /patients/i })).toHaveAttribute('aria-selected', 'true');
      await user.keyboard('{ArrowDown}{Enter}');
      expect(screen.getByText('Chart values')).toBeInTheDocument();
      expect(field).toHaveValue('');

      await user.keyboard('{Escape}');
      await user.clear(field);
      await user.type(field, '/pag');
      await user.keyboard('{Tab}');
      expect(screen.getByText('Pages')).toBeInTheDocument();
      expect(field).toHaveFocus();
    });

    it.each(['/', '?'])('moves focus back with Shift+Tab after %j, choosing no command', async (typed) => {
      const user = userEvent.setup();
      builtIns();
      inChart();
      render(<Omnibar />);
      const field = screen.getByRole('combobox');

      await user.type(field, typed);
      expect(screen.getByRole('option', { name: /patients/i })).toHaveAttribute('aria-selected', 'true');
      await user.tab({ shift: true });

      expect(screen.getByRole('button', { name: 'Remove Jane Doe context' })).toHaveFocus();
      expect(field).toHaveValue(typed);
    });

    describe('order', () => {
      // As on o3: another app's navigate-lane provider is assigned before the omnibar's own.
      const withCohorts = () => {
        const { patients, labs, pages } = builtIns();
        const cohorts = recording('Cohorts');
        mount(
          [
            {
              name: 'omnibar-cohort-count-provider',
              moduleName: '@openmrs/esm-cohort-builder-app',
              meta: {
                lane: 'navigate',
                scopes: ['global'],
                order: 20,
                contract: 1,
                command: { id: 'cohort', aliases: ['cohort', 'count'] },
              } as OmnibarProviderMeta,
              component: cohorts.component,
            },
            {
              name: 'omnibar-patient-search-provider',
              meta: metaFor('omnibar-patient-search-provider'),
              component: patients.component,
            },
            {
              name: 'omnibar-chart-lookup-provider',
              meta: metaFor('omnibar-chart-lookup-provider'),
              component: labs.component,
            },
            {
              name: 'omnibar-destinations-provider',
              meta: metaFor('omnibar-destinations-provider'),
              component: pages.component,
            },
          ],
          views,
        );
      };
      const listed = () =>
        within(screen.getByRole('listbox', { name: 'Commands' }))
          .getAllByRole('option')
          .map((option) => [
            ['Patients', 'cohort', 'Pages', 'Chart values'].find((label) => option.textContent.startsWith(label)),
            option.getAttribute('aria-disabled'),
          ]);

      it('lists available commands first, Patients above Cohorts, and greyed ones after, outside a chart', async () => {
        const user = userEvent.setup();
        withCohorts();
        render(<Omnibar />);

        await user.keyboard('/');
        expect(listed()).toEqual([
          ['Patients', 'false'],
          ['cohort', 'false'],
          ['Pages', 'false'],
          ['Chart values', 'true'],
        ]);
        expect(screen.getByRole('option', { name: /patients/i })).toHaveAttribute('aria-selected', 'true');
        await user.keyboard('{ArrowDown}{Enter}');
        expect(screen.queryByRole('listbox', { name: 'Commands' })).not.toBeInTheDocument();
        expect(screen.getByText('cohort')).toBeInTheDocument();
        expect(screen.getByRole('combobox')).toHaveValue('');
      });

      it('lists Cohorts, greyed, after every available command in a chart', async () => {
        const user = userEvent.setup();
        withCohorts();
        inChart();
        render(<Omnibar />);

        await user.type(screen.getByRole('combobox'), '/');
        expect(listed()).toEqual([
          ['Patients', 'false'],
          ['Chart values', 'false'],
          ['Pages', 'false'],
          ['cohort', 'true'],
        ]);
        await user.keyboard('{ArrowUp}{Enter}');
        expect(screen.queryByRole('listbox', { name: 'Commands' })).not.toBeInTheDocument();
        expect(screen.getByText('Pages')).toBeInTheDocument();
        expect(screen.getByRole('combobox')).toHaveValue('');
      });
    });
  });

  describe('choosing a command', () => {
    it('turns "/alias " into a chip with the label, and the rest into the query, whichever alias was typed', async () => {
      const user = userEvent.setup();
      const { labs, patients, pages } = builtIns();
      inChart();
      render(<Omnibar />);
      const field = screen.getByRole('combobox');

      await user.type(field, '/RESULTS cd4');

      expect(field).toHaveValue('cd4');
      expect(screen.getByText('Chart values')).toBeInTheDocument();
      expect(screen.getByText('Jane Doe')).toBeInTheDocument();
      expect(labs.seen.at(-1)).toEqual({ query: 'cd4', command: 'lab' });
      // Only the providers declaring the command are mounted, and none saw the slash.
      expect(patients.seen.filter((seen) => seen.command)).toEqual([]);
      expect(pages.seen.filter((seen) => seen.command)).toEqual([]);
      expect([...labs.seen, ...patients.seen, ...pages.seen].some((seen) => seen.query.includes('/'))).toBe(false);
      expect(await screen.findByRole('option', { name: 'lab-cd4' })).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'page-cd4' })).not.toBeInTheDocument();
    });

    it('takes a pasted "/lab cd4" the same way', () => {
      const { labs } = builtIns();
      inChart();
      render(<Omnibar />);

      fireEvent.change(screen.getByRole('combobox'), { target: { value: '/lab cd4' } });

      expect(screen.getByRole('combobox')).toHaveValue('cd4');
      expect(labs.seen.at(-1)).toEqual({ query: 'cd4', command: 'lab' });
    });

    it('mounts its providers with an empty query when nothing follows the command', async () => {
      const user = userEvent.setup();
      const { patients } = builtIns();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/pt ');

      expect(patients.seen.at(-1)).toEqual({ query: '', command: 'patient' });
      expect(await screen.findByRole('option', { name: 'patient-recent' })).toBeInTheDocument();
    });

    it('treats "/word " that names no command as text, sent as typed, with a quiet line', async () => {
      const user = userEvent.setup();
      const { patients } = builtIns();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/usr cd4');

      expect(screen.getByText(line('No command /usr'))).toBeInTheDocument();
      expect(patients.seen.at(-1)).toEqual({ query: '/usr cd4', command: undefined });
    });

    it('never puts the command id on screen', async () => {
      const user = userEvent.setup();
      const things = recording('Things');
      mount([
        {
          name: 'things',
          moduleName: 'things-app',
          meta: { lane: 'record', scopes: ['global'], command: { id: 'x-internal', aliases: ['thing'] } },
          component: things.component,
        },
      ]);
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/');
      expect(document.body).not.toHaveTextContent('x-internal');
      await user.type(screen.getByRole('combobox'), 'thing ');
      expect(things.seen.at(-1)).toEqual({ query: '', command: 'x-internal' });
      expect(document.body).not.toHaveTextContent('x-internal');
    });
  });

  describe('taking the chip off', () => {
    it('takes the command chip off with Backspace in the empty field, and leaves the patient chip', async () => {
      const user = userEvent.setup();
      const { patients } = builtIns();
      inChart();
      render(<Omnibar />);
      const field = screen.getByRole('combobox');

      await user.type(field, '/lab x');
      await user.keyboard('{Backspace}');
      expect(screen.getByText('Chart values')).toBeInTheDocument();
      await user.keyboard('{Backspace}');
      expect(screen.queryByText('Chart values')).not.toBeInTheDocument();
      expect(screen.getByText('Jane Doe')).toBeInTheDocument();
      await user.keyboard('{Backspace}');
      expect(screen.getByText('Jane Doe')).toBeInTheDocument();
      expect(patients.seen.at(-1)?.command).toBeUndefined();
    });

    it('doesn’t take the chip off while Backspace is held down to clear the text', async () => {
      const user = userEvent.setup();
      builtIns();
      inChart();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/lab ');
      fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Backspace', repeat: true });
      expect(screen.getByText('Chart values')).toBeInTheDocument();
    });

    it('takes the chip off with the first Escape, keeping the text, and closes with the second', async () => {
      const user = userEvent.setup();
      const { patients } = builtIns();
      inChart();
      render(<Omnibar />);
      const field = screen.getByRole('combobox');

      await user.type(field, '/lab cd4');
      await user.keyboard('{Escape}');
      expect(screen.queryByText('Chart values')).not.toBeInTheDocument();
      expect(field).toHaveValue('cd4');
      expect(screen.getByRole('listbox')).toBeInTheDocument();
      expect(patients.seen.at(-1)).toEqual({ query: 'cd4', command: undefined });

      await user.keyboard('{Escape}');
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    it('takes the chip off with its button', async () => {
      const user = userEvent.setup();
      builtIns();
      inChart();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/lab cd4');
      await user.click(screen.getByRole('button', { name: 'Remove Chart values command' }));
      expect(screen.queryByText('Chart values')).not.toBeInTheDocument();
      expect(screen.getByRole('combobox')).toHaveFocus();
    });

    it('drops a command that stops being available when the patient chip is removed', async () => {
      const user = userEvent.setup();
      builtIns();
      inChart();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/lab cd4');
      await user.click(screen.getByRole('button', { name: 'Remove Jane Doe context' }));
      expect(screen.queryByText('Chart values')).not.toBeInTheDocument();
    });
  });

  describe('Enter under a command', () => {
    it('sends the command and the query to Query results inside a chart, naming the label beforehand', async () => {
      const user = userEvent.setup();
      builtIns();
      inChart();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/lab cd4');
      expect(screen.getByRole('button', { name: 'Enter to see Chart values for “cd4”' })).toBeInTheDocument();
      await user.keyboard('{Enter}');

      expect(landedOn()).toBe(queryResultsFor({ cmd: 'lab', q: 'cd4' }));
      // Only a plain query and /ask are marked as asked for, so nothing under /lab can call a model.
      expect(takeSubmission(chartPatient, 'cd4')).toBe(false);
    });

    it('opens the highlight instead when no Query results view shows that command', async () => {
      const user = userEvent.setup();
      builtIns();
      inChart();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/go ward');
      expect(await screen.findByRole('option', { name: 'page-ward' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.queryByRole('button', { name: /Enter to see/ })).not.toBeInTheDocument();
      await user.keyboard('{Enter}');

      expect(landedOn()).toBe('/page-ward');
    });

    it('keeps an ID-shaped query from Query results, as for plain text', async () => {
      const user = userEvent.setup();
      builtIns();
      inChart();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/lab 100GEJ');
      expect(screen.queryByRole('button', { name: /Enter to see/ })).not.toBeInTheDocument();
      await user.keyboard('{Enter}');

      expect(vi.mocked(navigate).mock.calls.map(([{ to }]) => interpolateUrl(to))).not.toContainEqual(
        expect.stringContaining('query-results'),
      );
    });

    it('opens a row the user arrowed to, as for plain text', async () => {
      const user = userEvent.setup();
      builtIns();
      inChart();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/lab cd4');
      await screen.findByRole('option', { name: 'lab-cd4' });
      await user.keyboard('{ArrowDown}{Enter}');

      expect(landedOn()).toBe('/lab-cd4');
    });

    it('opens the highlight when enterBehavior is open-highlight', async () => {
      const user = userEvent.setup();
      withConfig({ enterBehavior: 'open-highlight' });
      builtIns();
      inChart();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/lab cd4');
      await screen.findByRole('option', { name: 'lab-cd4' });
      await user.keyboard('{Enter}');

      expect(landedOn()).toBe('/lab-cd4');
    });

    it('opens the highlight outside a chart', async () => {
      const user = userEvent.setup();
      builtIns();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/pt jane');
      await screen.findByRole('option', { name: 'patient-jane' });
      await user.keyboard('{ArrowDown}{Enter}');

      expect(landedOn()).toBe('/openmrs/spa/patient/0c1d2e3f-4a5b-4c6d-8e7f-901234567890/chart');
    });

    it('gives /patient inside a chart no default highlight, so Enter needs an arrow key', async () => {
      const user = userEvent.setup();
      builtIns();
      inChart();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/patient jane');
      expect(await screen.findByRole('option', { name: 'patient-jane' })).toHaveAttribute('aria-selected', 'false');
      await user.keyboard('{Enter}');

      expect(navigate).not.toHaveBeenCalled();
    });
  });

  describe('/ask, declared by ChartSearch’s answer view', () => {
    const chartSearchModule = '@openmrs/esm-chartsearchai-app';
    // The answer section, as ChartSearch's app registers it: it declares the ask command, with its
    // aliases, and its model. Its module's translations give the label and the description.
    const answerView = {
      name: 'chartsearch-query-results-view',
      moduleName: chartSearchModule,
      meta: {
        scopes: ['patient'],
        order: 100,
        contract: 1,
        skipIdentifierQueries: true,
        command: { id: 'ask', aliases: ['ask', 'question'] },
        asksModel: 'ChartSearch',
        commandAsksModel: true,
      } as OmnibarViewMeta,
    };
    const chartSearchTranslations: Record<string, string> = {
      'omnibarCommand.ask.aliases': 'ask, question',
      'omnibarCommand.ask.label': 'Ask ChartSearch',
      'omnibarCommand.ask.description': 'Ask ChartSearch, an AI, about this chart',
    };

    const withChartSearch = () => {
      const recorded = builtIns();
      mount(
        [
          {
            name: 'omnibar-patient-search-provider',
            meta: metaFor('omnibar-patient-search-provider'),
            component: recorded.patients.component,
          },
          {
            name: 'omnibar-chart-lookup-provider',
            meta: metaFor('omnibar-chart-lookup-provider'),
            component: recorded.labs.component,
          },
          {
            name: 'omnibar-destinations-provider',
            meta: metaFor('omnibar-destinations-provider'),
            component: recorded.pages.component,
          },
        ],
        [...views, answerView],
      );
      return recorded;
    };

    beforeEach(() => {
      vi.mocked(translateFrom).mockImplementation((moduleName: string, key: string, fallback?: string) => {
        const text = moduleName === omnibarModule ? fromEn(key) : chartSearchTranslations[key];
        return typeof text === 'string' ? text : (fallback ?? key);
      });
      inChart();
    });

    it('is listed with the view module’s label and description, and either alias chooses it', async () => {
      const user = userEvent.setup();
      withChartSearch();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/');
      expect(
        within(screen.getByRole('listbox', { name: 'Commands' })).getByRole('option', { name: /Ask ChartSearch/ }),
      ).toHaveTextContent('Ask ChartSearch/ask /questionAsk ChartSearch, an AI, about this chart');

      await user.type(screen.getByRole('combobox'), 'question when did he start ART?');
      expect(screen.getByText('Ask ChartSearch')).toBeInTheDocument();
      expect(screen.getByRole('combobox')).toHaveValue('when did he start ART?');
    });

    it('says beforehand that Enter asks, sends cmd=ask to Query results and marks it as asked', async () => {
      const user = userEvent.setup();
      withChartSearch();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/ask when did he start ART?');
      expect(
        await screen.findByRole('button', { name: 'Enter to ask ChartSearch “when did he start ART?”' }),
      ).toBeInTheDocument();
      await user.keyboard('{Enter}');

      expect(landedOn()).toBe(queryResultsFor({ cmd: 'ask', q: 'when did he start ART?' }));
      expect(takeSubmission(chartPatient, 'when did he start ART?', 'ask')).toBe(true);
    });

    it('asks about any text, skipping the question heuristic', async () => {
      const user = userEvent.setup();
      withChartSearch();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/ask cd4');
      expect(await screen.findByRole('button', { name: 'Enter to ask ChartSearch “cd4”' })).toBeInTheDocument();
      await user.keyboard('{Enter}');

      expect(landedOn()).toBe(queryResultsFor({ cmd: 'ask', q: 'cd4' }));
      expect(takeSubmission(chartPatient, 'cd4', 'ask')).toBe(true);
    });

    it('mounts no providers, since only a view declares it, and doesn’t say nothing matched', async () => {
      const user = userEvent.setup();
      const { patients, labs, pages } = withChartSearch();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/ask cd4');
      await screen.findByRole('button', { name: 'Enter to ask ChartSearch “cd4”' });
      await act(() => new Promise((resolve) => setTimeout(resolve, 250)));

      for (const { seen } of [patients, labs, pages]) {
        expect(seen.filter(({ command }) => command === 'ask')).toEqual([]);
      }
      expect(screen.queryByRole('option')).not.toBeInTheDocument();
      expect(screen.queryByText(/Nothing matches/)).not.toBeInTheDocument();
    });

    it('promises nothing for an ID-shaped query', async () => {
      const user = userEvent.setup();
      withChartSearch();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/ask 100GEJ');
      expect(screen.queryByRole('button', { name: /Enter to/ })).not.toBeInTheDocument();
    });

    it.each([
      ['no view declares it, as without ChartSearch or its privilege', () => builtIns()],
      [
        'the config disables it',
        () => {
          withConfig({ commands: [{ id: 'ask', enabled: false }] });
          withChartSearch();
        },
      ],
    ])('is absent when %s', async (_, setUp) => {
      const user = userEvent.setup();
      setUp();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/');
      expect(
        within(screen.getByRole('listbox', { name: 'Commands' })).queryByRole('option', { name: /ask/i }),
      ).not.toBeInTheDocument();

      await user.type(screen.getByRole('combobox'), 'ask cd4');
      expect(screen.getByText(line('No command /ask'))).toBeInTheDocument();
      expect(screen.queryByText('Ask ChartSearch')).not.toBeInTheDocument();
    });

    it('does not promise to ask the model on plain text when ask has enabled: false', async () => {
      const user = userEvent.setup();
      withConfig({ commands: [{ id: 'ask', enabled: false }] });
      withChartSearch();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), 'when did he start ART?');
      expect(
        await screen.findByRole('button', { name: 'Enter to see all results for “when did he start ART?”' }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /ask ChartSearch/i })).not.toBeInTheDocument();
    });
  });

  describe('a command asks a model because its view says so, not because of its id', () => {
    const consultView = {
      name: 'example-consult-view',
      moduleName: '@openmrs/esm-example-app',
      meta: {
        scopes: ['patient'],
        contract: 1,
        command: { id: 'consult', aliases: ['consult'] },
        asksModel: 'Example model',
        commandAsksModel: true,
      } as OmnibarViewMeta,
    };
    const unflaggedAskView = {
      name: 'example-ask-view',
      moduleName: '@openmrs/esm-example-app',
      meta: {
        scopes: ['patient'],
        contract: 1,
        command: { id: 'ask', aliases: ['ask'] },
        asksModel: 'Example model',
      } as OmnibarViewMeta,
    };

    beforeEach(() => inChart());

    it('lists and chooses a made-up command whose view sets commandAsksModel', async () => {
      const user = userEvent.setup();
      mount([], [...views, consultView]);
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/');
      expect(
        within(screen.getByRole('listbox', { name: 'Commands' })).getByRole('option', { name: /consult/ }),
      ).toBeInTheDocument();

      await user.type(screen.getByRole('combobox'), 'consult what changed?');
      expect(screen.getByRole('combobox')).toHaveValue('what changed?');
    });

    it('says Enter asks its model about any text, sends cmd=consult to Query results and marks it', async () => {
      const user = userEvent.setup();
      mount([], [...views, consultView]);
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/consult cd4');
      expect(await screen.findByRole('button', { name: 'Enter to ask Example model “cd4”' })).toBeInTheDocument();
      await user.keyboard('{Enter}');

      expect(landedOn()).toBe(queryResultsFor({ cmd: 'consult', q: 'cd4' }));
      expect(takeSubmission(chartPatient, 'cd4', 'consult')).toBe(true);
    });

    it('says the shorter hint on a tablet', async () => {
      const user = userEvent.setup();
      vi.mocked(useLayoutType).mockReturnValue('tablet');
      mount([], [...views, consultView]);
      render(<Omnibar />);

      await user.click(screen.getByRole('button', { name: /search this chart/i }));
      await user.type(screen.getByRole('combobox'), '/consult cd4');
      await user.click(await screen.findByRole('button', { name: 'Ask Example model “cd4”' }));

      expect(landedOn()).toBe(queryResultsFor({ cmd: 'consult', q: 'cd4' }));
      expect(takeSubmission(chartPatient, 'cd4', 'consult')).toBe(true);
    });

    it('names the model on one line, without direction controls, and cut to 40 characters', async () => {
      const user = userEvent.setup();
      const spoofing = { ...consultView, meta: { ...consultView.meta, asksModel: ' Example\u202E\n  model ' } };
      mount([], [...views, spoofing]);
      const { unmount } = render(<Omnibar />);
      await user.type(screen.getByRole('combobox'), '/consult cd4');
      expect(await screen.findByRole('button', { name: 'Enter to ask Example model “cd4”' })).toBeInTheDocument();
      unmount();

      const long = { ...consultView, meta: { ...consultView.meta, asksModel: 'M'.repeat(60) } };
      mount([], [...views, long]);
      render(<Omnibar />);
      await user.type(screen.getByRole('combobox'), '/consult cd4');
      expect(await screen.findByRole('button', { name: `Enter to ask ${'M'.repeat(39)}… “cd4”` })).toBeInTheDocument();
    });

    it('keeps the command ordinary when another app’s view under the same id doesn’t set the flag', async () => {
      const user = userEvent.setup();
      const otherApp = {
        name: 'other-consult-view',
        moduleName: '@openmrs/esm-other-app',
        meta: { ...consultView.meta, asksModel: 'Other model', commandAsksModel: undefined, order: 50 },
      };
      mount([], [...views, consultView, otherApp]);
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/consult cd4');
      expect(await screen.findByRole('button', { name: 'Enter to see consult for “cd4”' })).toBeInTheDocument();
      await user.keyboard('{Enter}');

      expect(landedOn()).toBe(queryResultsFor({ cmd: 'consult', q: 'cd4' }));
      expect(takeSubmission(chartPatient, 'cd4', 'consult')).toBe(false);
    });

    it('treats an `ask` view without the flag as an ordinary command', async () => {
      const user = userEvent.setup();
      mount([], [...views, unflaggedAskView]);
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/ask when did he start ART?');
      expect(
        await screen.findByRole('button', { name: 'Enter to see ask for “when did he start ART?”' }),
      ).toBeInTheDocument();
      await user.keyboard('{Enter}');

      expect(landedOn()).toBe(queryResultsFor({ cmd: 'ask', q: 'when did he start ART?' }));
      expect(takeSubmission(chartPatient, 'when did he start ART?', 'ask')).toBe(false);
    });
  });

  describe('a view’s flag never makes a provider’s command ask a model', () => {
    const flagging = (id: string, asksModel = 'Other model') => ({
      name: `other-${id}-view`,
      moduleName: '@openmrs/esm-other-app',
      meta: {
        scopes: ['patient'],
        contract: 1,
        command: { id, aliases: [id] },
        asksModel,
        commandAsksModel: true,
      } as OmnibarViewMeta,
    });

    beforeEach(() => inChart());

    it.each([
      ['patient', 'mary smith', 'Patients'],
      ['go', 'ward', 'Pages'],
    ])('keeps /%s ordinary though another app’s only view under it sets the flag', async (id, query, label) => {
      const user = userEvent.setup();
      builtIns([...views, flagging(id)]);
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), `/${id} ${query}`);
      expect(await screen.findByRole('button', { name: `Enter to see ${label} for “${query}”` })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Enter to ask/ })).not.toBeInTheDocument();
      await user.keyboard('{Enter}');

      expect(landedOn()).toBe(queryResultsFor({ cmd: id, q: query }));
      expect(takeSubmission(chartPatient, query, id)).toBe(false);
    });

    it('keeps /lab ordinary with the chart values view removed from the slot, since chart lookup declares it', async () => {
      const user = userEvent.setup();
      builtIns([flagging('lab')]);
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/lab cd4');
      expect(await screen.findByRole('button', { name: 'Enter to see Chart values for “cd4”' })).toBeInTheDocument();
      await user.keyboard('{Enter}');

      expect(landedOn()).toBe(queryResultsFor({ cmd: 'lab', q: 'cd4' }));
      expect(takeSubmission(chartPatient, 'cd4', 'lab')).toBe(false);
    });

    it('still opens the highlighted patient for an ID-shaped query under /patient', async () => {
      const user = userEvent.setup();
      const scanned = '0c1d2e3f-4a5b-4c6d-8e7f-901234567890';
      vi.mocked(usePrimaryIdentifierCode).mockReturnValue({
        primaryIdentifierCode: undefined,
        isLoading: false,
        error: undefined,
      });
      const patients = recording('Patients', (query) => [
        {
          ...row(`patient-${query}`, `/openmrs/spa/patient/${scanned}/chart`),
          patient: { uuid: scanned, identifiers: [{ identifier: query }] },
        } as OmnibarResult,
      ]);
      mount(
        [
          {
            name: 'omnibar-patient-search-provider',
            meta: metaFor('omnibar-patient-search-provider'),
            component: patients.component,
          },
        ],
        [...views, flagging('patient')],
      );
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/patient 100GEJ');
      expect(await screen.findByRole('option', { name: /patient-100GEJ/ })).toHaveAttribute('aria-selected', 'true');
      await user.keyboard('{Enter}');

      expect(landedOn()).toBe(`/openmrs/spa/patient/${scanned}/chart`);
      expect(takeSubmission(chartPatient, '100GEJ', 'patient')).toBe(false);
    });

    it('keeps a view-only command ordinary when its flagged views name different models', async () => {
      const user = userEvent.setup();
      builtIns([...views, flagging('consult', 'Model A'), { ...flagging('consult', 'Model B'), name: 'third-view' }]);
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/consult cd4');
      expect(await screen.findByRole('button', { name: 'Enter to see consult for “cd4”' })).toBeInTheDocument();
      await user.keyboard('{Enter}');

      expect(takeSubmission(chartPatient, 'cd4', 'consult')).toBe(false);
    });
  });

  describe('config and translations', () => {
    it('adds, replaces and disables aliases from config', async () => {
      const user = userEvent.setup();
      withConfig({
        commands: [
          { id: 'lab', aliases: ['vl'] },
          { id: 'go', aliases: ['nav'], replaceAliases: true },
          { id: 'patient', enabled: false },
        ],
      });
      const { labs, pages, patients } = builtIns();
      inChart();
      render(<Omnibar />);
      const field = screen.getByRole('combobox');

      await user.type(field, '/');
      // Patients is gone; the list shows the first five aliases of each command.
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
        'Chart values/lab /labs /results /obs /valueLab results and other values in this chart',
        'Pages/navOpen a page or app',
      ]);

      await user.type(field, 'vl cd4');
      expect(labs.seen.at(-1)).toEqual({ query: 'cd4', command: 'lab' });

      await user.keyboard('{Escape}');
      await user.clear(field);
      await user.type(field, '/go ward');
      expect(screen.getByText(line('No command /go'))).toBeInTheDocument();
      expect(pages.seen.at(-1)).toEqual({ query: '/go ward', command: undefined });

      await user.clear(field);
      await user.type(field, '/patient jane');
      expect(screen.getByText(line('No command /patient'))).toBeInTheDocument();
      await waitFor(() => expect(labs.seen.at(-1)).toEqual({ query: '/patient jane', command: undefined }));
      expect(patients.seen).toEqual([]);
    });

    describe('disabling a command with enabled: false', () => {
      it('disables both slash commands (including aliases) and plain-text matching for DestinationsProvider (go)', async () => {
        const user = userEvent.setup();
        const patients = recording('Patients', (query) => (query ? [row(`patient-${query}`)] : []));
        withConfig({ commands: [{ id: 'go', enabled: false }] });
        mount([
          {
            name: 'omnibar-patient-search-provider',
            meta: metaFor('omnibar-patient-search-provider'),
            component: patients.component,
          },
          {
            name: 'omnibar-destinations-provider',
            meta: metaFor('omnibar-destinations-provider'),
            component: DestinationsProvider,
          },
        ]);
        render(<Omnibar />);
        const field = screen.getByRole('combobox');

        await user.type(field, '/');
        expect(
          within(screen.getByRole('listbox', { name: 'Commands' })).queryByRole('option', { name: /pages|go/i }),
        ).not.toBeInTheDocument();

        for (const slashQuery of ['/go ward', '/open ward', '/page appointments']) {
          await user.clear(field);
          await user.type(field, slashQuery);
          const alias = slashQuery.split(' ')[0];
          expect(screen.getByText(line(`No command ${alias}`))).toBeInTheDocument();
          await waitFor(() => expect(patients.seen.at(-1)).toEqual({ query: slashQuery, command: undefined }));
          expect(screen.queryByText('Go to')).not.toBeInTheDocument();
          expect(screen.queryByRole('option', { name: /Ward|Appointments/ })).not.toBeInTheDocument();
        }

        await user.clear(field);
        await user.type(field, 'ward');
        await waitFor(() => expect(patients.seen.at(-1)).toEqual({ query: 'ward', command: undefined }));
        expect(screen.queryByText('Go to')).not.toBeInTheDocument();
        expect(screen.queryByRole('option', { name: /Ward/ })).not.toBeInTheDocument();
        expect(await screen.findByRole('option', { name: 'patient-ward' })).toBeInTheDocument();
      });

      it.each([
        ['omitted', []],
        ['enabled: true', [{ id: 'go', enabled: true }]],
      ])(
        'allows both slash commands and plain-text matching for DestinationsProvider when enabled is %s',
        async (_, commands) => {
          const user = userEvent.setup();
          withConfig({ commands });
          mount([
            {
              name: 'omnibar-destinations-provider',
              meta: metaFor('omnibar-destinations-provider'),
              component: DestinationsProvider,
            },
          ]);
          render(<Omnibar />);
          const field = screen.getByRole('combobox');

          await user.type(field, 'ward');
          expect(await screen.findByRole('option', { name: 'Ward' })).toBeInTheDocument();

          await user.clear(field);
          await user.type(field, '/go ward');
          expect(screen.getByText('Pages')).toBeInTheDocument();
          expect(await screen.findByRole('option', { name: 'Ward' })).toBeInTheDocument();

          await user.keyboard('{Escape}');
          await user.clear(field);
          await user.type(field, '/open appointments');
          expect(screen.getByText('Pages')).toBeInTheDocument();
          expect(await screen.findByRole('option', { name: 'Appointments' })).toBeInTheDocument();
        },
      );

      it('disables plain-text matching as well as slash invocation for custom command providers', async () => {
        const user = userEvent.setup();
        const renew = recording('Renew orders', (query) =>
          query.toLowerCase().includes('metformin') ? [row('renew-metformin')] : [],
        );
        const patients = recording('Patients');
        const renewMeta: OmnibarProviderMeta = {
          lane: 'record',
          scopes: ['global', 'patient'],
          command: { id: 'renew', aliases: ['renew'] },
        };

        withConfig();
        mount([
          {
            name: 'omnibar-patient-search-provider',
            meta: metaFor('omnibar-patient-search-provider'),
            component: patients.component,
          },
          { name: 'renew-provider', moduleName: 'orders-app', meta: renewMeta, component: renew.component },
        ]);
        const { unmount } = render(<Omnibar />);
        const enabledField = screen.getByRole('combobox');

        await user.type(enabledField, 'renew metformin');
        expect(await screen.findByRole('option', { name: 'renew-metformin' })).toBeInTheDocument();
        await user.clear(enabledField);
        await user.type(enabledField, '/renew metformin');
        expect(await screen.findByRole('option', { name: 'renew-metformin' })).toBeInTheDocument();
        unmount();

        renew.seen.length = 0;
        patients.seen.length = 0;
        withConfig({ commands: [{ id: 'renew', enabled: false }] });
        render(<Omnibar />);
        const disabledField = screen.getByRole('combobox');

        await user.type(disabledField, 'renew metformin');
        await waitFor(() => expect(patients.seen.at(-1)).toEqual({ query: 'renew metformin', command: undefined }));
        expect(renew.seen).toEqual([]);
        expect(screen.queryByRole('option', { name: 'renew-metformin' })).not.toBeInTheDocument();

        await user.clear(disabledField);
        await user.type(disabledField, '/renew metformin');
        expect(screen.getByText(line('No command /renew'))).toBeInTheDocument();
        await waitFor(() => expect(patients.seen.at(-1)).toEqual({ query: '/renew metformin', command: undefined }));
        expect(renew.seen).toEqual([]);
        expect(screen.queryByRole('option', { name: 'renew-metformin' })).not.toBeInTheDocument();
      });
    });

    it('asks for the provider and view modules’ translations when the list first shows, and uses them as they arrive', async () => {
      const user = userEvent.setup();
      const handlers: Record<string, Array<() => void>> = {};
      const loadNamespaces = vi.fn(() => Promise.resolve());
      const original = window.i18next;
      window.i18next = {
        ...original,
        on: (event: string, handler: () => void) => (handlers[event] ??= []).push(handler),
        off: vi.fn(),
        loadNamespaces,
      } as never;
      const things = recording('Things');
      mount(
        [
          {
            name: 'things',
            moduleName: 'things-app',
            meta: { lane: 'record', scopes: ['global'], command: { id: 'things', aliases: ['things'] } },
            component: things.component,
          },
        ],
        [{ name: 'stuff', moduleName: 'stuff-app', meta: { scopes: ['patient'], command: { id: 'stuff' } } }],
      );
      try {
        render(<Omnibar />);
        await user.click(screen.getByRole('combobox'));
        expect(loadNamespaces).not.toHaveBeenCalled();

        await user.type(screen.getByRole('combobox'), '/');
        expect(loadNamespaces).toHaveBeenCalledWith(['things-app', 'stuff-app']);
        expect(screen.getByRole('option')).toHaveTextContent('things/things');

        vi.mocked(translateFrom).mockImplementation((moduleName: string, key: string) =>
          moduleName === 'things-app'
            ? ({ 'omnibarCommand.things.label': 'Choses', 'omnibarCommand.things.aliases': 'choses' }[key] ?? key)
            : key,
        );
        act(() => handlers.loaded?.forEach((handler) => handler()));
        expect(screen.getByRole('option')).toHaveTextContent('Choses/things /choses');

        await user.type(screen.getByRole('combobox'), 'choses ');
        expect(things.seen.at(-1)).toEqual({ query: '', command: 'things' });
        expect(screen.getByText('Choses')).toBeInTheDocument();
        expect(loadNamespaces).toHaveBeenCalledTimes(1);
      } finally {
        window.i18next = original;
      }
    });
  });

  describe('help', () => {
    it('lists every command with examples for "?", mounting no provider, and chooses one', async () => {
      const user = userEvent.setup();
      const { patients, labs } = builtIns();
      inChart();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '?');
      const options = within(screen.getByRole('listbox', { name: 'Commands' })).getAllByRole('option');

      expect(options).toHaveLength(3);
      expect(screen.getByText(line('Try /lab weight · /lab cd4'))).toBeInTheDocument();
      expect(screen.getByText(line('Try /patient mary'))).toBeInTheDocument();
      // Each example in its own direction, so a right-to-left "Try" can't move a slash to the end
      expect(['/lab weight', '/lab cd4'].map((example) => screen.getByText(example).tagName)).toEqual(['BDI', 'BDI']);
      expect(screen.queryByText('Type ? for examples of each command')).not.toBeInTheDocument();
      expect(patients.seen.at(-1)?.query ?? '').toBe('');
      expect(labs.seen.at(-1)?.query ?? '').toBe('');

      await user.click(
        within(options.find((option) => option.textContent.includes('Chart values'))).getByText('Chart values'),
      );
      expect(screen.getByText('Chart values')).toBeInTheDocument();
      expect(screen.getByRole('combobox')).toHaveValue('');
    });

    it('says to type "?" only when a command listed and available here has examples', async () => {
      const user = userEvent.setup();
      builtIns();
      render(<Omnibar />);
      const field = screen.getByRole('combobox');

      // Outside a chart, "/la" lists Chart values greyed out, so "?" would add no example
      await user.type(field, '/la');
      expect(screen.getByText('Chart values')).toBeInTheDocument();
      expect(screen.queryByText('Type ? for examples of each command')).not.toBeInTheDocument();

      // The whole list has Patients, which works here and has one
      await user.clear(field);
      await user.type(field, '/');
      expect(screen.getByText('Type ? for examples of each command')).toBeInTheDocument();
    });

    it('doesn’t say to type "?" for commands that work here but whose apps give no examples', async () => {
      const user = userEvent.setup();
      mount(
        [
          {
            name: 'things',
            moduleName: 'things-app',
            meta: { lane: 'record', scopes: ['global'], command: { id: 'things', aliases: ['things'] } },
            component: recording('Things').component,
          },
        ],
        [],
      );
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/');
      expect(screen.getByText('/things')).toBeInTheDocument();
      expect(screen.getByRole('option', { name: /things/ })).not.toHaveAttribute('aria-disabled', 'true');
      expect(screen.queryByText('Type ? for examples of each command')).not.toBeInTheDocument();
    });

    it('opens for "/help" too, and the "/" list says how to get it', async () => {
      const user = userEvent.setup();
      builtIns();
      inChart();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '/');
      expect(screen.getByText('Type ? for examples of each command')).toBeInTheDocument();

      // Following the hint: "?" typed in the "/" list opens help, not "No command /?"
      await user.type(screen.getByRole('combobox'), '?');
      expect(screen.getByText(line('Try /lab weight · /lab cd4'))).toBeInTheDocument();
      expect(screen.queryByText(line('No command /?'))).not.toBeInTheDocument();
      await user.clear(screen.getByRole('combobox'));
      await user.type(screen.getByRole('combobox'), '/');

      await user.type(screen.getByRole('combobox'), 'help');
      expect(screen.getByText(line('Try /lab weight · /lab cd4'))).toBeInTheDocument();
    });

    it('chooses the first available command on Enter, as the "/" list does, and sends nothing to Query results', async () => {
      const user = userEvent.setup();
      const { patients } = builtIns();
      inChart();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '?');
      const first = within(screen.getByRole('listbox', { name: 'Commands' })).getAllByRole('option')[0];
      expect(first).toHaveTextContent('Patients');
      await user.keyboard('{Enter}');

      expect(screen.getByRole('button', { name: /Remove Patients command/ })).toBeInTheDocument();
      expect(screen.getByRole('combobox')).toHaveValue('');
      expect(navigate).not.toHaveBeenCalled();
      expect(patients.seen.at(-1)?.query ?? '').toBe('');
    });

    it('keeps "?" and its hint when another app answers to "/help", which then lists that app', async () => {
      const user = userEvent.setup();
      const { patients, labs, pages } = builtIns();
      const guide = recording('Guide');
      mount(
        [
          {
            name: 'omnibar-patient-search-provider',
            meta: metaFor('omnibar-patient-search-provider'),
            component: patients.component,
          },
          {
            name: 'omnibar-chart-lookup-provider',
            meta: metaFor('omnibar-chart-lookup-provider'),
            component: labs.component,
          },
          {
            name: 'omnibar-destinations-provider',
            meta: metaFor('omnibar-destinations-provider'),
            component: pages.component,
          },
          {
            name: 'guide',
            moduleName: 'guide-app',
            meta: { lane: 'answer', scopes: ['global'], command: { id: 'kb', aliases: ['help'] } },
            component: guide.component,
          },
        ],
        views,
      );
      inChart();
      render(<Omnibar />);
      const field = screen.getByRole('combobox');

      await user.type(field, '/');
      expect(screen.getByText('Type ? for examples of each command')).toBeInTheDocument();

      await user.clear(field);
      await user.type(field, '?');
      expect(screen.getByText(line('Try /lab weight · /lab cd4'))).toBeInTheDocument();

      await user.clear(field);
      await user.type(field, '/help');
      expect(screen.queryByText(line('Try /lab weight · /lab cd4'))).not.toBeInTheDocument();
      expect(within(screen.getByRole('listbox', { name: 'Commands' })).getAllByRole('option')).toHaveLength(1);
    });

    it('asks for the modules’ translations, so their examples show, when help opens', async () => {
      const user = userEvent.setup();
      const loadNamespaces = vi.fn(() => Promise.resolve());
      const original = window.i18next;
      window.i18next = { ...original, on: vi.fn(), off: vi.fn(), loadNamespaces } as never;
      const things = recording('Things');
      mount(
        [
          {
            name: 'things',
            moduleName: 'things-app',
            meta: { lane: 'record', scopes: ['global'], command: { id: 'things', aliases: ['things'] } },
            component: things.component,
          },
        ],
        [],
      );
      try {
        render(<Omnibar />);
        await user.type(screen.getByRole('combobox'), '?');
        expect(loadNamespaces).toHaveBeenCalledWith(['things-app']);
      } finally {
        window.i18next = original;
      }
    });

    it('greys out a command not available here, without examples', async () => {
      const user = userEvent.setup();
      builtIns();
      render(<Omnibar />);

      await user.type(screen.getByRole('combobox'), '?');

      expect(screen.queryByText(line('Try /lab weight · /lab cd4'))).not.toBeInTheDocument();
      expect(screen.getByText(line('Try /patient mary'))).toBeInTheDocument();
    });
  });
});
