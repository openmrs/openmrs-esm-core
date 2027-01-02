import React, { type PropsWithChildren } from 'react';
import { vi } from 'vitest';
import { openmrsFetch } from '@openmrs/esm-api/mock';
import { configSchema } from '@openmrs/esm-config/mock';
import { getExtensionInternalStore } from '@openmrs/esm-extensions/mock';
import { createGlobalStore } from '@openmrs/esm-state/mock';
import { ComponentContext as realComponentContext } from './src/ComponentContext';
import { isDesktop as realIsDesktop } from './src/useLayoutType';
import { useFhirFetchAll as realUseFhirFetchAll } from './src/useFhirFetchAll';
import { useFhirInfinite as realUseFhirInfinite } from './src/useFhirInfinite';
import { useFhirPagination as realUseFhirPagination } from './src/useFhirPagination';
import { useOpenmrsFetchAll as realUseOpenmrsFetchAll } from './src/useOpenmrsFetchAll';
import { useOpenmrsInfinite as realUseOpenmrsInfinite } from './src/useOpenmrsInfinite';
import { useOpenmrsPagination as realUseOpenmrsrPagination } from './src/useOpenmrsPagination';
import { useVisitContextStore as realUseVisitContextStore } from './src/useVisitContextStore';
import { usePagination as realUsePagination } from './src/usePagination';
import { usePaginationInfo as realUsePaginationInfo } from './src/usePaginationInfo';
export { ConfigurableLink } from './src/ConfigurableLink';
export { RenderIfValueIsTruthy } from './src/RenderIfValueIsTruthy';
export { useStore, useStoreWithActions, createUseStore } from './src/useStore';
import * as utils from '@openmrs/esm-utils';

export const ComponentContext = realComponentContext;

export const openmrsComponentDecorator = vi.fn().mockImplementation(() => (component: React.ReactNode) => component);

export const useAttachments = vi.fn(() => ({
  isLoading: true,
  data: [],
  error: null,
  mutate: vi.fn(),
  isValidating: true,
}));

export const useExtensionContext = vi.fn(() => React.useContext(ComponentContext).extension);

// eslint-disable-next-line @typescript-eslint/consistent-type-imports
export const useConfig = vi.fn<typeof import('@openmrs/esm-react-utils').useConfig>(
  (options?: { externalModuleName?: string }) => {
    if (options?.externalModuleName) {
      console.warn(`Mock useConfig called with externalModuleName: ${options.externalModuleName}`);
    }
    return utils.getDefaultsFromConfigSchema(configSchema);
  },
);

export const useCurrentPatient = vi.fn(() => []);

export const usePatient = vi.fn(() => ({
  isLoading: true,
  patient: null,
  patientUuid: null,
  error: null,
}));

export const useSession = vi.fn(() => ({
  authenticated: false,
  sessionId: '',
}));

export const useLayoutType = vi.fn(() => 'desktop');

export const useRenderableExtensions = vi.fn(() => []);

export const useAssignedExtensions = vi.fn(() => []);

export const useExtensionSlotMeta = vi.fn(() => ({}));

export const useConnectedExtensions = vi.fn(() => []);

export const UserHasAccess = vi.fn((props: PropsWithChildren) => {
  return props.children;
});

export const useExtensionInternalStore = createGlobalStore('extensionInternal', getExtensionInternalStore());

export const useExtensionStore = vi.fn();

// The mock models a slot with no connected extensions, so it always renders `fallback`, as the real component does
// in that state. `select` is not simulated (it cannot change an empty list). Tests that need a populated slot can
// override this with `ExtensionSlot.mockImplementation(...)`.
export const ExtensionSlot = vi.fn(({ children, fallback }) => (
  <>
    {children}
    {fallback}
  </>
));

export const Extension = vi.fn((props: any) => <slot />);

export const useFeatureFlag = vi.fn().mockReturnValue(true);

export const usePagination = vi.fn(realUsePagination);
export const usePaginationInfo = vi.fn(realUsePaginationInfo);

export const useOpenmrsPagination = vi.fn(realUseOpenmrsrPagination);
export const useOpenmrsInfinite = vi.fn(realUseOpenmrsInfinite);
export const useOpenmrsFetchAll = vi.fn(realUseOpenmrsFetchAll);
export const useFhirPagination = vi.fn(realUseFhirPagination);
export const useFhirInfinite = vi.fn(realUseFhirInfinite);
export const useFhirFetchAll = vi.fn(realUseFhirFetchAll);

export const useVisit = vi.fn(() => ({
  error: null,
  mutate: vi.fn(),
  isValidating: true,
  currentVisit: null,
  activeVisit: null,
  currentVisitIsRetrospective: false,
}));

export const useVisitContextStore = vi.fn(realUseVisitContextStore);

export const useVisitTypes = vi.fn(() => []);

export const useAbortController = vi.fn(() => {
  let aborted = false;
  return {
    abort: () => {
      aborted = true;
    },
    signal: {
      aborted,
    },
  } as AbortController;
});

export const useOpenmrsSWR = vi.fn((key: string | Array<any>) => {
  return { data: openmrsFetch(key.toString()) };
});

export const useDebounce = vi.fn((value) => value);

export const useOnClickOutside = vi.fn(function useOnClickOutside() {
  return React.useRef(null);
});

export const useOnVisible = vi.fn(function useOnVisible() {
  return React.useRef(null);
});

export const useBodyScrollLock = vi.fn();

export const isDesktop = vi.fn(realIsDesktop);

export const useLocations = vi.fn(() => []);

export const toOmrsIsoString = vi.fn((date: Date) => date.toISOString());

export const toDateObjectStrict = vi.fn((date: string) => new Date(date));

export const getLocale = vi.fn(() => 'en');

export const useAppContext = vi.fn();

export const useAssignedExtensionIds = vi.fn();

export const useDefineAppContext = vi.fn();

export const useExtensionSlot = vi.fn();

export const useForceUpdate = vi.fn();

export const useLeftNav = vi.fn();

export const useLeftNavStore = vi.fn();

// TODO: Remove this in favour of usePrimaryIdentifierCode below
export const usePrimaryIdentifierResource = vi.fn();

export const usePrimaryIdentifierCode = vi.fn();

export const useEmrConfiguration = vi.fn(() => ({
  emrConfiguration: undefined,
  isLoadingEmrConfiguration: false,
  mutateEmrConfiguration: vi.fn(),
  errorFetchingEmrConfiguration: undefined,
}));
