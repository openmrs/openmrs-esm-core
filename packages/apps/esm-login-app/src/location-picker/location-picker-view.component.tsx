import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Button, Checkbox, InlineLoading } from '@carbon/react';
import { useLocation, type Location, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  getCoreTranslation,
  interpolateUrl,
  LocationPicker,
  navigate,
  setSessionLocation,
  type Session,
  type SessionStore,
  useConfig,
  useSession,
  WarningIcon,
} from '@openmrs/esm-framework';
import { useDefaultLocation, useLocationCount, useRememberedLoginLocation } from './location-picker.resource';
import { getLastLoginLocationKey, readLastLoginLocation, saveLastLoginLocation } from './last-login-location';
import type { ConfigSchema } from '../config-schema';
import type { LoginReferrer } from '../login/login.component';
import styles from './location-picker.scss';

/**
 * Validates that a returnToUrl is safe to navigate to.
 * Only same-origin URLs are permitted, preventing open-redirect attacks after login.
 */
export function isSafeReturnUrl(url: string): boolean {
  if (!url) {
    return false;
  }

  try {
    const interpolatedUrl = interpolateUrl(url);
    const parsed = new URL(interpolatedUrl, window.location.origin);
    return parsed.origin === window.location.origin;
  } catch {
    return false;
  }
}

interface LocationPickerProps {
  hideWelcomeMessage?: boolean;
  currentLocationUuid?: string;
}

