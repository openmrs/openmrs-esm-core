import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  navigate,
  openmrsFetch,
  setSessionLocation,
  useConfig,
  useSession,
  type LoggedInUser,
  type Session,
  type FetchResponse,
} from '@openmrs/esm-framework';
import { mockConfig } from '../../__mocks__/config.mock';
import { getLastLoginLocationKey } from './last-login-location';
import LocationPickerView from './location-picker-view.component';

const first = { resource: { id: 'uuid_1', name: 'location_1', status: 'active', resourceType: 'Location' } };
const last = { resource: { id: 'uuid_2', name: 'location_2', status: 'active', resourceType: 'Location' } };
const account = { uuid: 'test-user', display: 'Test User', userProperties: {} } as LoggedInUser;
const session: Session = { authenticated: true, sessionId: 'test-session', user: account };
const confirmed = (uuid: string) => ({
  loaded: true,
  session: { ...session, sessionLocation: { uuid, display: uuid, links: [] } },
});
const bundle = (...entry: Array<typeof first>) => ({ ok: true, data: { total: entry.length, entry } }) as FetchResponse;
const mockFetch = vi.mocked(openmrsFetch);
const mockSetLocation = vi.mocked(setSessionLocation);
const confirm = () => screen.getByRole('button', { name: /confirm/i });
const installation = '/openmrs';
const key = () => getLastLoginLocationKey(account.uuid);
const locationLookup = expect.stringContaining('_id=');

function renderLoginPicker() {
  return render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <MemoryRouter>
        <LocationPickerView />
      </MemoryRouter>
    </SWRConfig>,
  );
}

describe('last login location', () => {
  beforeEach(() => {
    window.openmrsBase = installation;
    window.localStorage.clear();
    vi.mocked(useConfig).mockReturnValue({
      ...mockConfig,
      chooseLocation: { ...mockConfig.chooseLocation, useLoginLocationTag: true },
    });
    vi.mocked(useSession).mockReturnValue(session);
    mockSetLocation.mockResolvedValue(confirmed(last.resource.id));
    mockFetch.mockImplementation(async (url) => (url.includes('_id=') ? bundle(last) : bundle(first, last)));
  });

  afterEach(() => {
    window.openmrsBase = installation;
    vi.restoreAllMocks();
  });

  it('validates the remembered location against the configured login tag', async () => {
    window.localStorage.setItem(key(), last.resource.id);
    renderLoginPicker();
    await waitFor(() => expect(screen.getByRole('radio', { name: last.resource.name })).toBeChecked());
    expect(mockFetch).toHaveBeenCalledWith('/ws/fhir2/R4/Location?_id=uuid_2&_tag=Login+Location');
    expect(mockSetLocation).not.toHaveBeenCalled();
  });

  it.each(['account', 'installation'])('does not restore the hint for a different %s', async (scope) => {
    window.localStorage.setItem(key(), last.resource.id);
    if (scope === 'account') {
      vi.mocked(useSession).mockReturnValue({ ...session, user: { ...account, uuid: 'other-user' } });
    } else {
      window.openmrsBase = '/another-openmrs';
    }

    renderLoginPicker();
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(mockFetch).not.toHaveBeenCalledWith(locationLookup);
    expect(confirm()).toBeDisabled();
  });

  it.each([
    ['no eligible location', bundle()],
    ['an inactive location', bundle({ resource: { ...last.resource, status: 'inactive' } })],
    ['a different location', bundle(first)],
  ])('ignores a stored location when validation returns %s', async (_, response) => {
    window.localStorage.setItem(key(), last.resource.id);
    mockFetch.mockImplementation(async (url) => (url.includes('_id=') ? response : bundle(first, last)));
    renderLoginPicker();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith(locationLookup));
    expect(screen.getByRole('radio', { name: last.resource.name })).not.toBeChecked();
    expect(confirm()).toBeDisabled();
  });

  it('keeps a manual choice when validation finishes later', async () => {
    window.localStorage.setItem(key(), last.resource.id);
    let resolve: (response: FetchResponse) => void;
    const promise = new Promise<FetchResponse>((resolvePromise) => {
      resolve = resolvePromise;
    });
    mockFetch.mockImplementation(async (url) => (url.includes('_id=') ? promise : bundle(first, last)));

    renderLoginPicker();
    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith(locationLookup));
    const choice = screen.getByRole('radio', { name: first.resource.name });
    await userEvent.setup().click(choice);
    await act(async () => resolve(bundle(last)));
    expect(choice).toBeChecked();
    expect(screen.getByRole('radio', { name: last.resource.name })).not.toBeChecked();
  });

  it('remembers an unchecked manual confirmation from the framework session store', async () => {
    const user = userEvent.setup();
    renderLoginPicker();
    await user.click(screen.getByRole('radio', { name: last.resource.name }));
    await user.click(confirm());
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(window.localStorage.getItem(key())).toBe(last.resource.id);
  });

  it.each([
    ['an unauthenticated session', { loaded: true, session: { ...session, authenticated: false } }],
    ['the wrong location', confirmed(first.resource.id)],
    [
      'the wrong account',
      {
        ...confirmed(last.resource.id),
        session: { ...confirmed(last.resource.id).session, user: { ...account, uuid: 'other-user' } },
      },
    ],
  ])('keeps the previous hint if the session update returns %s', async (_, response) => {
    window.localStorage.setItem(key(), first.resource.id);
    mockSetLocation.mockResolvedValue(response);
    const user = userEvent.setup();
    renderLoginPicker();
    await user.click(screen.getByRole('radio', { name: last.resource.name }));
    await user.click(confirm());
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(window.localStorage.getItem(key())).toBe(first.resource.id);
  });

  it('keeps the previous hint if the session update rejects', async () => {
    window.localStorage.setItem(key(), first.resource.id);
    mockSetLocation.mockRejectedValueOnce(new Error('Session update failed'));
    const user = userEvent.setup();
    renderLoginPicker();
    await user.click(screen.getByRole('radio', { name: last.resource.name }));
    await user.click(confirm());
    await waitFor(() => expect(confirm()).toBeEnabled());
    expect(window.localStorage.getItem(key())).toBe(first.resource.id);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('continues login when writing browser storage fails', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage unavailable', 'QuotaExceededError');
    });
    const user = userEvent.setup();
    renderLoginPicker();
    await user.click(screen.getByRole('radio', { name: last.resource.name }));
    await user.click(confirm());
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: mockConfig.links.loginSuccess }));
  });
});
