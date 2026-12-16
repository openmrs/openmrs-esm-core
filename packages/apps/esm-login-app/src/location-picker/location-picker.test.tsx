import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { screen, waitFor, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SWRConfig } from 'swr';
import userEvent from '@testing-library/user-event';
import {
  LocationPicker,
  navigate,
  openmrsFetch,
  setSessionLocation,
  setUserProperties,
  showSnackbar,
  useConfig,
  useSession,
  type LoggedInUser,
  type Session,
  type FetchResponse,
} from '@openmrs/esm-framework';
import {
  mockLoginLocations,
  validatingLocationFailureResponse,
  validatingLocationSuccessResponse,
} from '../../__mocks__/locations.mock';
import { mockConfig } from '../../__mocks__/config.mock';
import renderWithRouter from '../test-helpers/render-with-router';
import LocationPickerView, { isSafeReturnUrl } from './location-picker-view.component';

const fistLocation = {
  uuid: 'uuid_1',
  name: 'location_1',
};

const secondLocation = {
  uuid: 'uuid_2',
  name: 'location_2',
};

const invalidLocationUuid = '2gf1b7d4-c865-4178-82b0-5932e51503d6';
const userUuid = '90bd24b3-e700-46b0-a5ef-c85afdfededd';

const mockZeroLocationsResponse = {
  data: {
    resourceType: 'Bundle',
    type: 'searchset',
    total: 0,
    entry: [],
  },
} as FetchResponse<fhir.Bundle>;

const mockLocationPicker = vi.mocked(LocationPicker);
const mockOpenmrsFetch = vi.mocked(openmrsFetch);
const mockUseConfig = vi.mocked(useConfig);
const mockUseSession = vi.mocked(useSession);
const mockSetSessionLocation = vi.mocked(setSessionLocation);
const mockSetUserProperties = vi.mocked(setUserProperties);
const mockShowSnackbar = vi.mocked(showSnackbar);
const mockNavigate = vi.mocked(navigate);

beforeEach(() => {
  window.localStorage.clear();
});

