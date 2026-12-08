/** @module @category UI */
import React from 'react';
import classNames from 'classnames';
import { ConfigurableLink } from '@openmrs/esm-react-utils';
import { getCoreTranslation } from '@openmrs/esm-translations';
import { CardHeader } from '../cards';
import styles from './worklist.module.scss';

/**
 * How a page asks a worklist to show itself.
 *
 * - `tile`: a tile that links to the list, for example on a home page. `to` is the link.
 * - `choice`: a tile that chooses the list on a page of worklists. `selected` says whether it is the
 *   chosen one, and `onSelect` chooses it.
 * - `list`: the list itself, shown below the choices once it is chosen.
 *
 * A page that shows worklists from an extension slot passes this as each extension's `state`, which
 * the extension receives as its props. A choice differs for each worklist, so the page renders each
 * one with its own `<Extension state={...} />` inside the slot.
 */
export type WorklistState =
  | {
      view: 'tile';
      /** Where the tile links to. Accepts the same templates as {@link ConfigurableLink}. */
      to: string;
    }
  | {
      view: 'choice';
      /** Whether this is the list currently chosen. */
      selected?: boolean;
      /** Chooses this list. */
      onSelect: () => void;
    }
  | { view: 'list' };

/**
 * How urgent a worklist is, shown as the colour of its tile: `critical` for patients at risk,
 * `warning` for care that is due, and `neutral` for anything else. The colour is not read out, so the
 * title and description must say what the list holds without it.
 */
export type WorklistStatus = 'critical' | 'warning' | 'neutral';

interface WorklistTileContentProps {
  /** The name of the list. This must be a pre-translated string. */
  title: string;
  /** How many patients are on the list. Leave it undefined while it loads, and a skeleton shows instead. */
  count?: number;
  /** One line saying what the list holds. This must be a pre-translated string. */
  description?: string;
  /** The tile's colour. Defaults to `neutral`. */
  status?: WorklistStatus;
  /**
   * Set when the list could not be loaded. The tile then shows a dash in place of the count, which
   * screen readers announce as "Could not load this list".
   */
  error?: unknown;
}

interface WorklistLinkTileProps extends WorklistTileContentProps {
  /** Where the tile links to. Accepts the same templates as {@link ConfigurableLink}. */
  to: string;
  selected?: never;
  onSelect?: never;
}

interface WorklistChoiceTileProps extends WorklistTileContentProps {
  to?: never;
  /** Whether this is the list currently chosen. */
  selected?: boolean;
  /** Called when the tile is chosen, by a click or from the keyboard. */
  onSelect: () => void;
}

export type WorklistTileProps = WorklistLinkTileProps | WorklistChoiceTileProps;

/**
 * A tile for one worklist: its count, its name and what it holds, coloured by how urgent it is.
 * Given `to`, the tile is a link to the list. Given `onSelect`, it is a button that chooses the
 * list, pressed while `selected`.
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
  /** How to show the worklist, as given by the page showing it. */
  state: WorklistState;
  /** The list itself. It is rendered only in the `list` view, where the tile's props are not used. */
  list?: React.ReactNode;
}

/**
 * One worklist, shown in the view its page asks for: a tile linking to it, a tile that chooses it,
 * or its list. An extension that adds a worklist to a page renders this with the state the page
 * passes it.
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
  /** Anything to show beside the title, such as a download button. */
  actions?: React.ReactNode;
  /** The list's content. */
  children: React.ReactNode;
}

/** A worklist's list as shown on its page: its title, any actions beside it, then its content. */
export function WorklistSection({ title, actions, children }: WorklistSectionProps) {
  return (
    <section className={styles.section} aria-label={title}>
      <CardHeader title={title}>{actions}</CardHeader>
      {children}
    </section>
  );
}
