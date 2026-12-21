/* eslint-disable */
import React, { useReducer } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import userEvent from '@testing-library/user-event';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { registerFeatureFlag, setFeatureFlag } from '@openmrs/esm-feature-flags';
import {
  attach,
  detach,
  getExtensionRenderingsStore,
  getExtensionNameFromId,
  registerExtension,
  updateInternalExtensionStore,
} from '@openmrs/esm-extensions';
import { defineConfigSchema, defineExtensionConfigSchema, provide, Type } from '@openmrs/esm-config';
import {
  getSyncLifecycle,
  Extension,
  ExtensionSlot,
  openmrsComponentDecorator,
  useConfig,
  useExtensionSlotMeta,
  useRenderableExtensions,
} from '.';

describe('ExtensionSlot, Extension, and useExtensionSlotMeta', () => {
  beforeEach(() => {
    updateInternalExtensionStore(() => ({ slots: {}, extensions: {} }));
  });

  it('Extension receives state changes passed through (not using <Extension>)', async () => {
    const user = userEvent.setup();

    function EnglishExtension({ suffix }) {
      return <div>English{suffix}</div>;
    }

    registerSimpleExtension('English', 'esm-languages-app', EnglishExtension);
    attach('Box', 'English');

    const App = openmrsComponentDecorator({
      moduleName: 'esm-languages-app',
      featureName: 'Languages',
      disableTranslations: true,
    })(() => {
      const [suffix, toggleSuffix] = useReducer((suffix) => (suffix == '!' ? '?' : '!'), '!');
      return (
        <div>
          <ExtensionSlot name="Box" state={{ suffix }} />
          <button onClick={toggleSuffix}>Toggle suffix</button>
        </div>
      );
    });

    render(<App />);

    expect(await screen.findByText(/English/)).toBeInTheDocument();
    expect(screen.getByText(/English/)).toHaveTextContent('English!');
    await user.click(screen.getByText('Toggle suffix'));
    expect(screen.getByText(/English/)).toHaveTextContent('English?');
  });

  it('Extension reports a failed update instead of rejecting silently', async () => {
    const user = userEvent.setup();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const delivered: Array<number> = [];
    let failNextUpdate = true;

    registerExtension({
      name: 'Flaky',
      moduleName: 'esm-flaky-app',
      meta: {},
      load: async () => ({
        bootstrap: async () => {},
        mount: async (props: any) => {
          props.domElement.textContent = 'flaky extension';
        },
        unmount: async (props: any) => {
          props.domElement.textContent = '';
        },
        update: async (props: any) => {
          if (failNextUpdate) {
            failNextUpdate = false;
            throw new Error('update blew up');
          }

          delivered.push(props.value);
        },
      }),
    });
    attach('FlakyBox', 'Flaky');

    const App = openmrsComponentDecorator({
      moduleName: 'esm-flaky-app',
      featureName: 'Flaky',
      disableTranslations: true,
    })(() => {
      const [value, next] = useReducer((value: number) => value + 1, 1);

      return (
        <div>
          <ExtensionSlot name="FlakyBox" state={{ value }} />
          <button onClick={next}>Next</button>
        </div>
      );
    });

    render(<App />);
    expect(await screen.findByText('flaky extension')).toBeInTheDocument();

    // The first of these fails, which makes single-spa hard-fail the parcel, so no later update
    // reaches the extension. What must not happen is the failure going unreported and the promise
    // chain being left rejected, which used to produce an unhandled rejection per later change.
    await user.click(screen.getByText('Next'));
    await user.click(screen.getByText('Next'));
    await user.click(screen.getByText('Next'));

    await waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith("The extension 'Flaky' failed to update", expect.any(Error)),
    );
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(delivered).toEqual([]);
    consoleError.mockRestore();
  });

  it('Extension receives state changes (using <Extension>)', async () => {
    const user = userEvent.setup();

    function HaitianCreoleExtension({ suffix }) {
      return <div>Haitian Creole{suffix}</div>;
    }

    registerSimpleExtension('Haitian', 'esm-languages-app', HaitianCreoleExtension);
    attach('Box', 'Haitian');

    const App = openmrsComponentDecorator({
      moduleName: 'esm-languages-app',
      featureName: 'Languages',
      disableTranslations: true,
    })(() => {
      const [suffix, toggleSuffix] = useReducer((suffix) => (suffix == '!' ? '?' : '!'), '!');

      return (
        <div>
          <ExtensionSlot name="Box">
            {suffix}
            <Extension state={{ suffix }} />
          </ExtensionSlot>
          <button onClick={toggleSuffix}>Toggle suffix</button>
        </div>
      );
    });

    render(<App />);

    expect(await screen.findByText(/Haitian/)).toBeInTheDocument();
    expect(screen.getByText(/Haitian/)).toHaveTextContent('Haitian Creole!');
    await user.click(screen.getByText('Toggle suffix'));
    expect(screen.getByText(/Haitian/)).toHaveTextContent('Haitian Creole?');
  });

  it.skip('ExtensionSlot throws error if both state and children provided', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const App = () => (
      <ExtensionSlot name="Box" state={{ color: 'red' }}>
        <Extension />
      </ExtensionSlot>
    );

    expect(() => render(<App />)).toThrow();
    expect(consoleError).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        message: expect.stringMatching(
          /Both children and state have been provided. If children are provided, the state must be passed as a prop to the `Extension` component/i,
        ),
      }),
    );
    consoleError.mockRestore();
  });

  it('Extension Slot receives meta', async () => {
    registerSimpleExtension('Spanish', 'esm-languages-app', undefined, {
      code: 'es',
    });
    attach('Box', 'Spanish');

    const App = openmrsComponentDecorator({
      moduleName: 'esm-languages-app',
      featureName: 'Languages',
      disableTranslations: true,
    })(() => {
      const metas = useExtensionSlotMeta('Box');
      return (
        <div>
          <ExtensionSlot name="Box">
            {(extension) => (
              <div>
                <h1>{metas[getExtensionNameFromId(extension?.id ?? '')].code}</h1>
                <Extension />
              </div>
            )}
          </ExtensionSlot>
        </div>
      );
    });

    render(<App />);

    expect(await screen.findByRole('heading')).toBeInTheDocument();
    expect(screen.getByRole('heading')).toHaveTextContent('es');
  });

  it('Both meta and state can be used at the same time', async () => {
    const user = userEvent.setup();
    function SwahiliExtension({ suffix }) {
      return <div>Swahili{suffix}</div>;
    }

    registerSimpleExtension('Swahili', 'esm-languages-app', SwahiliExtension, {
      code: 'sw',
    });

    attach('Box', 'Swahili');

    const App = openmrsComponentDecorator({
      moduleName: 'esm-languages-app',
      featureName: 'Languages',
      disableTranslations: true,
    })(() => {
      const [suffix, toggleSuffix] = useReducer((suffix) => (suffix == '!' ? '?' : '!'), '!');
      const metas = useExtensionSlotMeta('Box');
      return (
        <div>
          <ExtensionSlot name="Box">
            {(extension) => (
              <div>
                <h1>{metas[getExtensionNameFromId(extension?.id ?? '')].code}</h1>
                <Extension state={{ suffix }} />
              </div>
            )}
          </ExtensionSlot>
          <button onClick={toggleSuffix}>Toggle suffix</button>
        </div>
      );
    });

    render(<App />);

    expect(await screen.findByRole('heading')).toBeInTheDocument();
    expect(screen.getByRole('heading')).toHaveTextContent('sw');
    await waitFor(() => expect(screen.getByText(/Swahili/)).toHaveTextContent('Swahili!'));
    await user.click(screen.getByText('Toggle suffix'));
    await waitFor(() => expect(screen.getByText(/Swahili/)).toHaveTextContent('Swahili?'));
  });

  it('Extension Slot renders function children', async () => {
    registerSimpleExtension('Urdu', 'esm-languages-app', undefined, {
      code: 'urd',
    });
    registerSimpleExtension('Hindi', 'esm-languages-app', undefined, {
      code: 'hi',
    });

    attach('Box', 'Urdu');
    attach('Box', 'Hindi');

    const App = openmrsComponentDecorator({
      moduleName: 'esm-languages-app',
      featureName: 'Languages',
      disableTranslations: true,
    })(() => {
      return (
        <div>
          <ExtensionSlot name="Box">
            {(extension) => (
              <div data-testid={extension.name}>
                <h2>{extension.meta.code}</h2>
                <Extension />
              </div>
            )}
          </ExtensionSlot>
        </div>
      );
    });

    render(<App />);

    expect(await screen.findByTestId('Urdu')).toBeInTheDocument();
    expect(within(screen.getByTestId('Urdu')).getByRole('heading')).toHaveTextContent('urd');
    expect(within(screen.getByTestId('Hindi')).getByRole('heading')).toHaveTextContent('hi');
  });

  describe('fallback when the attached extensions render nothing', () => {
    const FallbackApp = openmrsComponentDecorator({
      moduleName: 'esm-languages-app',
      featureName: 'Languages',
      disableTranslations: true,
    })(() => <ExtensionSlot name="Box" fallback={<div>Nothing here</div>} />);

    it('renders the fallback when every attached extension renders null', async () => {
      registerSimpleExtension('Empty1', 'esm-languages-app', () => null);
      registerSimpleExtension('Empty2', 'esm-languages-app', () => null);
      attach('Box', 'Empty1');
      attach('Box', 'Empty2');

      render(<FallbackApp />);

      expect(await screen.findByText('Nothing here')).toBeInTheDocument();
    });

    it('does not render the fallback when at least one extension renders something', async () => {
      registerSimpleExtension('Empty', 'esm-languages-app', () => null);
      registerSimpleExtension('Full', 'esm-languages-app');
      attach('Box', 'Empty');
      attach('Box', 'Full');

      render(<FallbackApp />);

      expect(await screen.findByText('Full')).toBeInTheDocument();
      // let any late report land before asserting the absence
      await act(async () => {});
      expect(screen.queryByText('Nothing here')).not.toBeInTheDocument();
    });

    it('does not render the fallback while an extension is still loading', async () => {
      let finishLoading!: () => void;
      const loading = new Promise<void>((resolve) => (finishLoading = resolve));
      const Slow = () => <div>Slow</div>;
      registerExtension({
        name: 'Slow',
        moduleName: 'esm-languages-app',
        meta: {},
        load: () =>
          loading.then(() =>
            getSyncLifecycle(Slow, {
              moduleName: 'esm-languages-app',
              featureName: 'Languages',
              disableTranslations: true,
            })().then((lifecycle) => lifecycle),
          ),
      });
      registerSimpleExtension('Empty', 'esm-languages-app', () => null);
      attach('Box', 'Slow');
      attach('Box', 'Empty');

      render(<FallbackApp />);

      // the empty extension has answered, but the slow one has not
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      expect(screen.queryByText('Nothing here')).not.toBeInTheDocument();

      await act(async () => finishLoading());
      expect(await screen.findByText('Slow')).toBeInTheDocument();
      expect(screen.queryByText('Nothing here')).not.toBeInTheDocument();
    });

    it('renders the fallback when an extension fails to load', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      registerExtension({
        name: 'Broken',
        moduleName: 'esm-languages-app',
        meta: {},
        load: () => Promise.reject(new Error('could not load')),
      });
      attach('Box', 'Broken');

      render(<FallbackApp />);

      expect(await screen.findByText('Nothing here')).toBeInTheDocument();
      consoleError.mockRestore();
    });

    it('ignores a load that fails after its extension was removed and restored', async () => {
      const user = userEvent.setup();
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      let loads = 0;
      registerExtension({
        name: 'Flaky',
        moduleName: 'esm-languages-app',
        meta: {},
        load: () => {
          // The first load fails after the extension has been removed and restored. The second,
          // for the instance that replaced it, outlasts that failure and then succeeds.
          const attempt = ++loads;
          return new Promise((resolve, reject) =>
            setTimeout(
              () =>
                attempt === 1
                  ? reject(new Error('could not load'))
                  : getSyncLifecycle(() => <div>Flaky content</div>, {
                      moduleName: 'esm-languages-app',
                      featureName: 'Languages',
                      disableTranslations: true,
                    })().then(resolve),
              attempt === 1 ? 100 : 400,
            ),
          );
        },
      });
      attach('Box', 'Flaky');

      const hideAll = () => [];
      const App = openmrsComponentDecorator({
        moduleName: 'esm-languages-app',
        featureName: 'Languages',
        disableTranslations: true,
      })(() => {
        const [hidden, setHidden] = React.useState(false);
        const select = React.useCallback((extensions) => (hidden ? hideAll() : extensions), [hidden]);
        return (
          <>
            <button onClick={() => setHidden((h) => !h)}>Toggle</button>
            <ExtensionSlot name="Box" select={select} fallback={<div>Nothing here</div>} />
          </>
        );
      });

      render(<App />);
      await waitFor(() => expect(loads).toBe(1));
      await user.click(screen.getByText('Toggle')); // remove it while its first load is pending
      await user.click(screen.getByText('Toggle')); // restore it, which starts a second load
      await waitFor(() => expect(loads).toBe(2));

      // the first load fails now, while the second is still pending
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
      });
      expect(screen.queryByText('Nothing here')).not.toBeInTheDocument();

      expect(await screen.findByText('Flaky content')).toBeInTheDocument();
      expect(screen.queryByText('Nothing here')).not.toBeInTheDocument();
      consoleError.mockRestore();
    });

    it('follows an extension as it starts and stops rendering', async () => {
      let setShown!: (shown: boolean) => void;
      const Toggling = () => {
        const [shown, set] = React.useState(false);
        setShown = set;
        return shown ? <div>Now showing</div> : null;
      };
      registerSimpleExtension('Toggling', 'esm-languages-app', Toggling);
      attach('Box', 'Toggling');

      render(<FallbackApp />);
      expect(await screen.findByText('Nothing here')).toBeInTheDocument();

      act(() => setShown(true));
      await waitFor(() => expect(screen.getByText('Now showing')).toBeInTheDocument());
      await waitFor(() => expect(screen.queryByText('Nothing here')).not.toBeInTheDocument());

      act(() => setShown(false));
      expect(await screen.findByText('Nothing here')).toBeInTheDocument();
    });
  });

  it('Extension Slot renders the fallback only when it has no extensions', async () => {
    registerSimpleExtension('Urdu', 'esm-languages-app');

    const App = openmrsComponentDecorator({
      moduleName: 'esm-languages-app',
      featureName: 'Languages',
      disableTranslations: true,
    })(() => <ExtensionSlot name="Box" fallback={<div>Nothing here</div>} />);

    render(<App />);
    expect(await screen.findByText('Nothing here')).toBeInTheDocument();

    act(() => attach('Box', 'Urdu'));
    await waitFor(() => expect(screen.getByText('Urdu')).toBeInTheDocument());
    expect(screen.queryByText('Nothing here')).not.toBeInTheDocument();
  });

  it('Extensions behind feature flags only render when their feature flag is enabled', async () => {
    registerSimpleExtension('Arabic', 'esm-languages-app');
    registerSimpleExtension('Turkish', 'esm-languages-app', undefined, undefined, 'turkic');
    registerSimpleExtension('Turkmeni', 'esm-languages-app', undefined, undefined, 'turkic');
    registerSimpleExtension('Kurmanji', 'esm-languages-app', undefined, undefined, 'kurdish');

    attach('Box', 'Arabic');
    attach('Box', 'Turkish');
    attach('Box', 'Turkmeni');
    attach('Box', 'Kurmanji');

    registerFeatureFlag('turkic', '', '');
    registerFeatureFlag('kurdish', '', '');
    setFeatureFlag('turkic', true);

    const App = openmrsComponentDecorator({
      moduleName: 'esm-languages-app',
      featureName: 'Languages',
      disableTranslations: true,
    })(() => <ExtensionSlot name="Box" />);

    render(<App />);

    await waitFor(() => expect(screen.getByText(/Turkmeni/)).toBeInTheDocument());
    expect(screen.getByText('Arabic')).toBeInTheDocument();
    expect(screen.getByText('Turkish')).toBeInTheDocument();
    expect(screen.queryByText('Kurmanji')).not.toBeInTheDocument();
    act(() => setFeatureFlag('kurdish', true));
    await waitFor(() => expect(screen.getByText('Kurmanji')).toBeInTheDocument());
  });

  it('useRenderableExtensions returns registered extensions', async () => {
    function SpanishExtension({ suffix }) {
      return <div>Spanish{suffix}</div>;
    }

    registerSimpleExtension('Spanish', 'esm-languages-app', SpanishExtension, {
      code: 'es',
    });
    attach('Box', 'Spanish');
    const App = openmrsComponentDecorator({
      moduleName: 'esm-languages-app',
      featureName: 'Languages',
      disableTranslations: true,
    })(() => {
      const utils = useRenderableExtensions('Box');
      const Ext = utils[0];
      return <Ext state={{ suffix: ' hola' }} />;
    });
    render(<App />);

    expect(await screen.findByText('Spanish hola')).toBeInTheDocument();
  });

  it('useRenderableExtensions updates the mounted extension instead of remounting it on re-render', async () => {
    const user = userEvent.setup();
    const onMount = vi.fn();

    function FrenchExtension({ suffix }) {
      React.useEffect(() => onMount(), []);
      return <div>French{suffix}</div>;
    }

    registerSimpleExtension('French', 'esm-languages-app', FrenchExtension);
    attach('Box', 'French');

    const App = openmrsComponentDecorator({
      moduleName: 'esm-languages-app',
      featureName: 'Languages',
      disableTranslations: true,
    })(() => {
      const [suffix, toggleSuffix] = useReducer((suffix) => (suffix == '!' ? '?' : '!'), '!');
      const [Ext] = useRenderableExtensions('Box');
      return (
        <div>
          {Ext && <Ext state={{ suffix }} />}
          <button onClick={toggleSuffix}>Toggle suffix</button>
        </div>
      );
    });

    render(<App />);

    expect(await screen.findByText('French!')).toBeInTheDocument();
    const mountsBeforeUpdate = onMount.mock.calls.length;
    await user.click(screen.getByText('Toggle suffix'));
    expect(await screen.findByText('French?')).toBeInTheDocument();
    expect(onMount).toHaveBeenCalledTimes(mountsBeforeUpdate);
  });

  it('useRenderableExtensions keeps an extension component when other extensions are added or removed', async () => {
    registerSimpleExtension('Dutch', 'esm-languages-app');
    registerSimpleExtension('Polish', 'esm-languages-app');
    attach('Box', 'Dutch');

    const renders: Array<Array<React.FC>> = [];
    const App = openmrsComponentDecorator({
      moduleName: 'esm-languages-app',
      featureName: 'Languages',
      disableTranslations: true,
    })(() => {
      const extensions = useRenderableExtensions('Box');
      renders.push(extensions);
      return (
        <div>
          {extensions.map((Ext, index) => (
            <Ext key={index} />
          ))}
        </div>
      );
    });

    render(<App />);

    expect(await screen.findByText('Dutch')).toBeInTheDocument();
    const [dutch] = renders.at(-1);

    act(() => attach('Box', 'Polish'));
    expect(await screen.findByText('Polish')).toBeInTheDocument();
    expect(renders.at(-1)).toHaveLength(2);
    expect(renders.at(-1)[0]).toBe(dutch);

    act(() => detach('Box', 'Polish'));
    await waitFor(() => expect(screen.queryByText('Polish')).not.toBeInTheDocument());
    expect(renders.at(-1)).toEqual([dutch]);
  });

  it('useRenderableExtensions renders the same extension separately for each consumer', async () => {
    function ItalianExtension({ suffix }) {
      return <div>Italian{suffix}</div>;
    }

    registerSimpleExtension('Italian', 'esm-languages-app', ItalianExtension);
    attach('Box', 'Italian');

    function Consumer({ suffix }: { suffix: string }) {
      const [Ext] = useRenderableExtensions('Box');
      return Ext ? <Ext state={{ suffix }} /> : null;
    }

    const App = openmrsComponentDecorator({
      moduleName: 'esm-languages-app',
      featureName: 'Languages',
      disableTranslations: true,
    })(() => (
      <div>
        <Consumer suffix="!" />
        <Consumer suffix="?" />
      </div>
    ));

    render(<App />);

    expect(await screen.findByText('Italian!')).toBeInTheDocument();
    expect(await screen.findByText('Italian?')).toBeInTheDocument();
  });
});

