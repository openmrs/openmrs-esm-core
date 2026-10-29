import React, { useEffect, useRef } from 'react';
import EditableValue from './editable-value.component';
import isEqual from 'lodash-es/isEqual';
import type { ExtensionSlotConfigureValueObject } from '@openmrs/esm-framework';
import { useCandidateExtensions } from '@openmrs/esm-framework/src/internal';
import { ExtensionConfigureTree } from './extension-configure-tree';
import { Subtree } from './layout/subtree.component';
import { implementerToolsStore } from '../../store';
import { useStore } from 'zustand';

interface ExtensionSlotsConfigTreeProps {
  extensionsConfig: { [key: string]: any };
  moduleName: string;
}

interface ExtensionSlotImplementerToolsConfig {
  add?: ExtensionSlotConfigValueDescriptor;
  remove?: ExtensionSlotConfigValueDescriptor;
  order?: ExtensionSlotConfigValueDescriptor;
  configure?: ExtensionConfigureDescriptor;
}

interface ExtensionSlotConfigValueDescriptor {
  _value: Array<string>;
  _source: string;
}

interface ExtensionConfigureDescriptor {
  _value: ExtensionSlotConfigureValueObject;
  _source: string;
}

export function ExtensionSlotsConfigTree({ extensionsConfig, moduleName }: ExtensionSlotsConfigTreeProps) {
  return extensionsConfig && Object.keys(extensionsConfig).length ? (
    <Subtree label="extension slots" leaf={false}>
      {Object.keys(extensionsConfig).map((slotName) => (
        <ExtensionSlotConfigTree
          key={slotName}
          config={extensionsConfig?.[slotName]}
          path={[moduleName, 'extensionSlots', slotName]}
        />
      ))}
    </Subtree>
  ) : null;
}

interface ExtensionSlotConfigProps {
  config: ExtensionSlotImplementerToolsConfig;
  path: string[];
}

function ExtensionSlotConfigTree({ config, path }: ExtensionSlotConfigProps) {
  const moduleName = path[0];
  const slotName = path[2];
  // Candidates rather than assigned: the editor lists what is configured for the slot, which is not
  // narrowed by any one rendering's display conditions.
  const candidateExtensions = useCandidateExtensions(slotName);
  const { uiSelectedPath } = useStore(implementerToolsStore);

  const itemRef = useRef<HTMLLIElement>(null);
  const configureRef = useRef<HTMLSpanElement>(null);

  // A path into this slot's `configure` object, such as one extension's entry, is shown at the
  // `configure` row, which edits that object as a whole.
  useEffect(() => {
    const target = isEqual(uiSelectedPath, path)
      ? itemRef.current
      : isEqual(uiSelectedPath?.slice(0, path.length + 1), [...path, 'configure'])
        ? configureRef.current
        : null;
    const panel = target?.closest('.cds--accordion__wrapper');
    if (!target || !panel) {
      return;
    }

    // A module opened for this path has no height until Carbon has opened it and its open transition is
    // under way, and scrolling before then does nothing.
    const observer = new ResizeObserver(() => {
      if (panel.getBoundingClientRect().height > 0) {
        observer.disconnect();
        target.scrollIntoView();
      }
    });
    observer.observe(panel);
    return () => observer.disconnect();
  }, [uiSelectedPath]);

  function setActiveExtensionSlotOnMouseEnter(moduleName, slotName) {
    if (!implementerToolsStore.getState().configPathBeingEdited) {
      implementerToolsStore.setState({
        activeItemDescription: {
          path: [moduleName, slotName],
          value: candidateExtensions.map((e) => e.id),
        },
      });
    }
  }

  function setActiveItemDescriptionOnMouseEnter(moduleName, slotName, key, value) {
    if (!implementerToolsStore.getState().configPathBeingEdited) {
      implementerToolsStore.setState({
        activeItemDescription: {
          path: [moduleName, slotName, key],
          source: value?._source,
          description: {
            add: 'Add an extension to this slot.',
            remove: 'Remove an extension from this slot.',
            order: 'Reorder the extensions in this slot.',
            configure: 'Pass a configuration object directly to one of the extensions in this slot.',
          }[key],
          value: JSON.stringify(value?._value),
        },
      });
    }
  }

  function removeActiveItemDescriptionOnMouseLeave(thisPath) {
    const state = implementerToolsStore.getState();
    if (isEqual(state.activeItemDescription?.path, thisPath) && !isEqual(state.configPathBeingEdited, thisPath)) {
      implementerToolsStore.setState({ activeItemDescription: undefined });
    }
  }

  return (
    <Subtree
      label={slotName}
      ref={itemRef}
      leaf={false}
      onMouseEnter={() => setActiveExtensionSlotOnMouseEnter(moduleName, slotName)}
      onMouseLeave={() => removeActiveItemDescriptionOnMouseLeave([moduleName, slotName])}
    >
      {(['add', 'remove', 'order', 'configure'] as const).map((key) => (
        <Subtree
          label={key}
          key={path.join('.') + key}
          leaf={true}
          ref={key === 'configure' ? configureRef : undefined}
          onMouseEnter={() => setActiveItemDescriptionOnMouseEnter(moduleName, slotName, key, config?.[key])}
          onMouseLeave={() => removeActiveItemDescriptionOnMouseLeave([moduleName, slotName, key])}
        >
          {key === 'configure' ? (
            <ExtensionConfigureTree moduleName={moduleName} slotName={slotName} config={config?.configure?._value} />
          ) : (
            <EditableValue
              path={path.concat([key])}
              element={
                config?.[key] ?? {
                  _value: undefined,
                  _source: 'default',
                  _default: [],
                }
              }
              customType={key}
            />
          )}
        </Subtree>
      ))}
    </Subtree>
  );
}
