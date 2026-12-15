import React, { useState } from 'react';
import type { FeatureFlagsStore } from '@openmrs/esm-feature-flags';
import type {} from '@openmrs/esm-globals';
import { createGlobalStore } from '@openmrs/esm-state/mock';
import * as utils from '@openmrs/esm-utils/mock';
import dayjs from 'dayjs';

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
export const importDynamic = jest.fn();

/* esm-error-handling */
export const createErrorHandler = () => jest.fn();

export const reportError = jest.fn().mockImplementation((error) => {
  throw error;
});

/* esm-feature-flags */
export const featureFlagsStore = createGlobalStore<FeatureFlagsStore>('feature-flags', { flags: {} });
export const registerFeatureFlags = jest.fn();
export const registerFeatureFlag = jest.fn();
export const getFeatureFlag = jest.fn().mockReturnValue(true);
export const subscribeToFeatureFlag = jest.fn((name: string, callback) => callback(true));
export const setFeatureFlag = jest.fn();
export const cleanupObsoleteFeatureFlags = jest.fn();
export const setupFeatureFlags = jest.fn();

/* esm-navigation */
export { interpolateUrl, interpolateString } from '@openmrs/esm-navigation';
export const navigate = jest.fn();
export const getHistory = jest.fn(() => ['https://o3.openmrs.org/home']);
export const clearHistory = jest.fn();
export const goBackInHistory = jest.fn();

/* deprecated offline shims; these mirror the no-op implementations in src/deprecated.ts */
export const useConnectivity = jest.fn().mockReturnValue(true);
export const setupOfflineSync = jest.fn();
export const setupDynamicOfflineDataHandler = jest.fn();
export const getDynamicOfflineDataEntries = jest.fn().mockResolvedValue([]);
export const getSynchronizationItems = jest.fn().mockResolvedValue([]);
export const subscribePrecacheStaticDependencies = jest.fn(() => () => {});
export const messageOmrsServiceWorker = jest.fn().mockResolvedValue({
  success: false,
  result: undefined,
  error: 'No service worker has been registered. Offline-related features have been removed from the framework.',
});

/* esm-styleguide */
export const showNotification = jest.fn();
export const showActionableNotification = jest.fn();
export const showToast = jest.fn();
export const showSnackbar = jest.fn();
export const showModal = jest.fn();

export const LeftNavMenu = jest.fn(() => <div>Left Nav Menu</div>);
export const setLeftNav = jest.fn();
export const unsetLeftNav = jest.fn();
export const ResponsiveWrapper = jest.fn(({ children }) => <>{children}</>);
export const ErrorState = jest.fn(() => <div>Error State</div>);

export const CustomOverflowMenu = jest.fn(({ menuTitle, children }) => (
  <div>
    <button>{menuTitle}</button>
    {children}
  </div>
));
export const CustomOverflowMenuItem = jest.fn(({ itemText, ...props }) => (
  <button role="menuitem" {...props}>
    {itemText}
  </button>
));
export const PatientBannerActionsMenu = jest.fn(() => <div>Patient Banner Actions Menu</div>);
export const PatientBannerContactDetails = jest.fn(() => <div>Patient Banner Contact Details</div>);
export const PatientBannerPatientInfo = jest.fn(() => <div>Patient Banner Patient Info</div>);
export const PatientBannerPatientIdentifiers = jest.fn(() => <div>Patient Banner Patient Identifier</div>);
export const PatientBannerToggleContactDetailsButton = jest.fn(() => (
  <div>Patient Banner Toggle Contact Details Button</div>
));
export const PatientPhoto = jest.fn(() => <div>Patient Photo</div>);
export const usePatientPhoto = jest.fn(() => ({
  isLoading: true,
  data: null,
  error: null,
}));

export const ActionMenuButton2 = jest.fn(({ icon: getIcon, label, tagContent, hidden, disabled }) => {
  if (hidden?.([])) {
    return null;
  }

  return (
    <button disabled={disabled?.([])}>
      {getIcon?.({ size: 16 })} {tagContent} {label}
    </button>
  );
});
export const ActionMenu = jest.fn(() => <div>Action Menu</div>);
export const ExportedWorkspace = jest.fn(() => <div>Exported Workspace</div>);
export const launchWorkspace2 = jest.fn();
export const launchWorkspaceGroup2 = jest.fn();
export const closeWorkspaceGroup2 = jest.fn();
export const useWorkspace2Context = jest.fn();

export const OpenmrsDatePicker = jest.fn(({ id, labelText, value, onChange, invalid, isInvalid, invalidText }) => (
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

export const OpenmrsDateRangePicker = jest.fn(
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

export const age = jest.fn((arg) => utils.age(arg));

export function isVersionSatisfied() {
  return true;
}
