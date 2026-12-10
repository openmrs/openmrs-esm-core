import React from 'react';
import { useTranslation } from 'react-i18next';
import { Layer, Tile } from '@carbon/react';
import {
  CardHeader,
  ConfigurableLink,
  EmptyCard,
  Extension,
  ExtensionSlot,
  getCoreTranslation,
  Type,
  useAssignedExtensions,
  useConfig,
  validators,
  type WorklistState,
} from '@openmrs/esm-framework/src/internal';
import { withWorklist } from './worklist-param';
import styles from './worklists.scss';

export const worklistTilesConfigSchema = {
  slotName: {
    _type: Type.String,
    _description:
      'The slot holding the worklists, as configured for the worklists page. Display conditions on these extensions are evaluated against the session alone.',
    _default: 'worklists-slot',
  },
  title: {
    _type: Type.String,
    _description: 'The title above the tiles.',
    _default: 'Worklists',
  },
  worklistsPath: {
    _type: Type.String,
    _description:
      'The URL of a page where the `worklists` extension is placed, with the same `slotName`. Supports interpolation, as in `${openmrsSpaBase}/home/worklists`.',
    _default: '${openmrsSpaBase}/home/worklists',
    _validators: [validators.isUrl],
  },
};

export interface WorklistTilesConfig {
  slotName: string;
  title: string;
  worklistsPath: string;
}

/** The worklists as a row of tiles, for a home page or dashboard, each opening the worklists page on its list. */
export default function WorklistTiles() {
  const { t } = useTranslation();
  const { slotName, title, worklistsPath } = useConfig<WorklistTilesConfig>();
  const worklists = useAssignedExtensions(slotName);

  const tiles = (
    <ExtensionSlot name={slotName} className={styles.tileRow}>
      {(worklist) => (
        <Extension state={{ view: 'tile', to: withWorklist(worklistsPath, worklist.id) } satisfies WorklistState} />
      )}
    </ExtensionSlot>
  );

  // The empty slot stays mounted, as a slot's configuration is only read while it is.
  if (worklists.length === 0) {
    return (
      <>
        {tiles}
        <EmptyCard headerTitle={t(title)} displayText={t('worklists', 'worklists')} />
      </>
    );
  }

  return (
    <Layer>
      <Tile className={styles.card}>
        <CardHeader title={t(title)}>
          <ConfigurableLink to={worklistsPath} className={styles.seeAll}>
            {getCoreTranslation('seeAll')}
          </ConfigurableLink>
        </CardHeader>
        {tiles}
      </Tile>
    </Layer>
  );
}
