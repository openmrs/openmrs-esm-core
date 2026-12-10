import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  EmptyCard,
  Extension,
  ExtensionSlot,
  PageHeader,
  PatientListsPictogram,
  Type,
  useAssignedExtensions,
  useConfig,
  type WorklistState,
} from '@openmrs/esm-framework/src/internal';
import { withWorklist, worklistParam } from './worklist-param';
import styles from './worklists.scss';

export const worklistsConfigSchema = {
  slotName: {
    _type: Type.String,
    _description:
      'The slot holding the worklists. Each extension in it is shown as a tile, and renders a `Worklist` from the state it is given. Display conditions on these extensions are evaluated against the session alone, so a list is shown or hidden the same way on the page and on the tiles.',
    _default: 'worklists-slot',
  },
  title: {
    _type: Type.String,
    _description: 'The title of the page.',
    _default: 'Worklists',
  },
  description: {
    _type: Type.String,
    _description: 'An optional line under the title, describing the lists.',
    _default: '',
  },
};

export interface WorklistsConfig {
  slotName: string;
  title: string;
  description: string;
}

function chosenInUrl() {
  return new URLSearchParams(window.location.search).get(worklistParam);
}

function rememberChoice(id: string) {
  const { pathname, search, hash } = window.location;
  window.history.replaceState(window.history.state, '', withWorklist(`${pathname}${search}${hash}`, id));
}

function useChosenInUrl() {
  const [chosenId, setChosenId] = useState(chosenInUrl);

  useEffect(() => {
    const followUrl = () => setChosenId(chosenInUrl());
    window.addEventListener('single-spa:routing-event', followUrl);
    return () => window.removeEventListener('single-spa:routing-event', followUrl);
  }, []);

  return [chosenId, setChosenId] as const;
}

/**
 * A page of worklists: every extension in the configured slot as a tile to choose, then the chosen one's list. The
 * choice is kept in the URL, so a reload or a shared link opens the same list; a missing or unknown choice opens the
 * first list. A list is kept off the page by its privileges or display conditions, as for any extension.
 */
export default function Worklists() {
  const { t } = useTranslation();
  const { slotName, title, description } = useConfig<WorklistsConfig>();
  const worklists = useAssignedExtensions(slotName);
  const [chosenId, setChosenId] = useChosenInUrl();
  const chosen = worklists.find((worklist) => worklist.id === chosenId) ?? worklists[0];

  const choose = (id: string) => {
    setChosenId(id);
    rememberChoice(id);
  };

  return (
    <>
      <PageHeader title={t(title)} illustration={<PatientListsPictogram />} />
      <div className={styles.worklists}>
        {description && <p className={styles.description}>{t(description)}</p>}
        <ExtensionSlot name={slotName} className={styles.tiles}>
          {(worklist) => (
            <Extension
              state={
                {
                  view: 'choice',
                  selected: worklist.id === chosen?.id,
                  onSelect: () => choose(worklist.id),
                } satisfies WorklistState
              }
            />
          )}
        </ExtensionSlot>
        {chosen ? (
          <ExtensionSlot name={slotName} select={(all) => all.filter((worklist) => worklist.id === chosen.id)}>
            <Extension state={{ view: 'list' } satisfies WorklistState} />
          </ExtensionSlot>
        ) : (
          <EmptyCard headerTitle={t(title)} displayText={t('worklists', 'worklists')} />
        )}
      </div>
    </>
  );
}
