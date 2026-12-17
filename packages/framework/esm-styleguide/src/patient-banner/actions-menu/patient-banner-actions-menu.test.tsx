import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { PatientBannerActionsMenu } from './patient-banner-actions-menu.component';

// Mock the dependencies using Vitest's vi.mock
vi.mock('@openmrs/esm-react-utils', () => ({
  ExtensionSlot: () => null,
  useExtensionSlot: vi.fn(() => ({ extensions: [{ id: 'test-action' }] })),
  useLayoutType: vi.fn(() => 'desktop'),
  useOnClickOutside: vi.fn(() => ({ current: null })),
}));

vi.mock('@openmrs/esm-translations', () => ({
  getCoreTranslation: vi.fn((key, fallback) => fallback),
}));

describe('PatientBannerActionsMenu', () => {
  it('renders the actions button with proper ARIA label for accessibility', () => {
    const mockPatient = { id: 'test-patient-uuid' } as any;

    render(
      <PatientBannerActionsMenu patient={mockPatient} patientUuid="test-uuid" actionsSlotName="patient-actions-slot" />,
    );

    // The button should have the aria-label we added
    const actionsButton = screen.getByRole('button', { name: /patient actions/i });

    // Use standard Vitest matchers (no jest-dom required)
    expect(actionsButton).toBeInTheDocument();
    expect(actionsButton).toHaveAttribute('aria-haspopup', 'true');
    expect(actionsButton).toHaveAttribute('aria-expanded', 'false');
    expect(actionsButton).toHaveAttribute('aria-label', 'Patient actions');
  });
});