const LocationPickerView: React.FC<LocationPickerProps> = ({ hideWelcomeMessage, currentLocationUuid }) => {
  const { t } = useTranslation();
  const config = useConfig<ConfigSchema>();
  const { chooseLocation } = config;
  const [searchParams] = useSearchParams();
  const checkboxId = useId();
  const isUpdateFlow = useMemo(() => searchParams.get('update') === 'true', [searchParams]);
  const { defaultLocation, isLoadingDefaultLocation, updateDefaultLocation, savePreference, setSavePreference } =
    useDefaultLocation(isUpdateFlow);
  const {
    isLoading: isLoadingLocationCount,
    locationCount,
    firstLocation,
  } = useLocationCount(chooseLocation.useLoginLocationTag);

  const { authenticated, user, sessionLocation } = useSession();
  const { currentUser, userProperties } = useMemo(
    () => ({
      currentUser: user?.display,
      userProperties: user?.userProperties,
    }),
    [user],
  );

  const hasNoLocations = !isLoadingLocationCount && locationCount === 0;

  // A cleared selection (including when searching) must take precedence over the browser hint.
  const [selectedLocation, setSelectedLocation] = useState<string | null | undefined>(() => {
    if (currentLocationUuid && hideWelcomeMessage) {
      return currentLocationUuid;
    }
    return sessionLocation?.uuid ?? defaultLocation ?? undefined;
  });

  const locationTag = chooseLocation.useLoginLocationTag ? 'Login Location' : undefined;
  const isManualLoginPicker = chooseLocation.enabled && !isUpdateFlow && !hideWelcomeMessage && locationCount !== 1;
  const storageKey =
    isManualLoginPicker && authenticated && user?.uuid ? getLastLoginLocationKey(user.uuid) : undefined;
  const lastLocationUuid = useMemo(() => readLastLoginLocation(storageKey), [storageKey]);
  const rememberedLocationUuid =
    !isLoadingLocationCount &&
    !hasNoLocations &&
    !sessionLocation?.uuid &&
    !defaultLocation &&
    !isLoadingDefaultLocation
      ? lastLocationUuid
      : undefined;
  const rememberedLocation = useRememberedLoginLocation(rememberedLocationUuid, locationTag);

  const activeLocation =
    selectedLocation === undefined ? rememberedLocation?.resource.id : (selectedLocation ?? undefined);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { state } = useLocation() as unknown as Omit<Location, 'state'> & {
    state: LoginReferrer;
  };

  const changeLocation = useCallback(
    (locationUuid: string, saveUserPreference: boolean, lastLoginLocationKey?: string) => {
      setIsSubmitting(true);

      const referrer = state?.referrer;
      const returnToUrl = searchParams.get('returnToUrl');

      const sessionDefined = setSessionLocation(locationUuid, new AbortController());

      updateDefaultLocation(locationUuid, saveUserPreference);
      sessionDefined.then(
        (result: SessionStore | Session | undefined) => {
          const session = result && ('loaded' in result ? result.session : result);
          if (
            lastLoginLocationKey &&
            session?.authenticated &&
            session.user?.uuid === user?.uuid &&
            session.sessionLocation?.uuid === locationUuid
          ) {
            saveLastLoginLocation(lastLoginLocationKey, locationUuid);
          }
          if (referrer && referrer.startsWith('/') && !['/', '/login', '/login/location'].includes(referrer)) {
            navigate({ to: '${openmrsSpaBase}' + referrer });
            return;
          }
          if (returnToUrl && isSafeReturnUrl(returnToUrl)) {
            navigate({ to: returnToUrl });
          } else {
            navigate({ to: config.links.loginSuccess });
          }
        },
        () => {
          if (lastLoginLocationKey) {
            setIsSubmitting(false);
          }
        },
      );
    },
    [state?.referrer, config.links.loginSuccess, updateDefaultLocation, searchParams, user?.uuid],
  );

  // Handle cases where the location picker is disabled or there is only one location.
  // Skipped in the update flow so the "Change location" link always shows the picker.
  useEffect(() => {
    if (isLoadingLocationCount || isUpdateFlow) return;

    if (locationCount === 1 || (!chooseLocation.enabled && locationCount > 0)) {
      if (firstLocation?.resource?.id) {
        changeLocation(firstLocation.resource.id, true);
      } else {
        console.error('Expected location data is missing', { firstLocation, locationCount });
      }
    }
  }, [locationCount, isLoadingLocationCount, isUpdateFlow]);

  // Handle cases where the login location is present in the userProperties.
  useEffect(() => {
    if (isUpdateFlow) {
      return;
    }
    if (defaultLocation && !isSubmitting) {
      setSelectedLocation(defaultLocation);
      changeLocation(defaultLocation, true);
    }
  }, [changeLocation, isSubmitting, defaultLocation, isUpdateFlow]);

  const handleSubmit = useCallback(
    (evt: React.FormEvent<HTMLFormElement>) => {
      evt.preventDefault();

      if (!activeLocation) {
        return;
      }

      changeLocation(activeLocation, savePreference, savePreference ? undefined : storageKey);
    },
    [activeLocation, changeLocation, savePreference, storageKey],
  );

  return (
    <div className={styles.locationPickerContainer}>
      <form onSubmit={handleSubmit}>
        <div className={styles.locationCard}>
          <div className={styles.paddedContainer}>
            {hasNoLocations ? (
              <div className={styles.emptyStateContainer} role="status">
                <WarningIcon className={styles.emptyStateIcon} size={24} />
                <p className={styles.emptyStateTitle}>{t('noLoginLocations', 'No login locations configured')}</p>
                <p className={styles.emptyStateMessage}>
                  {t(
                    'noLoginLocationsMessage',
                    'This installation has no login locations configured. Please contact your system administrator.',
                  )}
                </p>
              </div>
            ) : (
              <>
                <p className={styles.welcomeTitle}>
                  {t('welcome', 'Welcome')} {currentUser}
                </p>
                <p className={styles.welcomeMessage}>
                  {t(
                    'selectYourLocation',
                    'Select your location from the list below. Use the search bar to find your location.',
                  )}
                </p>
              </>
            )}
          </div>
          {!hasNoLocations && (
            <>
              <LocationPicker
                selectedLocationUuid={activeLocation}
                defaultLocationUuid={userProperties?.defaultLocation}
                pinnedLocation={rememberedLocation}
                locationTag={locationTag}
                locationsPerRequest={Math.max(chooseLocation.locationsPerRequest, 1)}
                onChange={(locationUuid) => setSelectedLocation(locationUuid ?? null)}
              />
              <div className={styles.footerContainer}>
                <Checkbox
                  className={styles.savePreferenceCheckbox}
                  checked={savePreference}
                  id={checkboxId}
                  labelText={t('rememberLocationForFutureLogins', 'Remember my location for future logins')}
                  onChange={(_, { checked }) => setSavePreference(checked)}
                />
                <Button
                  className={styles.confirmButton}
                  kind="primary"
                  type="submit"
                  disabled={!activeLocation || isSubmitting}
                >
                  {isSubmitting ? (
                    <InlineLoading className={styles.loader} description={t('submitting', 'Submitting')} />
                  ) : (
                    <span>{getCoreTranslation('confirm')}</span>
                  )}
                </Button>
              </div>
            </>
          )}
        </div>
      </form>
    </div>
  );
};

export default LocationPickerView;
