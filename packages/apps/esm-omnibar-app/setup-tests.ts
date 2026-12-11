import '@testing-library/jest-dom/vitest';
// The app shell loads this polyfill before any app runs; the framework's age() needs it. It only
// installs itself where Intl.DurationFormat is missing.
import '@formatjs/intl-durationformat/lib/polyfill';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// Globals the app shell defines, read by interpolateUrl and navigate.
window.openmrsBase = '/openmrs';
window.spaBase = '/spa';
window.getOpenmrsSpaBase = () => '/openmrs/spa/';

afterEach(cleanup);
