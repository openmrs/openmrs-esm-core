import useSWRImmutable from 'swr/immutable';
import { openmrsFetch, restBaseUrl, sameOriginPhotoUrl, useConfig } from '@openmrs/esm-framework';

/**
 * A patient's photo, found the way PatientPhoto finds it: the latest obs of the styleguide's photo
 * concept, whose value links to the image. The link is checked with the same sameOriginPhotoUrl.
 */

interface PhotoObs {
  value?: { links?: { uri?: string } };
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A failed lookup counts as no photo until the page reloads, so a broken or unreachable server costs
// one request per patient, not one each time their row is drawn again.
const fetchPhotoUrl = ([, url]: [string, string]) =>
  openmrsFetch<{ results: Array<PhotoObs> }>(url).then(
    ({ data }) => sameOriginPhotoUrl(data.results[0]?.value?.links?.uri),
    () => null,
  );

/**
 * The patient's photo URL, or null to keep the generated tile. Looked up once per patient: rows redrawn
 * as the query changes, and the same patient in another row or another opening, share the result.
 */
export function usePatientPhotoUrl(patientUuid: string) {
  const { patientPhotoConceptUuid } = useConfig<{ patientPhotoConceptUuid?: string | null }>({
    externalModuleName: '@openmrs/esm-styleguide',
  });
  // The uuid comes from a provider, so only a real one is put in a credentialed request.
  const url =
    patientPhotoConceptUuid && uuidPattern.test(patientUuid)
      ? `${restBaseUrl}/obs?${new URLSearchParams({
          patient: patientUuid,
          concept: patientPhotoConceptUuid,
          v: 'full',
          limit: '1',
        })}`
      : null;
  // The app shell shares one SWR cache, and this entry holds a URL, not the FetchResponse others would
  // expect under the bare request URL.
  const { data, mutate } = useSWRImmutable(url ? ['omnibar/patient-photo', url] : null, fetchPhotoUrl);
  return {
    photoUrl: data ?? null,
    /** For an image that fails to load: every row for this patient goes back to the tile, for good. */
    forgetPhoto: () => mutate(null, { revalidate: false }),
  };
}
