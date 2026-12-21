/** @module @category Extension */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { updateInternalExtensionStore, type AssignedExtension } from '@openmrs/esm-extensions';
import { ComponentContext } from './ComponentContext';
import { Extension } from './Extension';
import { ExtensionSlotContext } from './ExtensionSlotContext';
import { useExtensionSlot } from './useExtensionSlot';

export interface ExtensionSlotBaseProps {
  /** The name of the extension slot */
  name: string;
  /**
   * The name of the extension slot
   * @deprecated Use `name`
   */
  extensionSlotName?: string;
  /**
   * An optional function for filtering or otherwise modifying
   *   the list of extensions that will be rendered.
   */
  select?: (extensions: Array<AssignedExtension>) => Array<AssignedExtension>;
  /**
   *Only works if no children are provided*. Passes data
   *   through as props to the extensions that are mounted here. If `ExtensionSlot`
   *   has children, you must pass the state through the `state` param of the
   *   `Extension` component.
   */
  state?: Record<string | symbol | number, unknown>;
  /**
   * Content to render when there is nothing to show in this slot: either no extensions are
   *   attached to it (after `select` has been applied), or every attached extension has loaded
   *   and rendered nothing. Nothing is shown until every extension has loaded, so the fallback
   *   does not flash while the slot is still filling in.
   *
   *   An extension that is still fetching data should render a loading indicator rather than
   *   `null`, since `null` is taken to mean it has nothing to show. Extensions that are placed
   *   by custom `children` that do not render an `<Extension />` are never counted, so the
   *   fallback is not shown for them.
   */
  fallback?: React.ReactNode;
}

export interface ExtensionSlotProps
  extends ExtensionSlotBaseProps, Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> {
  children?: React.ReactNode | ((extension: AssignedExtension, state?: Record<string, unknown>) => React.ReactNode);
}

function defaultSelect(extensions: Array<AssignedExtension>) {
  return extensions;
}

/**
 * An [extension slot](https://o3-docs.openmrs.org/en-US/docs/extension-system).
 * A place with a name. Extensions that get connected to that name
 * will be rendered into this.
 *
 * @example
 * Passing a react node as children
 *
 * ```tsx
 * <ExtensionSlot name="Foo">
 *   <div style={{ width: 10rem }}>
 *     <Extension />
 *   </div>
 * </ExtensionSlot>
 * ```
 *
 * @example
 * Rendering a fallback when no extensions are connected
 *
 * ```tsx
 * <ExtensionSlot name="Foo" fallback={<DefaultFoo />} />
 * ```
 *
 * @example
 * Passing a function as children
 *
 * ```tsx
 * <ExtensionSlot name="Bar">
 *   {(extension) => (
 *     <h1>{extension.name}</h1>
 *     <div style={{ color: extension.meta.color }}>
 *       <Extension />
 *     </div>
 *   )}
 * </ExtensionSlot>
 * ```
 *
 */
export function ExtensionSlot({
  name: extensionSlotName,
  extensionSlotName: legacyExtensionSlotName,
  select = defaultSelect,
  children,
  state,
  fallback,
  style,
  ...divProps
}: ExtensionSlotProps) {
  if (children && state) {
    throw new Error(
      'Both children and state have been provided. If children are provided, the state must be passed as a prop to the `Extension` component.',
    );
  }

  const name = (extensionSlotName ?? legacyExtensionSlotName) as string;
  const slotRef = useRef(null);
  const { extensions, extensionSlotModuleName } = useExtensionSlot(name, state);

  const extensionsToRender = useMemo(() => select(extensions), [select, extensions]);

  // Whether each extension has rendered anything, keyed by extension id. An id is absent until the
  // extension has loaded and mounted.
  const [hasContentById, setHasContentById] = useState<Record<string, boolean>>({});
  const slotContext = useMemo(
    () => ({
      reportHasContent: (extensionId: string, hasContent: boolean | undefined) =>
        setHasContentById((previous) => {
          if (previous[extensionId] === hasContent) {
            return previous;
          }

          const { [extensionId]: _, ...rest } = previous;
          return hasContent === undefined ? rest : { ...rest, [extensionId]: hasContent };
        }),
    }),
    [],
  );

  const showFallback =
    !extensionsToRender?.length ||
    (extensionsToRender.every((extension) => hasContentById[extension.id] !== undefined) &&
      !extensionsToRender.some((extension) => hasContentById[extension.id]));

  const extensionsFromChildrenFunction = useMemo(() => {
    if (typeof children == 'function' && !React.isValidElement(children)) {
      return extensionsToRender.map((extension) => children(extension, state));
    }
  }, [children, extensionsToRender]);

  return (
    <div
      ref={slotRef}
      data-extension-slot-name={name}
      data-extension-slot-module-name={extensionSlotModuleName}
      style={{ ...style, position: 'relative' }}
      {...divProps}
    >
      <ExtensionSlotContext.Provider value={slotContext}>
        {name && showFallback && fallback}
        {name &&
          extensionsToRender?.map((extension, i) => (
            <ComponentContext.Provider
              key={extension.id}
              value={{
                moduleName: extensionSlotModuleName, // moduleName is not used by the receiving Extension
                featureName: '', // featureName is not used by the receiving Extension
                extension: {
                  extensionId: extension.id,
                  extensionSlotName: name,
                  extensionSlotModuleName,
                  extensionMeta: extension.meta,
                },
              }}
            >
              {extensionsFromChildrenFunction?.[i] ?? (typeof children !== 'function' ? children : null) ?? (
                <Extension state={state} />
              )}
            </ComponentContext.Provider>
          ))}
      </ExtensionSlotContext.Provider>
    </div>
  );
}
