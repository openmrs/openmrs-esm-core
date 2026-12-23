import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { getFhirServerPaginationHandlers, useFhirPagination } from './useFhirPagination';

beforeEach(() => {
  vi.stubGlobal('location', new URL('https://frontend.example/openmrs/spa/'));
});

afterEach(() => vi.unstubAllGlobals());

it('moves a FHIR next link from a backend port onto the page origin', () => {
  const bundle = {
    resourceType: 'Bundle',
    link: [
      { relation: 'next', url: 'http://backend.example:8080/openmrs/ws/fhir2/R4?_getpages=abc&_getpagesoffset=1' },
    ],
  } as fhir.Bundle;

  expect(getFhirServerPaginationHandlers().getNextUrl(bundle)).toBe(
    'https://frontend.example/openmrs/ws/fhir2/R4?_getpages=abc&_getpagesoffset=1',
  );
});

it('returns an empty page when a search matches nothing and the bundle has no entry', async () => {
  const bundle = { resourceType: 'Bundle', type: 'searchset', total: 0 } as fhir.Bundle;
  const fetcher = vi.fn().mockResolvedValue({ data: bundle });
  const { result } = renderHook(() =>
    useFhirPagination('https://frontend.example/openmrs/ws/fhir2/R4/Organization?name=none', 10, { fetcher }),
  );

  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.data).toEqual([]);
  expect(result.current.currentPageSize).toBe(0);
  expect(result.current.totalCount).toBe(0);
});

it('has no data or page size before the response arrives', () => {
  const handlers = getFhirServerPaginationHandlers();
  expect(handlers.getData(undefined)).toBeUndefined();
  expect(handlers.getCurrentPageSize(undefined)).toBeNaN();
});