describe('LocationPickerView', () => {
  beforeEach(() => {
    mockUseConfig.mockReturnValue(mockConfig);

    mockUseSession.mockReturnValue({
      user: {
        display: 'Testy McTesterface',
        uuid: '90bd24b3-e700-46b0-a5ef-c85afdfededd',
        userProperties: {},
      } as LoggedInUser,
    } as Session);

    const urlResponseMap: Record<string, FetchResponse<unknown>> = {
      [`/ws/fhir2/R4/Location?_id=${fistLocation.uuid}`]: validatingLocationSuccessResponse as FetchResponse<unknown>,
      [`/ws/fhir2/R4/Location?_id=${invalidLocationUuid}`]: validatingLocationFailureResponse as FetchResponse<unknown>,
    };

    mockOpenmrsFetch.mockImplementation(
      async (url) => urlResponseMap[url] ?? (mockLoginLocations as FetchResponse<unknown>),
    );

    mockSetSessionLocation.mockResolvedValue(undefined);
  });

  it('renders the welcome message and location selection form', () => {
    renderWithRouter(LocationPickerView, {
      currentLocationUuid: 'some-location-uuid',
      hideWelcomeMessage: false,
    });

    expect(screen.getByText(/welcome testy mctesterface/i)).toBeInTheDocument();
    expect(
      screen.getByText(/select your location from the list below. use the search bar to find your location/i),
    ).toBeInTheDocument();
  });

  it('disables the confirm button when no location is selected', () => {
    renderWithRouter(LocationPickerView, {});

    const confirmButton = screen.getByRole('button', { name: /confirm/i });
    expect(confirmButton).toBeDisabled();
  });

  it('enables the confirm button when a location is selected', async () => {
    const user = userEvent.setup();
    renderWithRouter(LocationPickerView, {});

    const confirmButton = screen.getByRole('button', { name: /confirm/i });
    expect(confirmButton).toBeDisabled();

    const location = await screen.findByRole('radio', { name: fistLocation.name });
    await user.click(location);

    expect(confirmButton).toBeEnabled();
  });

  describe('Saving location preference', () => {
    it('allows user to save their preferred location for future logins', async () => {
      const user = userEvent.setup();

      renderWithRouter(LocationPickerView, {});

      const location = await screen.findByRole('radio', { name: fistLocation.name });
      const checkbox = screen.getByLabelText(/remember my location for future logins/i);
      const submitButton = screen.getByRole('button', { name: /confirm/i });

      await user.click(location);
      expect(submitButton).toBeEnabled();

      await user.click(checkbox);
      expect(checkbox).toBeChecked();

      await user.click(submitButton);

      await waitFor(() => {
        expect(mockSetSessionLocation).toHaveBeenCalledWith(fistLocation.uuid, expect.anything());
      });

      expect(mockSetUserProperties).toHaveBeenCalledWith(userUuid, {
        defaultLocation: fistLocation.uuid,
      });

      await waitFor(() => {
        expect(mockShowSnackbar).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: 'success',
            title: 'Location saved',
            subtitle: 'Your preferred location has been saved for future logins',
          }),
        );
      });
    });

    it('does not save preference when user submits without checking the checkbox', async () => {
      const user = userEvent.setup();

      renderWithRouter(LocationPickerView, {});

      const location = await screen.findByRole('radio', { name: fistLocation.name });
      const checkbox = screen.getByLabelText(/remember my location for future logins/i);
      const submitButton = screen.getByRole('button', { name: /confirm/i });

      await user.click(location);
      expect(checkbox).not.toBeChecked();

      await user.click(submitButton);

      await waitFor(() => {
        expect(mockSetSessionLocation).toHaveBeenCalledWith(fistLocation.uuid, expect.anything());
      });

      expect(mockSetUserProperties).not.toHaveBeenCalled();
      expect(mockShowSnackbar).not.toHaveBeenCalled();
    });

    it('preselects the last confirmed location on the next login without skipping confirmation', async () => {
      const user = userEvent.setup();
      const account = { uuid: userUuid, display: 'Testy McTesterface', userProperties: {} } as LoggedInUser;
      const firstSession: Session = { authenticated: true, sessionId: 'first-login', user: account };
      const sessionLocation = { uuid: secondLocation.uuid, display: secondLocation.name, links: [] };
      mockUseSession.mockReturnValue(firstSession);
      mockSetSessionLocation.mockResolvedValue({ ...firstSession, sessionLocation });

      const locations = [fistLocation, secondLocation].map(({ uuid, name }) => ({
        resource: { ...validatingLocationSuccessResponse.data.entry[0].resource, id: uuid, name },
      }));
      mockOpenmrsFetch.mockImplementation(async (url) => {
        const uuid = new URL(url, window.location.origin).searchParams.get('_id');
        const entry = uuid ? locations.filter(({ resource }) => resource.id === uuid) : locations;
        return {
          ok: true,
          data: { resourceType: 'Bundle', type: 'searchset', total: entry.length, entry },
        } as FetchResponse<unknown>;
      });

      const renderLoginPicker = () =>
        render(
          <SWRConfig value={{ provider: () => new Map() }}>
            <MemoryRouter>
              <LocationPickerView />
            </MemoryRouter>
          </SWRConfig>,
        );
      const view = renderLoginPicker();
      await user.click(await screen.findByRole('radio', { name: secondLocation.name }));
      expect(screen.getByRole('checkbox', { name: /remember my location for future logins/i })).not.toBeChecked();
      await user.click(screen.getByRole('button', { name: /confirm/i }));
      await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: mockConfig.links.loginSuccess }));
      expect(mockSetSessionLocation).toHaveBeenCalledWith(secondLocation.uuid, expect.anything());
      expect(mockSetUserProperties).not.toHaveBeenCalled();
      view.unmount();

      mockSetSessionLocation.mockClear();
      mockNavigate.mockClear();
      const freshSession = { ...firstSession, sessionId: 'second-login' };
      mockUseSession.mockReturnValue(freshSession);
      mockSetSessionLocation.mockResolvedValue({ ...freshSession, sessionLocation });
      renderLoginPicker();

      await waitFor(() => expect(screen.getByRole('radio', { name: secondLocation.name })).toBeChecked());
      expect(mockSetSessionLocation).not.toHaveBeenCalled();
      expect(mockNavigate).not.toHaveBeenCalled();
      await user.click(screen.getByRole('button', { name: /confirm/i }));
      expect(mockSetSessionLocation).toHaveBeenCalledExactlyOnceWith(secondLocation.uuid, expect.anything());
    });

    it('automatically redirects when user has a valid saved location preference', async () => {
      const validLocationUuid = fistLocation.uuid;
      mockUseSession.mockReturnValue({
        user: {
          display: 'Testy McTesterface',
          uuid: userUuid,
          userProperties: {
            defaultLocation: validLocationUuid,
          },
        } as LoggedInUser,
      } as Session);

      renderWithRouter(LocationPickerView, {});

      await waitFor(() => {
        expect(mockSetSessionLocation).toHaveBeenCalledWith(validLocationUuid, expect.anything());
      });

      expect(mockSetUserProperties).not.toHaveBeenCalled();
    });

    it('shows location picker when saved location preference is invalid', async () => {
      mockUseSession.mockReturnValue({
        user: {
          display: 'Testy McTesterface',
          uuid: userUuid,
          userProperties: {
            defaultLocation: invalidLocationUuid,
          },
        } as LoggedInUser,
      } as Session);

      renderWithRouter(LocationPickerView, {});

      const checkbox = screen.getByLabelText(/remember my location for future logins/i);
      expect(checkbox).toBeChecked();

      expect(screen.getByRole('button', { name: /confirm/i })).toBeInTheDocument();
      expect(mockSetSessionLocation).not.toHaveBeenCalled();
    });
  });

  describe('Updating location preference', () => {
    it('shows location picker when update=true is in URL params', () => {
      mockUseSession.mockReturnValue({
        user: {
          display: 'Testy McTesterface',
          uuid: userUuid,
          userProperties: {
            defaultLocation: fistLocation.uuid,
          },
        } as LoggedInUser,
      } as Session);

      renderWithRouter(LocationPickerView, {}, { routes: ['?update=true'] });

      const checkbox = screen.getByLabelText(/remember my location for future logins/i);
      expect(checkbox).toBeChecked();

      expect(screen.getByRole('button', { name: /confirm/i })).toBeInTheDocument();
      expect(mockSetSessionLocation).not.toHaveBeenCalled();
    });

    it('auto-selects the first location at login when chooseLocation is disabled', async () => {
      mockUseConfig.mockReturnValue({
        ...mockConfig,
        chooseLocation: { ...mockConfig.chooseLocation, enabled: false },
      });

      renderWithRouter(LocationPickerView, {});

      await waitFor(() => {
        expect(mockSetSessionLocation).toHaveBeenCalledWith(
          mockLoginLocations.data.entry[0].resource.id,
          expect.anything(),
        );
      });
    });

    it('does not auto-select a location in the update flow when chooseLocation is disabled', async () => {
      mockUseConfig.mockReturnValue({
        ...mockConfig,
        chooseLocation: { ...mockConfig.chooseLocation, enabled: false },
      });

      // Fresh SWR cache so the location count request is actually made and awaited here.
      render(
        <SWRConfig value={{ provider: () => new Map() }}>
          <MemoryRouter initialEntries={['?update=true']}>
            <LocationPickerView />
          </MemoryRouter>
        </SWRConfig>,
      );

      await waitFor(() => {
        expect(mockOpenmrsFetch).toHaveBeenCalledWith(expect.stringContaining('_count=1'));
      });
      expect(await screen.findByRole('radio', { name: fistLocation.name })).toBeInTheDocument();

      expect(mockSetSessionLocation).not.toHaveBeenCalled();
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('allows user to remove saved preference by unchecking the checkbox', async () => {
      const user = userEvent.setup();

      mockUseSession.mockReturnValue({
        user: {
          display: 'Testy McTesterface',
          uuid: userUuid,
          userProperties: {
            defaultLocation: '1ce1b7d4-c865-4178-82b0-5932e51503d6',
          },
        } as LoggedInUser,
      } as Session);

      renderWithRouter(LocationPickerView, {}, { routes: ['?update=true'] });

      const checkbox = screen.getByLabelText(/remember my location for future logins/i);
      expect(checkbox).toBeChecked();

      const location = screen.getByRole('radio', { name: fistLocation.name });
      await user.click(location);

      expect(mockSetSessionLocation).not.toHaveBeenCalled();

      await user.click(checkbox);
      expect(checkbox).not.toBeChecked();

      const submitButton = screen.getByRole('button', { name: /confirm/i });
      await user.click(submitButton);

      await waitFor(() => {
        expect(mockSetSessionLocation).toHaveBeenCalledWith(fistLocation.uuid, expect.anything());
      });

      expect(mockSetUserProperties).toHaveBeenCalledWith(userUuid, {});

      await waitFor(() => {
        expect(mockShowSnackbar).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: 'success',
            title: 'Location preference removed',
            subtitle: 'You will need to select a location on each login',
          }),
        );
      });
    });

    it('allows user to update their preferred location', async () => {
      const user = userEvent.setup();

      mockUseSession.mockReturnValue({
        user: {
          display: 'Testy McTesterface',
          uuid: userUuid,
          userProperties: {
            defaultLocation: fistLocation.uuid,
          },
        } as LoggedInUser,
      } as Session);

      renderWithRouter(LocationPickerView, {}, { routes: ['?update=true'] });

      const checkbox = screen.getByLabelText(/remember my location for future logins/i);
      expect(checkbox).toBeChecked();

      const location = await screen.findByRole('radio', { name: secondLocation.name });
      const submitButton = screen.getByRole('button', { name: /confirm/i });

      await user.click(location);
      await user.click(submitButton);

      await waitFor(() => {
        expect(mockSetSessionLocation).toHaveBeenCalledWith(secondLocation.uuid, expect.anything());
      });

      expect(mockSetUserProperties).toHaveBeenCalledWith(userUuid, {
        defaultLocation: secondLocation.uuid,
      });

      await waitFor(() => {
        expect(mockShowSnackbar).toHaveBeenCalledWith(
          expect.objectContaining({
            kind: 'success',
            title: 'Location updated',
            subtitle: 'Your preferred login location has been updated',
          }),
        );
      });
    });

    it('does not update preference when user selects the same location', async () => {
      const user = userEvent.setup();

      mockUseSession.mockReturnValue({
        user: {
          display: 'Testy McTesterface',
          uuid: userUuid,
          userProperties: {
            defaultLocation: fistLocation.uuid,
          },
        } as LoggedInUser,
      } as Session);

      renderWithRouter(LocationPickerView, {}, { routes: ['?update=true'] });

      const checkbox = screen.getByLabelText(/remember my location for future logins/i);
      expect(checkbox).toBeChecked();

      const location = await screen.findByRole('radio', { name: fistLocation.name });
      const submitButton = screen.getByRole('button', { name: /confirm/i });

      await user.click(location);
      await user.click(submitButton);

      await waitFor(() => {
        expect(mockSetSessionLocation).toHaveBeenCalledWith(fistLocation.uuid, expect.anything());
      });

      expect(mockSetUserProperties).not.toHaveBeenCalled();
    });
  });

  describe('Zero login locations', () => {
    // useSwrImmutable keys on the URL; without a fresh cache, earlier tests' non-zero
    // count stays cached and the empty state never renders.
    const renderWithFreshCache = (props = {}) => {
      return render(
        <SWRConfig value={{ provider: () => new Map() }}>
          <MemoryRouter>
            <LocationPickerView {...props} />
          </MemoryRouter>
        </SWRConfig>,
      );
    };

    it('shows an empty state and hides the picker, checkbox, and confirm button when no login locations exist', async () => {
      mockOpenmrsFetch.mockResolvedValue(mockZeroLocationsResponse);

      renderWithFreshCache();

      await waitFor(() => {
        expect(screen.getByText('No login locations configured')).toBeInTheDocument();
      });

      expect(
        screen.getByText(
          'This installation has no login locations configured. Please contact your system administrator.',
        ),
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /confirm/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('radio')).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/remember my location/i)).not.toBeInTheDocument();
      expect(mockSetSessionLocation).not.toHaveBeenCalled();
    });
  });

  describe('Location paging', () => {
    it('passes the configured locationsPerRequest to the location picker', async () => {
      mockUseConfig.mockReturnValue({
        ...mockConfig,
        chooseLocation: { ...mockConfig.chooseLocation, locationsPerRequest: 5 },
      });

      renderWithRouter(LocationPickerView, {});

      await waitFor(() => {
        expect(mockLocationPicker.mock.lastCall?.[0]).toMatchObject({ locationsPerRequest: 5 });
      });
    });

    it('falls back to a page size of 1 when locationsPerRequest is zero', async () => {
      mockUseConfig.mockReturnValue({
        ...mockConfig,
        chooseLocation: { ...mockConfig.chooseLocation, locationsPerRequest: 0 },
      });

      renderWithRouter(LocationPickerView, {});

      await waitFor(() => {
        expect(mockLocationPicker.mock.lastCall?.[0]).toMatchObject({ locationsPerRequest: 1 });
      });
    });
  });
});

