import React, { useState } from 'react';
import dayjs from 'dayjs';
import { vi } from 'vitest';
import type { FeatureFlagsStore } from '@openmrs/esm-feature-flags';
import type {} from '@openmrs/esm-globals';
import { createGlobalStore } from '@openmrs/esm-state/mock';
import * as utils from '@openmrs/esm-utils/mock';

window.i18next = { ...window.i18next, language: 'en' };

export * from '@openmrs/esm-api/mock';
export * from '@openmrs/esm-emr-api/mock';
export * from '@openmrs/esm-config/mock';
export * from '@openmrs/esm-context';
export * from '@openmrs/esm-expression-evaluator/src/public';
export * from '@openmrs/esm-extensions/mock';
export * from '@openmrs/esm-react-utils/mock';
export * from '@openmrs/esm-state/mock';
export * from '@openmrs/esm-styleguide/mock';
export * from '@openmrs/esm-translations/mock';

export {
  parseDate,
  formatDate,
  formatPartialDate,
  formatDatetime,
  formatTime,
  formatDuration,
  formatDurationBetween,
  duration,
  ageAsDuration,
  isOmrsDateToday,
  matchLocale,
  toLanguageTag,
  getLocaleDisplayName,
} from '@openmrs/esm-utils';

/* esm-globals */

export function setupPaths(config: any) {
  window.openmrsBase = config.apiUrl;
  window.spaBase = config.spaPath;
  window.spaEnv = config.env || 'production';
  window.spaVersion = process.env.BUILD_VERSION ?? 'local';
  window.applicationVersion = config.applicationVersion;
  window.getOpenmrsSpaBase = () => `${window.spaBase}/`;
}

/* esm-dynamic-loading */
export const importDynamic = vi.fn();

/* esm-error-handling */
export const createErrorHandler = () => vi.fn();

export const reportError = vi.fn().mockImplementation((error) => {
  throw error;
});

/* esm-feature-flags */
export const featureFlagsStore = createGlobalStore<FeatureFlagsStore>('feature-flags', { flags: {} });
export const registerFeatureFlags = vi.fn();
export const registerFeatureFlag = vi.fn();
export const getFeatureFlag = vi.fn().mockReturnValue(true);
export const subscribeToFeatureFlag = vi.fn((name: string, callback) => callback(true));
export const setFeatureFlag = vi.fn();
export const cleanupObsoleteFeatureFlags = vi.fn();
export const setupFeatureFlags = vi.fn();

/* esm-navigation */
export { interpolateUrl, interpolateString } from '@openmrs/esm-navigation';
export const navigate = vi.fn();
export const getHistory = vi.fn(() => ['https://o3.openmrs.org/home']);
export const clearHistory = vi.fn();
export const goBackInHistory = vi.fn();

/* deprecated offline shims; these mirror the no-op implementations in src/deprecated.ts */
export const useConnectivity = vi.fn().mockReturnValue(true);
export const setupOfflineSync = vi.fn();
export const setupDynamicOfflineDataHandler = vi.fn();
export const getDynamicOfflineDataEntries = vi.fn().mockResolvedValue([]);
export const getSynchronizationItems = vi.fn().mockResolvedValue([]);
export const subscribePrecacheStaticDependencies = vi.fn(() => () => {});
export const messageOmrsServiceWorker = vi.fn().mockResolvedValue({
  success: false,
  result: undefined,
  error: 'No service worker has been registered. Offline-related features have been removed from the framework.',
});

/* esm-styleguide */
export const showNotification = vi.fn();
export const showActionableNotification = vi.fn();
export const showToast = vi.fn();
export const showSnackbar = vi.fn();
export const showModal = vi.fn();

export const LeftNavMenu = vi.fn(() => <div>Left Nav Menu</div>);
export const setLeftNav = vi.fn();
export const unsetLeftNav = vi.fn();
export const ResponsiveWrapper = vi.fn(({ children }) => <>{children}</>);
export const ErrorState = vi.fn(() => <div>Error State</div>);