describe('Extension teardown', () => {
  beforeEach(() => {
    updateInternalExtensionStore(() => ({ slots: {}, extensions: {} }));
    getExtensionRenderingsStore().setState({ renderings: new Map() });
  });

  it('releases the rendering when the slot unmounts while the bundle is still loading', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let releaseLoad = () => {};
    const loadGate = new Promise<void>((resolve) => (releaseLoad = resolve));
    const lifecycle = getSyncLifecycle(() => <div>Fred</div>, {
      moduleName: 'esm-flintstone',
      featureName: 'Flintstone',
      disableTranslations: true,
    });

    registerExtension({
      name: 'Fred',
      moduleName: 'esm-flintstone',
      load: async () => {
        await loadGate;
        return lifecycle();
      },
      meta: {},
    });
    attach('Box', 'Fred');

    const App = openmrsComponentDecorator({
      moduleName: 'esm-flintstone',
      featureName: 'Flintstone',
      disableTranslations: true,
    })(() => <ExtensionSlot name="Box" />);

    const { unmount } = render(<App />);
    await act(async () => {});
    expect(getExtensionRenderingsStore().getState().renderings.size).toBe(1);

    unmount();
    releaseLoad();

    await waitFor(() => expect(getExtensionRenderingsStore().getState().renderings.size).toBe(0));
    // React detaches the ref by calling it with `null`; taking that for a render request starts a
    // second render that resolves to null and clears the parcel still coming up.
    expect(consoleWarn).not.toHaveBeenCalledWith(expect.stringContaining('no DOM element was available'));
    consoleWarn.mockRestore();
  });
});

