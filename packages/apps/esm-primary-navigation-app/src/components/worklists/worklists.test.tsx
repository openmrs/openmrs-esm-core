import React from 'react';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import userEvent from '@testing-library/user-event';
import { act, render, screen, waitFor } from '@testing-library/react';
import {
  defineConfigSchema,
  defineExtensionConfigSchema,
  ExtensionSlot,
  getSyncLifecycle,
  openmrsComponentDecorator,
  provide,
  registerExtension,
  sessionStore,
  Type,
  updateInternalExtensionStore,
  useConfig,
  Worklist,
  type WorklistState,
} from '@openmrs/esm-framework/src/internal';
import Worklists, { worklistsConfigSchema } from './worklists.component';
import WorklistTiles, { worklistTilesConfigSchema } from './worklist-tiles.component';

const homeApp = '@openmrs/esm-home-app';
const navApp = '@openmrs/esm-primary-navigation-app';
const listsSlot = 'clinic-worklists-slot';

function ClinicList(state: WorklistState) {
  const { label } = useConfig<{ label: string }>();
  return <Worklist state={state} title={label} count={3} list={<p>The patients on {label}</p>} />;
}

function registerNavExtension(name: string, component: React.ComponentType) {
  registerExtension({
    name,
    moduleName: navApp,
    load: getSyncLifecycle(component, { moduleName: navApp, featureName: name, disableTranslations: true }),
    meta: {},
  });
}

function placeLists(lists: Record<string, object>, page: Record<string, object>) {
  provide(
    {
      [homeApp]: {
        extensionSlots: {
          'home-page-slot': {
            add: Object.keys(page),
            configure: page,
          },
          [listsSlot]: {
            add: Object.keys(lists),
            configure: lists,
          },
        },
      },
    },
    'test',
  );
}

function renderHomeSlot() {
  const Host = openmrsComponentDecorator({
    moduleName: homeApp,
    featureName: 'home',
    disableTranslations: true,
  })(() => <ExtensionSlot name="home-page-slot" />);

  return render(<Host />);
}

function logIn(privileges: Array<string>) {
  sessionStore.setState({
    loaded: true,
    session: {
      authenticated: true,
      sessionId: '1',
      user: {
        uuid: '1',
        display: 'Clerk',
        username: 'clerk',
        systemId: 'clerk',
        userProperties: {},
        person: { uuid: '2' },
        privileges: privileges.map((name, i) => ({ uuid: `p${i}`, name, display: name })),
        roles: [],
        retired: false,
        locale: 'en',
        allowedLocales: ['en'],
      },
    },
  });
}

const restrictedLists = {
  'clinic-list#restricted': {
    label: 'Restricted',
    'Display conditions': { privileges: ['View Restricted Patients'] },
  },
  'clinic-list#open': { label: 'Open' },
};

const twoLists = {
  'clinic-list#overdue': { label: 'Overdue' },
  'clinic-list#referred': { label: 'Referred' },
};

