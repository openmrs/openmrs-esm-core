/** @module @category UI */
import React from 'react';
import classNames from 'classnames';
import { ConfigurableLink } from '@openmrs/esm-react-utils';
import { getCoreTranslation } from '@openmrs/esm-translations';
import { CardHeader } from '../cards';
import styles from './worklist.module.scss';

/**
 * The state a page passes to a {@link Worklist}, telling it which view to render:
 *
 * - `tile`: a tile that links to the list, for example on a home page.
 * - `choice`: a tile that chooses the list, on a page that shows several worklists.
 * - `list`: the list itself, shown once its tile has been chosen.
 *
 * A page that gets its worklists from an extension slot passes this as each extension's `state`, and
 * the extension receives it as props. Since each choice tile needs its own `selected` and `onSelect`,
 * the page renders each extension with its own `state`.
 *
 * @example
 * ```tsx
 *   <ExtensionSlot name="worklists-slot">
 *     {(extension) => (
 *       <Extension
 *         state={{
 *           view: 'choice',
 *           selected: extension.id === chosenId,
 *           onSelect: () => setChosenId(extension.id),
 *         }}
 *       />
 *     )}
 *   </ExtensionSlot>
 * ```
 */
export type WorklistState =
  | {
      view: 'tile';
      /** The target path or URL of the tile. Supports interpolation. See {@link ConfigurableLink} */
      to: string;
    }
  | {
      view: 'choice';
      /** Whether this list is the one currently chosen */
      selected?: boolean;
      /** A callback to be called when the tile is chosen */
      onSelect: () => void;
    }
  | { view: 'list' };

/**
 * How urgent a worklist is, shown as the colour of the top border of its tile. Use `critical` for
 * patients at risk, `warning` for care that is due, and `neutral` for anything else. The colour is
 * not read out by screen readers, so the title should say what the list holds on its own.
 */
export type WorklistStatus = 'critical' | 'warning' | 'neutral';

interface WorklistTileContentProps {
  /** The name of the list. This must be a pre-translated string. */
  title: string;
  /** The number of patients on the list. While it is undefined, a loading skeleton is shown in its place. */
  count?: number;
  /** An optional line describing what the list holds. This must be a pre-translated string. */
  description?: string;
  /** How urgent the list is. Defaults to `neutral`. */
  status?: WorklistStatus;
  /** The error from loading the list, if any. When set, a dash is shown in place of the count. */
  error?: unknown;
}

interface WorklistLinkTileProps extends WorklistTileContentProps {
  /** The target path or URL of the tile. Supports interpolation. See {@link ConfigurableLink} */
  to: string;
  selected?: never;
  onSelect?: never;
}

interface WorklistChoiceTileProps extends WorklistTileContentProps {
  to?: never;
  /** Whether this list is the one currently chosen */
  selected?: boolean;
  /** A callback to be called when the tile is chosen */
  onSelect: () => void;
}

export type WorklistTileProps = WorklistLinkTileProps | WorklistChoiceTileProps;

/**
 * A tile that shows a worklist's name and the number of patients on it. It can be used in two ways:
 *
 * 1. With `to`, as a link to the list, for example on a home page:
 * @example
 * ```tsx
 *   <WorklistTile title="Overdue" count={12} status="critical" to="${openmrsSpaBase}/worklists/overdue" />
 * ```
 *
 * 2. With `onSelect`, as a button that chooses the list on a page that shows several worklists:
 * @example
 * ```tsx
 *   <WorklistTile title="Overdue" count={12} selected={chosen === 'overdue'} onSelect={() => setChosen('overdue')} />
 * ```
 */
export function WorklistTile({ title, count, description, status = 'neutral', error, ...action }: WorklistTileProps) {
  const className = classNames(styles.tile, styles[status], { [styles.selected]: action.selected });
  const content = (
    <>
      <span className={styles.count}>
        {error ? (
          <>
            <span aria-hidden="true">-</span>
            <span className="cds--visually-hidden">
              {getCoreTranslation('worklistCouldNotLoad', 'Could not load this list')}
            </span>
          </>
        ) : count === undefined ? (
          <>
            <span className={classNames('cds--skeleton__text', 'cds--skeleton__heading', styles.skeleton)} />
            <span className="cds--visually-hidden">{getCoreTranslation('loading', 'Loading')}</span>
          </>
        ) : (
          count
        )}
      </span>
      <span className={styles.title}>{title}</span>
      {description && <span className={styles.description}>{description}</span>}
    </>
  );

  if (action.to !== undefined) {
    return (
      <ConfigurableLink to={action.to} className={className}>
        {content}
      </ConfigurableLink>
    );
  }
  return (
    <button type="button" className={className} aria-pressed={!!action.selected} onClick={action.onSelect}>
      {content}
    </button>
  );
}

export interface WorklistProps extends WorklistTileContentProps {
  /** The view to render, as passed by the page showing the worklist */
  state: WorklistState;
  /** The list itself, rendered only in the `list` view. The tile props are not used in that view. */
  list?: React.ReactNode;
}

/**
 * Renders one worklist in the view given by its {@link WorklistState}: as a {@link WorklistTile} that
 * links to the list, as a {@link WorklistTile} that chooses it, or as the list itself. An extension
 * that adds a worklist to a page receives the page's {@link WorklistState} as its props, and renders
 * this with them as `state`.
 *
 * @example
 * ```tsx
 *   export function OverdueWorklist(state: WorklistState) {
 *     const { count, error } = useOverduePatients();
 *     return (
 *       <Worklist
 *         state={state}
 *         title={t('overdue', 'Overdue')}
 *         count={count}
 *         error={error}
 *         status="critical"
 *         list={<OverduePatientsTable />}
 *       />
 *     );
 *   }
 * ```
 */
export function Worklist({ state, list, ...tile }: WorklistProps) {
  if (state.view === 'list') {
    return <>{list}</>;
  }
  if (state.view === 'choice') {
    return <WorklistTile {...tile} selected={state.selected} onSelect={state.onSelect} />;
  }
  return <WorklistTile {...tile} to={state.to} />;
}

export interface WorklistSectionProps {
  /** The name of the list. This must be a pre-translated string. */
  title: string;
  /** Optional content to show beside the title, such as a download button */
  actions?: React.ReactNode;
  /** The contents of the list */
  children: React.ReactNode;
}

/**
 * Re-usable section for showing a worklist's list on a page, with a {@link CardHeader} holding its title
 * and any actions above the list.
 */
export function WorklistSection({ title, actions, children }: WorklistSectionProps) {
  return (
    <section className={styles.section} aria-label={title}>
      <CardHeader title={title}>{actions}</CardHeader>
      {children}
    </section>
  );
}