describe('isSafeReturnUrl', () => {
  it('rejects an absolute external URL', () => {
    expect(isSafeReturnUrl('https://evil.com/openmrs/spa/home')).toBe(false);
  });

  it('accepts an absolute same-origin SPA URL', () => {
    const sameOriginSpaUrl = `${window.location.origin}/openmrs/spa/home`;
    expect(isSafeReturnUrl(sameOriginSpaUrl)).toBe(true);
  });

  it('rejects a protocol-relative external URL', () => {
    expect(isSafeReturnUrl('//evil.com/openmrs/spa/home')).toBe(false);
  });

  it('accepts a same-origin URL outside the SPA base', () => {
    expect(isSafeReturnUrl('/openmrs/admin/index.htm')).toBe(true);
  });

  it('rejects a javascript: URL', () => {
    expect(isSafeReturnUrl('javascript:alert(1)')).toBe(false);
  });

  it('rejects an empty string', () => {
    expect(isSafeReturnUrl('')).toBe(false);
  });

  it('accepts a valid same-origin SPA path', () => {
    expect(isSafeReturnUrl('/openmrs/spa/home')).toBe(true);
  });

  it('accepts a valid same-origin SPA sub-path', () => {
    expect(isSafeReturnUrl('/openmrs/spa/patient/123/chart')).toBe(true);
  });
});

