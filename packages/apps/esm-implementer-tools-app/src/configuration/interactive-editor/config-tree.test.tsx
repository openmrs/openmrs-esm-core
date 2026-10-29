import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Type } from '@openmrs/esm-framework/src/internal';
import { implementerToolsStore } from '../../store';
import { ConfigTree } from './config-tree.component';

vi.mock('@openmrs/esm-framework/src/internal', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useCandidateExtensions: () => [],
}));

const config = {
  '@openmrs/esm-patient-banner-app': {
    showTags: { _type: Type.Boolean, _default: true, _value: true, _source: 'default' },
    extensionSlots: {
      'patient-banner-tags-slot': {},
    },
  },
  'deceased-tag': {
    color: { _type: Type.String, _default: 'red', _value: 'red', _source: 'default' },
  },
};

const instancePath = [
  '@openmrs/esm-patient-banner-app',
  'extensionSlots',
  'patient-banner-tags-slot',
  'configure',
  'deceased-tag',
];

/* eslint-disable testing-library/no-node-access */
// jsdom has no layout. These stand in for the browser, where a collapsed module's rows have no height
// and can't be scrolled to.
function isInCollapsedModule(element: Element) {
  const panel = element.closest('.cds--accordion__wrapper');
  const toggle = panel?.parentElement?.querySelector('.cds--accordion__heading');
  return toggle?.getAttribute('aria-expanded') === 'false';
}

/** Reports a module's panel as resized whenever the module opens or closes. */
class ModuleResizeObserver {
  private readonly mutations: MutationObserver;

  constructor(private readonly callback: ResizeObserverCallback) {
    this.mutations = new MutationObserver(() => this.callback([], this));
  }

  observe(panel: Element) {
    this.mutations.observe(panel.closest('.cds--accordion__item')!, {
      attributes: true,
      attributeFilter: ['aria-expanded'],
      subtree: true,
    });
    queueMicrotask(() => this.callback([], this));
  }

  unobserve() {}

  disconnect() {
    this.mutations.disconnect();
  }
}
/* eslint-enable testing-library/no-node-access */

describe('ConfigTree', () => {
  let scrolled: Array<string>;

  beforeEach(() => {
    scrolled = [];
    implementerToolsStore.setState({ uiSelectedPath: null, configPathBeingEdited: null, activeItemDescription: null });
    vi.stubGlobal('ResizeObserver', ModuleResizeObserver);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return DOMRect.fromRect({ height: isInCollapsedModule(this) ? 0 : 100 });
    });
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      if (!isInCollapsedModule(this)) {
        scrolled.push(this.textContent ?? '');
      }
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  it("opens the slot module and scrolls to the slot's configure row for an extension instance path", async () => {
    render(<ConfigTree config={config} />);

    act(() => implementerToolsStore.setState({ uiSelectedPath: instancePath }));

    expect(screen.getByRole('button', { name: '@openmrs/esm-patient-banner-app' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await waitFor(() => expect(scrolled).toEqual(['configure']));
  });

  it('scrolls to the slot row for a slot path', async () => {
    render(<ConfigTree config={config} />);

    act(() => implementerToolsStore.setState({ uiSelectedPath: instancePath.slice(0, 3) }));

    await waitFor(() => expect(scrolled).toEqual(['patient-banner-tags-slot']));
  });

  it("opens and scrolls to an extension's own schema for an extension path", () => {
    render(<ConfigTree config={config} />);

    act(() => implementerToolsStore.setState({ uiSelectedPath: ['deceased-tag'] }));

    expect(screen.getByRole('button', { name: 'deceased-tag' })).toHaveAttribute('aria-expanded', 'true');
    expect(scrolled).toEqual(['deceased-tag']);
  });

  it('reopens a module the user collapsed when the UI editor points into it again', async () => {
    const user = userEvent.setup();
    render(<ConfigTree config={config} />);
    const moduleHeading = screen.getByRole('button', { name: '@openmrs/esm-patient-banner-app' });

    act(() => implementerToolsStore.setState({ uiSelectedPath: instancePath }));
    expect(moduleHeading).toHaveAttribute('aria-expanded', 'true');

    await user.click(moduleHeading);
    expect(moduleHeading).toHaveAttribute('aria-expanded', 'false');

    act(() => implementerToolsStore.setState({ uiSelectedPath: instancePath.slice(0, 3) }));

    expect(moduleHeading).toHaveAttribute('aria-expanded', 'true');
  });

  it('leaves other modules as the user set them', async () => {
    const user = userEvent.setup();
    render(<ConfigTree config={config} />);
    const otherHeading = screen.getByRole('button', { name: 'deceased-tag' });

    await user.click(otherHeading);
    act(() => implementerToolsStore.setState({ uiSelectedPath: instancePath }));

    expect(otherHeading).toHaveAttribute('aria-expanded', 'true');
  });
});
