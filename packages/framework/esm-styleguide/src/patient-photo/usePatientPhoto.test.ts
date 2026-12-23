import { renderHook } from '@testing-library/react';
import useSWR from 'swr';
import { describe, expect, it, vi } from 'vitest';
import { useConfig } from '@openmrs/esm-react-utils';
import { usePatientPhoto } from './usePatientPhoto';

vi.mock('swr', () => ({ default: vi.fn() }));

const valuePath = '/openmrs/ws/rest/v1/obs/1c5e4b1e-2b0e-4f4e-9d1a-3f6a7b8c9d0e/value';

function renderWithLink(uri: string) {
  vi.mocked(useConfig).mockReturnValue({ patientPhotoConceptUuid: 'photo-concept' });
  vi.mocked(useSWR).mockReturnValue({
    data: { data: { results: [{ obsDatetime: '2024-01-01', value: { links: { uri } } }] } },
    error: undefined,
    isLoading: false,
  } as ReturnType<typeof useSWR>);
  return renderHook(() => usePatientPhoto('patient-uuid')).result.current;
}

describe('usePatientPhoto', () => {
  it('returns a photo link on this server', () => {
    expect(renderWithLink(valuePath).data?.imageSrc).toBe(`${window.location.origin}${valuePath}`);
  });

  it('returns no photo for a link to another site', () => {
    expect(renderWithLink(`//evil.example${valuePath}`).data).toBeNull();
  });
});
