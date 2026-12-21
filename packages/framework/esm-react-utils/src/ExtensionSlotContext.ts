import { createContext } from 'react';

/**
 * What an `<Extension>` tells the `<ExtensionSlot>` that contains it about what it has rendered.
 *
 * @internal
 */
export interface ExtensionSlotContextValue {
  /**
   * Reports what the extension has rendered into its container:
   *
   * - `true`: it has mounted and rendered something.
   * - `false`: it has answered and has nothing to show. It either mounted and rendered nothing
   *   (for example, its component returned `null`), or it failed to load or mount.
   * - `undefined`: it has not answered. It is still loading or mounting, or it has unmounted.
   *   The slot waits for every extension to answer before deciding that nothing was rendered.
   */
  reportHasContent(extensionId: string, hasContent: boolean | undefined): void;
}

/** @internal */
export const ExtensionSlotContext = createContext<ExtensionSlotContextValue | null>(null);