describe('the worklists extensions', () => {
  beforeAll(() => {
    defineConfigSchema(navApp, {});
    defineConfigSchema(homeApp, {});
    defineExtensionConfigSchema('worklists', worklistsConfigSchema);
    defineExtensionConfigSchema('worklist-tiles', worklistTilesConfigSchema);
    defineExtensionConfigSchema('clinic-list', { label: { _type: Type.String, _default: 'nothing' } });
  });

  beforeEach(() => {
    updateInternalExtensionStore(() => ({ slots: {}, extensions: {} }));
    sessionStore.setState({ loaded: false, session: null });
    window.history.replaceState(null, '', '/openmrs/spa/home/worklists');
    registerNavExtension('worklists', Worklists);
    registerNavExtension('worklist-tiles', WorklistTiles);
    registerNavExtension('clinic-list', ClinicList);
  });

  describe('worklists', () => {
    const page = { 'worklists#clinic': { slotName: listsSlot, title: 'Clinic worklists' } };

    it('shows each list as a choice, and the first list when none is chosen', async () => {
      placeLists(twoLists, page);
      renderHomeSlot();

      expect(await screen.findByText('Clinic worklists')).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: /Overdue/ })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: /Referred/ })).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByText('The patients on Overdue')).toBeInTheDocument();
      expect(screen.queryByText('The patients on Referred')).not.toBeInTheDocument();
    });

    it('shows the chosen list and keeps the choice in the URL', async () => {
      const user = userEvent.setup();
      placeLists(twoLists, page);
      renderHomeSlot();

      await user.click(await screen.findByRole('button', { name: /Referred/ }));

      expect(await screen.findByText('The patients on Referred')).toBeInTheDocument();
      expect(screen.queryByText('The patients on Overdue')).not.toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /Referred/ })).toHaveAttribute('aria-pressed', 'true'),
      );
      expect(new URLSearchParams(window.location.search).get('list')).toBe('clinic-list#referred');
    });

    it('opens the list the URL names, as after a reload or from a shared link', async () => {
      window.history.replaceState(null, '', '/openmrs/spa/home/worklists?list=clinic-list%23referred');
      placeLists(twoLists, page);
      renderHomeSlot();

      expect(await screen.findByText('The patients on Referred')).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /Referred/ })).toHaveAttribute('aria-pressed', 'true'),
      );
    });

    it('opens the first list when the URL names one that is not on the page', async () => {
      window.history.replaceState(null, '', '/openmrs/spa/home/worklists?list=clinic-list%23gone');
      placeLists(twoLists, page);
      renderHomeSlot();

      expect(await screen.findByText('The patients on Overdue')).toBeInTheDocument();
    });

    it('leaves out a list the user lacks the privileges for, even as the first list', async () => {
      logIn([]);
      placeLists(restrictedLists, page);
      renderHomeSlot();

      expect(await screen.findByText('The patients on Open')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Restricted/ })).not.toBeInTheDocument();
      expect(screen.queryByText('The patients on Restricted')).not.toBeInTheDocument();
    });

    it('shows a list to a user who has its privileges', async () => {
      logIn(['View Restricted Patients']);
      placeLists(restrictedLists, page);
      renderHomeSlot();

      expect(await screen.findByText('The patients on Restricted')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Open/ })).toBeInTheDocument();
    });

    it('leaves out a list whose display condition fails, even as the first list', async () => {
      logIn([]);
      placeLists(
        {
          'clinic-list#elsewhere': {
            label: 'Elsewhere',
            'Display conditions': { expression: "session.user.username === 'nurse'" },
          },
          'clinic-list#here': {
            label: 'Here',
            'Display conditions': { expression: "session.user.username === 'clerk'" },
          },
        },
        page,
      );
      renderHomeSlot();

      expect(await screen.findByText('The patients on Here')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Elsewhere/ })).not.toBeInTheDocument();
    });

    it('follows the URL when it changes while the page is open', async () => {
      placeLists(twoLists, page);
      renderHomeSlot();
      expect(await screen.findByText('The patients on Overdue')).toBeInTheDocument();

      act(() => {
        window.history.pushState(null, '', '/openmrs/spa/home/worklists?list=clinic-list%23referred');
        window.dispatchEvent(new Event('single-spa:routing-event'));
      });

      expect(await screen.findByText('The patients on Referred')).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /Referred/ })).toHaveAttribute('aria-pressed', 'true'),
      );
    });

    it('replaces the history entry when a list is chosen, so Back leaves the page', async () => {
      const user = userEvent.setup();
      placeLists(twoLists, page);
      renderHomeSlot();
      const entries = window.history.length;

      await user.click(await screen.findByRole('button', { name: /Referred/ }));
      await user.click(await screen.findByRole('button', { name: /Overdue/ }));

      expect(window.history.length).toBe(entries);
    });

    it('says so when every list is hidden from the user', async () => {
      logIn([]);
      placeLists({ 'clinic-list#restricted': restrictedLists['clinic-list#restricted'] }, page);
      renderHomeSlot();

      expect(await screen.findByRole('heading', { level: 4, name: 'Clinic worklists' })).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('keeps the rest of the URL when a list is chosen', async () => {
      const user = userEvent.setup();
      window.history.replaceState(null, '', '/openmrs/spa/home/worklists?q=a%20b&flag&list=old#top');
      placeLists(twoLists, page);
      renderHomeSlot();

      await user.click(await screen.findByRole('button', { name: /Referred/ }));

      expect(window.location.search).toBe('?q=a%20b&flag&list=clinic-list%23referred');
      expect(window.location.hash).toBe('#top');
    });

    it('says so when the slot has no lists', async () => {
      placeLists({}, page);
      renderHomeSlot();

      expect(await screen.findByRole('heading', { level: 4, name: 'Clinic worklists' })).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });
  });

  describe('worklist tiles', () => {
    const tiles = (worklistsPath = '${openmrsSpaBase}/home/worklists') => ({
      'worklist-tiles#clinic': { slotName: listsSlot, title: 'Clinic worklists', worklistsPath },
    });

    it('links each list to the worklists page, opened on that list', async () => {
      placeLists(twoLists, tiles());
      renderHomeSlot();

      expect(await screen.findByText('Clinic worklists')).toBeInTheDocument();
      expect(await screen.findByRole('link', { name: /Referred/ })).toHaveAttribute(
        'href',
        '/openmrs/spa/home/worklists?list=clinic-list%23referred',
      );
      expect(await screen.findByRole('link', { name: /Overdue/ })).toHaveAttribute(
        'href',
        '/openmrs/spa/home/worklists?list=clinic-list%23overdue',
      );
      const pageLinks = screen
        .getAllByRole('link')
        .filter((link) => link.getAttribute('href') === '/openmrs/spa/home/worklists');
      expect(pageLinks).toHaveLength(1);
    });

    it('adds the list to a worklists path that already has a query and a hash', async () => {
      placeLists(twoLists, tiles('${openmrsSpaBase}/home?list=old&next=${openmrsSpaBase}/x?b=c#/a#b'));
      renderHomeSlot();

      expect(await screen.findByRole('link', { name: /Referred/ })).toHaveAttribute(
        'href',
        '/openmrs/spa/home?next=/openmrs/spa/x?b=c&list=clinic-list%23referred#/a#b',
      );
    });

    it('leaves out a list whose display condition fails', async () => {
      logIn([]);
      placeLists(
        {
          'clinic-list#elsewhere': {
            label: 'Elsewhere',
            'Display conditions': { expression: "session.user.username === 'nurse'" },
          },
          'clinic-list#here': { label: 'Here' },
        },
        tiles(),
      );
      renderHomeSlot();

      expect(await screen.findByRole('link', { name: /Here/ })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Elsewhere/ })).not.toBeInTheDocument();
    });

    it('leaves out a list the user lacks the privileges for', async () => {
      logIn([]);
      placeLists(restrictedLists, tiles());
      renderHomeSlot();

      expect(await screen.findByRole('link', { name: /Open/ })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Restricted/ })).not.toBeInTheDocument();
    });

    it('says so when the slot has no lists', async () => {
      placeLists({}, tiles());
      renderHomeSlot();

      expect(await screen.findByRole('heading', { level: 4, name: 'Clinic worklists' })).toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });
  });
});