export const CustomOverflowMenu = vi.fn(({ menuTitle, children }) => (
  <div>
    <button>{menuTitle}</button>
    {children}
  </div>
));
export const CustomOverflowMenuItem = vi.fn(({ itemText, ...props }) => (
  <button role="menuitem" {...props}>
    {itemText}
  </button>
));
export const PatientBannerActionsMenu = vi.fn(() => <div>Patient Banner Actions Menu</div>);
export const PatientBannerContactDetails = vi.fn(() => <div>Patient Banner Contact Details</div>);
export const PatientBannerPatientInfo = vi.fn(() => <div>Patient Banner Patient Info</div>);
export const PatientBannerPatientIdentifiers = vi.fn(() => <div>Patient Banner Patient Identifier</div>);
export const PatientBannerToggleContactDetailsButton = vi.fn(() => (
  <div>Patient Banner Toggle Contact Details Button</div>
));
export const PatientPhoto = vi.fn(() => <div>Patient Photo</div>);
export const usePatientPhoto = vi.fn(() => ({
  isLoading: true,
  data: null,
  error: null,
}));

export const ActionMenuButton2 = vi.fn(({ icon: getIcon, label, tagContent, hidden, disabled }) => {
  if (hidden?.([])) {
    return null;
  }

  return (
    <button disabled={disabled?.([])}>
      {getIcon?.({ size: 16 })} {tagContent} {label}
    </button>
  );
});
export const ActionMenu = vi.fn(() => <div>Action Menu</div>);
export const ExportedWorkspace = vi.fn(() => <div>Exported Workspace</div>);
export const launchWorkspace2 = vi.fn();
export const launchWorkspaceGroup2 = vi.fn();
export const closeWorkspaceGroup2 = vi.fn();
export const useWorkspace2Context = vi.fn();

export const OpenmrsDatePicker = vi.fn(({ id, labelText, value, onChange, invalid, isInvalid, invalidText }) => (
  <>
    <label htmlFor={id}>{labelText}</label>
    <input
      id={id}
      type="text"
      value={value ? dayjs(value).format('DD/MM/YYYY') : ''}
      onChange={(evt) => onChange?.(dayjs(evt.target.value).toDate())}
    />
    {(invalid || isInvalid) && <span>{invalidText}</span>}
  </>
));

export const OpenmrsDateRangePicker = vi.fn(
  ({ id, labelText, value = [], onChange, invalid, isInvalid, invalidText }) => {
    const [inputValue, setInputValue] = useState(() => {
      const [start, end] = value;
      const formattedStart = start ? dayjs(start).format('DD/MM/YYYY') : 'dd/mm/yyyy';
      const formattedEnd = end ? dayjs(end).format('DD/MM/YYYY') : 'dd/mm/yyyy';
      return `${formattedStart}–${formattedEnd}`;
    });

    const handleChange = (e) => {
      const raw = e.target.value;
      setInputValue(raw);

      const [startStr, endStr] = raw.split('–');
      const start = dayjs(startStr, 'DD/MM/YYYY', true);
      const end = dayjs(endStr, 'DD/MM/YYYY', true);

      if (start.isValid() && end.isValid()) {
        onChange?.([start.toDate(), end.toDate()]);
      }
    };

    return (
      <div>
        <label htmlFor={id}>{labelText}</label>
        <input id={id} type="text" value={inputValue} onChange={handleChange} />
        {(invalid || isInvalid) && <span>{invalidText}</span>}
      </div>
    );
  },
);

/* esm-utils */
export {
  getDefaultsFromConfigSchema,
  getPatientName,
  formatPatientName,
  selectPreferredName,
} from '@openmrs/esm-utils';

export const age = vi.fn((arg) => utils.age(arg));

export function isVersionSatisfied() {
  return true;
}
