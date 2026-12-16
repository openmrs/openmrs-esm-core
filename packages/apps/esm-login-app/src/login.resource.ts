import { useMemo } from 'react';
import useSwrImmutable from 'swr/immutable';
import { fhirBaseUrl, openmrsFetch, type FetchResponse } from '@openmrs/esm-framework';
import type { LocationResponse } from './types';

export function useValidateLocationUuid(locationUuid?: string, locationTag?: string) {
  const params = new URLSearchParams({ _id: locationUuid ?? '' });
  if (locationTag) {
    params.set('_tag', locationTag);
  }
  const url = locationUuid ? `${fhirBaseUrl}/Location?${params}` : null;
  const { data, error, isLoading } = useSwrImmutable<FetchResponse<LocationResponse>>(url, openmrsFetch, {
    shouldRetryOnError(err) {
      if (err?.response?.status) {
        return err.response.status >= 500;
      }

      return false;
    },
  });

  const results = useMemo(
    () => ({
      isLocationValid: data?.ok && data?.data.total > 0,
      defaultLocation: data?.data?.entry ?? [],
      error,
      isLoading,
    }),
    [data, isLoading, error],
  );

  return results;
}