describe('a slot opened by an extension from another module', () => {
  beforeEach(() => {
    updateInternalExtensionStore(() => ({ slots: {}, extensions: {} }));
    getExtensionRenderingsStore().setState({ renderings: new Map() });
  });

  it('configures the extensions in that slot from whichever module configures the slot', async () => {
    defineConfigSchema('esm-chart-app', {});
    defineConfigSchema('esm-nav-app', {});
    defineExtensionConfigSchema('group', { slotName: { _type: Type.String, _default: '' } });
    defineExtensionConfigSchema('link', { path: { _type: Type.String, _default: '' } });

    function Group() {
      const { slotName } = useConfig<{ slotName: string }>();
      return <ExtensionSlot name={slotName} />;
    }

    function Link() {
      const { path } = useConfig<{ path: string }>();
      return <div>path is {path || 'unset'}</div>;
    }

    registerSimpleExtension('group', 'esm-nav-app', Group);
    registerSimpleExtension('link', 'esm-nav-app', Link);

    provide(
      {
        'esm-chart-app': {
          extensionSlots: {
            'chart-slot': {
              add: ['group#clinical'],
              configure: { 'group#clinical': { slotName: 'clinical-group-slot' } },
            },
            'clinical-group-slot': {
              add: ['link#ckd'],
              configure: { 'link#ckd': { path: 'ckd-specific' } },
            },
          },
        },
      },
      'test',
    );

    const App = openmrsComponentDecorator({
      moduleName: 'esm-chart-app',
      featureName: 'Chart',
      disableTranslations: true,
    })(() => <ExtensionSlot name="chart-slot" />);

    render(<App />);

    expect(await screen.findByText(/path is/)).toHaveTextContent('path is ckd-specific');
  });
});

function registerSimpleExtension(
  name: string,
  moduleName: string,
  Component?: React.ComponentType<any>,
  meta: object = {},
  featureFlag?: string,
) {
  const SimpleComponent = () => <div>{name}</div>;
  registerExtension({
    name,
    moduleName,
    load: getSyncLifecycle(Component ?? SimpleComponent, {
      moduleName,
      featureName: moduleName,
      disableTranslations: true,
    }),
    meta,
    featureFlag,
  });
}