describe('returnToUrl open-redirect protection', () => {
  beforeEach(() => {
    vi.mocked(useConfig).mockReturnValue(mockConfig);

    vi.mocked(useSession).mockReturnValue({
      user: {
        display: 'Testy McTesterface',
        uuid: '90bd24b3-e700-46b0-a5ef-c85afdfededd',
        userProperties: {},
      } as LoggedInUser,
    } as Session);

    vi.mocked(openmrsFetch).mockResolvedValue(mockLoginLocations as FetchResponse<unknown>);
    vi.mocked(setSessionLocation).mockResolvedValue(undefined);
    mockNavigate.mockClear();
  });

  it('rejects an external returnToUrl and falls back to loginSuccess', async () => {
    const user = userEvent.setup();

    renderWithRouter(LocationPickerView, {}, { routes: ['?returnToUrl=https://evil.com/steal-creds'] });

    const location = await screen.findByRole('radio', { name: fistLocation.name });
    await user.click(location);

    const submitButton = screen.getByRole('button', { name: /confirm/i });
    await user.click(submitButton);

    await waitFor(() => {
      expect(mockSetSessionLocation).toHaveBeenCalledWith(fistLocation.uuid, expect.anything());
    });

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({ to: mockConfig.links.loginSuccess });
    });

    expect(mockNavigate).not.toHaveBeenCalledWith({ to: 'https://evil.com/steal-creds' });
  });

  it('rejects a protocol-relative returnToUrl and falls back to loginSuccess', async () => {
    const user = userEvent.setup();

    renderWithRouter(LocationPickerView, {}, { routes: ['?returnToUrl=//evil.com/openmrs/spa/home'] });

    const location = await screen.findByRole('radio', { name: fistLocation.name });
    await user.click(location);

    const submitButton = screen.getByRole('button', { name: /confirm/i });
    await user.click(submitButton);

    await waitFor(() => {
      expect(mockSetSessionLocation).toHaveBeenCalledWith(fistLocation.uuid, expect.anything());
    });

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({ to: mockConfig.links.loginSuccess });
    });

    expect(mockNavigate).not.toHaveBeenCalledWith({ to: '//evil.com/openmrs/spa/home' });
  });

  it('accepts a valid same-origin SPA returnToUrl', async () => {
    const user = userEvent.setup();

    renderWithRouter(LocationPickerView, {}, { routes: ['?returnToUrl=/openmrs/spa/home'] });

    const location = await screen.findByRole('radio', { name: fistLocation.name });
    await user.click(location);

    const submitButton = screen.getByRole('button', { name: /confirm/i });
    await user.click(submitButton);

    await waitFor(() => {
      expect(mockSetSessionLocation).toHaveBeenCalledWith(fistLocation.uuid, expect.anything());
    });

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({ to: '/openmrs/spa/home' });
    });
  });
});
