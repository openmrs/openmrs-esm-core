import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerFeatureFlag, setFeatureFlag } from '@openmrs/esm-framework/src/internal';
import { setupOptionalDependencies } from './optionaldeps';

const { mockOpenmrsFetch } = vi.hoisted(() => ({ mockOpenmrsFetch: vi.fn() }));

// openmrsFetchAll is the real implementation, so these tests exercise following the module list's next links.
vi.mock('../../../framework/esm-api/src/openmrs-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../framework/esm-api/src/openmrs-fetch')>()),
  openmrsFetch: mockOpenmrsFetch,
}));

vi.mock('@openmrs/esm-framework/src/internal', async () => ({
  openmrsFetch: mockOpenmrsFetch,
  openmrsFetchAll: (await import('../../../framework/esm-api/src/openmrs-fetch-all')).openmrsFetchAll,
  registerFeatureFlag: vi.fn(),
  setFeatureFlag: vi.fn(),
  restBaseUrl: '/ws/rest/v1',
}));

const moduleUrl = '/ws/rest/v1/module?v=custom:(uuid,version)';

const providerManagementFlag = {
  flagName: 'providermanagement-module',
  label: 'Provider management',
  description: 'Enables features that need the provider management module',
};

function installFrontendModuleWithOptionalDependency(backendModuleUuid: string, version: string) {
  window.installedModules = [
    [
      '@openmrs/esm-example-app',
      { optionalBackendDependencies: { [backendModuleUuid]: { version, feature: providerManagementFlag } } },
    ],
  ];
}

function moduleListPage(results: Array<{ uuid: string; version: string }>, nextStartIndex?: number) {
  return {
    data: {
      results,
      ...(nextStartIndex !== undefined
        ? {
            links: [
              {
                rel: 'next',
                uri: `http://localhost/openmrs${moduleUrl}&startIndex=${nextStartIndex}`,
              },
            ],
          }
        : {}),
    },
  };
}

// setupOptionalDependencies doesn't return its fetch, so let the module list requests settle.
async function flushRequests() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('setupOptionalDependencies', () => {
  beforeEach(() => {
    window.openmrsBase = '/openmrs';
  });

  afterEach(() => {
    window.installedModules = [];
  });

  it('registers the feature flag for an optional dependency on the second page of backend modules', async () => {
    installFrontendModuleWithOptionalDependency('providermanagement', '^2.0.0');
    mockOpenmrsFetch.mockImplementation((url: string) =>
      Promise.resolve(
        url.includes('startIndex=50')
          ? moduleListPage([{ uuid: 'providermanagement', version: '2.14.0' }])
          : moduleListPage([{ uuid: 'webservices.rest', version: '2.44.0' }], 50),
      ),
    );

    setupOptionalDependencies();

    await vi.waitFor(() =>
      expect(registerFeatureFlag).toHaveBeenCalledWith(
        'providermanagement-module',
        'Provider management',
        'Enables features that need the provider management module',
      ),
    );
    expect(setFeatureFlag).toHaveBeenCalledWith('providermanagement-module', true);
    expect(mockOpenmrsFetch).toHaveBeenCalledTimes(2);
  });

  it('registers the feature flag when the optional dependency is on the first page', async () => {
    installFrontendModuleWithOptionalDependency('providermanagement', '^2.0.0');
    mockOpenmrsFetch.mockResolvedValue(moduleListPage([{ uuid: 'providermanagement', version: '2.14.0' }]));

    setupOptionalDependencies();

    await vi.waitFor(() => expect(setFeatureFlag).toHaveBeenCalledWith('providermanagement-module', true));
    expect(mockOpenmrsFetch).toHaveBeenCalledTimes(1);
  });

  it("doesn't register the feature flag when the installed version doesn't satisfy the requirement", async () => {
    installFrontendModuleWithOptionalDependency('providermanagement', '^3.0.0');
    mockOpenmrsFetch.mockResolvedValue(moduleListPage([{ uuid: 'providermanagement', version: '2.14.0' }]));

    setupOptionalDependencies();
    await flushRequests();

    expect(mockOpenmrsFetch).toHaveBeenCalled();
    expect(registerFeatureFlag).not.toHaveBeenCalled();
    expect(setFeatureFlag).not.toHaveBeenCalled();
  });

  it("doesn't register any feature flag when a page of backend modules fails to load", async () => {
    installFrontendModuleWithOptionalDependency('providermanagement', '^2.0.0');
    mockOpenmrsFetch.mockImplementation((url: string) =>
      url.includes('startIndex=50')
        ? Promise.reject(new Error('Network error'))
        : Promise.resolve(moduleListPage([{ uuid: 'providermanagement', version: '2.14.0' }], 50)),
    );

    setupOptionalDependencies();
    await flushRequests();

    expect(mockOpenmrsFetch).toHaveBeenCalledTimes(2);
    expect(registerFeatureFlag).not.toHaveBeenCalled();
  });

  it("doesn't request the backend modules when no frontend module has an optional dependency", async () => {
    window.installedModules = [['@openmrs/esm-example-app', {}]];

    setupOptionalDependencies();
    await flushRequests();

    expect(mockOpenmrsFetch).not.toHaveBeenCalled();
  });
});
