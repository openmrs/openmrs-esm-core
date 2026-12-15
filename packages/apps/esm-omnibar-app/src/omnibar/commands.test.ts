import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildCommandTable,
  type CommandTranslate,
  disabledCommandIds,
  getOmnibarCommandConflicts,
  type OmnibarCommandEntry,
  orderForListing,
  parseCommandInput,
} from './commands';
import { type OmnibarProviderMeta, type OmnibarViewMeta } from './types';
import routes from '../routes.json';
import en from '../../translations/en.json';

const omnibarModule = '@openmrs/esm-omnibar-app';

const provider = (name: string, meta: Partial<OmnibarProviderMeta>, moduleName = omnibarModule) => ({
  name,
  moduleName,
  meta: { lane: 'record', scopes: ['patient'], ...meta } as OmnibarProviderMeta,
});

const noTranslations: CommandTranslate = () => undefined;

/** Translations by module, keyed as the provider module's translation file would be. */
const translations =
  (byModule: Record<string, Record<string, string>>): CommandTranslate =>
  (moduleName, key) =>
    byModule[moduleName]?.[key];

const aliasesOf = (table: ReturnType<typeof buildCommandTable>, id: string) => table.byId.get(id)?.aliases;

describe('the slash-command alias table', () => {
  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => undefined));
  afterEach(() => vi.mocked(console.warn).mockRestore());

  it('takes aliases from routes.json, then the module’s translations, then config, in that precedence', () => {
    const table = buildCommandTable(
      [provider('chart', { command: { id: 'lab', aliases: ['lab', 'labs'] } }, 'labs-app')],
      [{ id: 'lab', aliases: ['vl', 'viral'] }],
      'en',
      translations({
        'labs-app': {
          'omnibarCommand.lab.aliases': 'resultats, labs',
          'omnibarCommand.lab.label': 'Résultats',
          'omnibarCommand.lab.description': 'Analyses de ce dossier',
        },
      }),
    );

    expect(aliasesOf(table, 'lab')).toEqual(['lab', 'labs', 'resultats', 'vl', 'viral']);
    expect(table.byId.get('lab')).toMatchObject({ label: 'Résultats', description: 'Analyses de ce dossier' });
    for (const typed of ['lab', 'resultats', 'VL', ' viral ']) {
      expect(table.resolve(typed)?.id).toBe('lab');
    }
  });

  it.each([
    ['Arabic', 'طلب، دواء', 'أموكسي، سيبرو', ['طلب', 'دواء'], ['أموكسي', 'سيبرو']],
    ['Chinese', '开药，处方', '阿莫西林，二甲双胍、血常规', ['开药', '处方'], ['阿莫西林', '二甲双胍', '血常规']],
  ])(
    'splits a translated list on the comma %s is written with',
    (_, aliases, examples, splitAliases, splitExamples) => {
      const table = buildCommandTable(
        [provider('drugs', { command: { id: 'order', aliases: ['order'] } }, 'drugs-app')],
        [],
        'en',
        translations({
          'drugs-app': { 'omnibarCommand.order.aliases': aliases, 'omnibarCommand.order.examples': examples },
        }),
      );

      expect(aliasesOf(table, 'order')).toEqual(['order', ...splitAliases]);
      expect(table.byId.get('order')?.examples).toEqual(splitExamples);
    },
  );

  it('drops the lower sources’ aliases when config replaces them', () => {
    const table = buildCommandTable(
      [provider('pages', { command: { id: 'go', aliases: ['go', 'open', 'page'] } })],
      [{ id: 'go', aliases: ['nav'], replaceAliases: true }],
      'en',
      translations({ [omnibarModule]: { 'omnibarCommand.go.aliases': 'aller' } }),
    );

    expect(aliasesOf(table, 'go')).toEqual(['nav']);
    expect(table.resolve('go')).toBeUndefined();
    expect(table.resolve('aller')).toBeUndefined();
  });

  it('removes a command config disables, so its aliases name nothing and free contested aliases', () => {
    const table = buildCommandTable(
      [
        provider('pages', { command: { id: 'go', aliases: ['go', 'open', 'page'] } }),
        provider('notes', { command: { id: 'notes', aliases: ['notes', 'open'] } }),
        provider('chart', { command: { id: 'lab', aliases: ['lab'] } }),
      ],
      [{ id: 'go', enabled: false, aliases: ['nav'] }],
      'en',
      noTranslations,
    );

    expect(table.commands.map((command) => command.id)).toEqual(['notes', 'lab']);
    expect(table.resolve('go')).toBeUndefined();
    expect(table.resolve('page')).toBeUndefined();
    expect(table.resolve('nav')).toBeUndefined();
    expect(table.resolve('open')?.id).toBe('notes');
    expect(getOmnibarCommandConflicts()).toEqual([]);
  });

  describe('disabledCommandIds', () => {
    it('collects valid command ids with enabled: false and ignores enabled or invalid entries', () => {
      expect(disabledCommandIds(undefined)).toEqual(new Set());
      expect(disabledCommandIds([])).toEqual(new Set());
      expect(
        disabledCommandIds([
          { id: 'go', enabled: false },
          { id: 'lab', enabled: true },
          { id: 'patient' },
          { id: 'BadId', enabled: false },
          { enabled: false },
        ]),
      ).toEqual(new Set(['go']));
    });

    it('keeps a command disabled if both enabled: false and enabled entries are present', () => {
      expect(
        disabledCommandIds([
          { id: 'go', enabled: false },
          { id: 'go', enabled: true },
        ]),
      ).toEqual(new Set(['go']));
    });
  });

  it('ignores config for a command no provider declares', () => {
    const table = buildCommandTable(
      [provider('chart', { command: { id: 'lab', aliases: ['lab'] } })],
      [{ id: 'cohort', aliases: ['cohort'] }],
      'en',
      noTranslations,
    );

    expect(table.commands.map((command) => command.id)).toEqual(['lab']);
    expect(table.resolve('cohort')).toBeUndefined();
  });

  it('merges the aliases of providers sharing an id, with the label from the first in slot order that has one', () => {
    const table = buildCommandTable(
      [
        provider('chart', { command: { id: 'lab', aliases: ['lab', 'labs'] } }, 'unlabelled-app'),
        provider('store', { command: { id: 'lab', aliases: ['labs', 'obs'] } }, 'store-app'),
        provider('third', { command: { id: 'lab', aliases: ['value'] } }, 'third-app'),
      ],
      [],
      'en',
      translations({
        'store-app': { 'omnibarCommand.lab.label': 'Store label' },
        'third-app': { 'omnibarCommand.lab.label': 'Third label', 'omnibarCommand.lab.description': 'Third' },
      }),
    );

    expect(table.commands).toHaveLength(1);
    expect(table.byId.get('lab')).toMatchObject({
      aliases: ['lab', 'labs', 'obs', 'value'],
      label: 'Store label',
      description: 'Third',
      scopes: ['patient'],
    });
    expect(getOmnibarCommandConflicts()).toEqual([]);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('gives an alias claimed by two ids to the first provider in slot order, and says so once', () => {
    const extensions = [
      provider('pages', { command: { id: 'go', aliases: ['go', 'open'] } }),
      provider('notes', { command: { id: 'notes', aliases: ['notes', 'open'] } }),
    ];
    const table = buildCommandTable(extensions, [], 'en', noTranslations);

    expect(table.resolve('open')?.id).toBe('go');
    expect(aliasesOf(table, 'notes')).toEqual(['notes']);
    expect(getOmnibarCommandConflicts()).toEqual([{ alias: 'open', kept: 'go', dropped: 'notes' }]);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(vi.mocked(console.warn).mock.calls[0][0]).toContain('"/open" is claimed by "go" and "notes"');

    // Building the same table again doesn't repeat the warning.
    buildCommandTable(extensions, [], 'en', noTranslations);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it('lets an alias set in config win over the same alias from another command’s provider', () => {
    const table = buildCommandTable(
      [
        provider('pages', { command: { id: 'go', aliases: ['go', 'open'] } }),
        provider('notes', { command: { id: 'notes', aliases: ['notes'] } }),
      ],
      [{ id: 'notes', aliases: ['open'] }],
      'en',
      noTranslations,
    );

    expect(table.resolve('open')?.id).toBe('notes');
    expect(getOmnibarCommandConflicts()).toEqual([{ alias: 'open', kept: 'notes', dropped: 'go' }]);
  });

  it('leaves out a command with no alias of its own left', () => {
    const table = buildCommandTable(
      [
        provider('pages', { command: { id: 'go', aliases: ['go'] } }),
        provider('other', { command: { id: 'other', aliases: ['go'] } }),
      ],
      [],
      'en',
      noTranslations,
    );

    expect(table.commands.map((command) => command.id)).toEqual(['go']);
  });

  it('matches in the user’s language, so a Turkish İ is an i', () => {
    const extensions = [provider('names', { command: { id: 'name', aliases: ['isim'] } })];

    expect(buildCommandTable(extensions, [], 'tr', noTranslations).resolve('İSİM')?.id).toBe('name');
    // In English, İ lower-cases to i and a combining dot, which isn't the alias.
    expect(buildCommandTable(extensions, [], 'en', noTranslations).resolve('İSİM')).toBeUndefined();
  });

  it('matches only a whole alias; the list is the only prefix match', () => {
    const table = buildCommandTable(
      [provider('chart', { command: { id: 'lab', aliases: ['lab', 'labs'] } })],
      [],
      'en',
      noTranslations,
    );

    expect(table.resolve('la')).toBeUndefined();
    expect(table.resolve('labss')).toBeUndefined();
    expect(table.matching('LA').map((command) => command.id)).toEqual(['lab']);
    expect(table.matching('x')).toEqual([]);
  });

  it('reads declarations and translations as data: bad ids and aliases are dropped, texts are cut', () => {
    const table = buildCommandTable(
      [
        provider('bad-id', { command: { id: 'Lab Results', aliases: ['bad'] } }),
        provider('no-id', { command: { aliases: ['none'] } as never }),
        provider('not-object', { command: 'lab' as never }),
        provider('not-a-provider', { lane: undefined, command: { id: 'ghost', aliases: ['ghost'] } }),
        provider('newer-contract', { contract: 2, command: { id: 'future', aliases: ['future'] } }),
        provider('chart', {
          command: {
            id: 'lab',
            aliases: ['lab', 'two words', '<b>', '/slashed', '\u202Elab2', 'x'.repeat(33), 42 as never],
          },
        }),
      ],
      [{ id: 'lab', aliases: ['ok', 'a,b'] }],
      'en',
      translations({
        [omnibarModule]: {
          'omnibarCommand.lab.aliases': 'from-translation, has space, <script>',
          'omnibarCommand.lab.label': `\u202E${'L'.repeat(60)}`,
        },
      }),
    );

    expect(table.commands.map((command) => command.id)).toEqual(['lab']);
    expect(aliasesOf(table, 'lab')).toEqual(['lab', 'slashed', 'lab2', 'from-translation', 'ok']);
    expect(table.byId.get('lab').label).toBe(`${'L'.repeat(39)}…`);
  });

  it('labels a command with no translated label by its first alias', () => {
    const table = buildCommandTable(
      [provider('chart', { command: { id: 'x-internal', aliases: ['thing'] } })],
      [],
      'en',
      noTranslations,
    );
    expect(table.byId.get('x-internal').label).toBe('thing');
  });

  it('gathers the scopes its providers declare', () => {
    const table = buildCommandTable(
      [
        provider('global', { scopes: ['global'], command: { id: 'go', aliases: ['go'] } }),
        provider('chart', { scopes: ['patient', 'nowhere' as never], command: { id: 'go', aliases: ['go'] } }),
      ],
      [],
      'en',
      noTranslations,
    );
    expect(table.byId.get('go').scopes).toEqual(['global', 'patient']);
  });

  it('orders commands by lane, records then pages then answers then view-only ones, slot order within a lane', () => {
    const table = buildCommandTable(
      [
        provider('ask', { lane: 'answer', command: { id: 'why', aliases: ['why'] } }),
        provider('count', { lane: 'navigate', command: { id: 'cohort', aliases: ['cohort'] } }),
        provider('patients', { lane: 'record', command: { id: 'patient', aliases: ['patient'] } }),
        provider('pages', { lane: 'navigate', command: { id: 'go', aliases: ['go'] } }),
        provider('chart', { lane: 'record', command: { id: 'lab', aliases: ['lab'] } }),
      ],
      [],
      'en',
      noTranslations,
      [
        {
          name: 'answer',
          moduleName: 'chartsearch-app',
          meta: { scopes: ['patient'], command: { id: 'ask', aliases: ['ask'] } },
        },
      ],
    );
    expect(table.commands.map(({ id }) => id)).toEqual(['patient', 'lab', 'cohort', 'go', 'why', 'ask']);
    expect(table.matching('').map(({ id }) => id)).toEqual(['patient', 'lab', 'cohort', 'go', 'why', 'ask']);
  });

  it('places a command by the earliest lane among its providers', () => {
    const table = buildCommandTable(
      [
        provider('pages', { lane: 'navigate', command: { id: 'go', aliases: ['go'] } }),
        provider('suggest', { lane: 'navigate', command: { id: 'lab', aliases: ['lab'] } }),
        provider('chart', { lane: 'record', command: { id: 'lab', aliases: ['labs'] } }),
      ],
      [],
      'en',
      noTranslations,
    );
    expect(table.commands.map(({ id }) => id)).toEqual(['lab', 'go']);
  });

  it('still gives a contested alias to the first in slot order, whatever the lanes', () => {
    const table = buildCommandTable(
      [
        provider('pages', { lane: 'navigate', command: { id: 'go', aliases: ['go', 'find'] } }),
        provider('patients', { lane: 'record', command: { id: 'patient', aliases: ['patient', 'find'] } }),
      ],
      [],
      'en',
      noTranslations,
    );
    expect(table.commands.map(({ id }) => id)).toEqual(['patient', 'go']);
    expect(table.resolve('find')?.id).toBe('go');
  });

  describe('declared by Query results views', () => {
    const chartSearchModule = '@openmrs/esm-chartsearchai-app';
    const view = (name: string, meta: Partial<OmnibarViewMeta>, moduleName = chartSearchModule) => ({
      name,
      moduleName,
      meta: { scopes: ['patient'], ...meta } as OmnibarViewMeta,
    });
    const askTranslations = translations({
      [chartSearchModule]: {
        'omnibarCommand.ask.aliases': 'ask, question',
        'omnibarCommand.ask.label': 'Ask ChartSearch',
        'omnibarCommand.ask.description': 'Ask ChartSearch, an AI, about this chart',
      },
    });

    it('lists a view’s command with its aliases and its module’s translations, for a chart only', () => {
      const table = buildCommandTable(
        [provider('chart', { command: { id: 'lab', aliases: ['lab'] } })],
        [],
        'en',
        askTranslations,
        [view('answer', { command: { id: 'ask', aliases: ['ask', 'question'] } })],
      );
      expect(table.commands.map(({ id }) => id)).toEqual(['lab', 'ask']);
      expect(table.byId.get('ask')).toEqual({
        id: 'ask',
        label: 'Ask ChartSearch',
        description: 'Ask ChartSearch, an AI, about this chart',
        examples: [],
        aliases: ['ask', 'question'],
        scopes: ['patient'],
      });
      expect(table.resolve('question')?.id).toBe('ask');
    });

    it('merges a view’s declaration with a provider’s of the same id, the provider’s label first', () => {
      const table = buildCommandTable(
        [provider('chart', { scopes: ['global', 'patient'], command: { id: 'lab', aliases: ['lab'] } }, 'labs-app')],
        [],
        'en',
        translations({
          'labs-app': { 'omnibarCommand.lab.label': 'Labs' },
          'values-app': { 'omnibarCommand.lab.label': 'Values', 'omnibarCommand.lab.aliases': 'values' },
        }),
        [view('values', { command: { id: 'lab', aliases: ['obs'] } }, 'values-app')],
      );
      expect(table.byId.get('lab')).toMatchObject({
        label: 'Labs',
        aliases: ['lab', 'obs', 'values'],
        scopes: ['global', 'patient'],
      });
    });

    it('ignores a view that isn’t for a patient or is on a contract this host doesn’t speak', () => {
      const table = buildCommandTable([], [], 'en', askTranslations, [
        view('global', { scopes: ['global'], command: { id: 'ask', aliases: ['ask'] } }),
        view('future', { contract: 2, command: { id: 'ask', aliases: ['ask'] } }),
      ]);
      expect(table.commands).toEqual([]);
    });

    it('applies the commands config to a view’s command', () => {
      const views = [view('answer', { command: { id: 'ask', aliases: ['ask', 'question'] } })];
      expect(buildCommandTable([], [{ id: 'ask', enabled: false }], 'en', askTranslations, views).commands).toEqual([]);
      expect(
        aliasesOf(
          buildCommandTable([], [{ id: 'ask', aliases: ['q'], replaceAliases: true }], 'en', askTranslations, views),
          'ask',
        ),
      ).toEqual(['q']);
    });
  });

  describe('as routes.json and en.json declare the built-in commands', () => {
    const builtIns = routes.extensions
      .filter((extension) => extension.slot === 'omnibar-providers-slot')
      .map((extension) => ({ name: extension.name, moduleName: omnibarModule, meta: extension.meta }));
    const fromEn: CommandTranslate = (_, key) =>
      key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], en) as string;

    // No built-in provider or view declares ask: ChartSearch's answer view does, from its own app.
    it('has patient, lab and go, with the design’s aliases and English labels', () => {
      const table = buildCommandTable(builtIns, [], 'en', fromEn);
      expect(table.commands.map(({ id, label, aliases, scopes }) => ({ id, label, aliases, scopes }))).toEqual([
        { id: 'patient', label: 'Patients', aliases: ['patient', 'pt', 'find'], scopes: ['global', 'patient'] },
        { id: 'lab', label: 'Chart values', aliases: ['lab', 'labs', 'results', 'obs', 'value'], scopes: ['patient'] },
        { id: 'go', label: 'Pages', aliases: ['go', 'open', 'page'], scopes: ['global', 'patient'] },
      ]);
      expect(getOmnibarCommandConflicts()).toEqual([]);
    });

    it('declares lab on the chart values view', () => {
      const views = routes.extensions.filter((extension) => extension.slot === 'omnibar-query-results-slot');
      expect(
        Object.fromEntries(views.map((view) => [view.name, (view.meta as { command?: unknown }).command])),
      ).toEqual({
        'omnibar-chart-values-view': { id: 'lab' },
      });
    });
  });
});

describe('orderForListing', () => {
  // The commands as o3 has them: Cohort Builder's count provider loads before the omnibar's own.
  const table = buildCommandTable(
    [
      provider(
        'count',
        { lane: 'navigate', scopes: ['global'], command: { id: 'cohort', aliases: ['cohort', 'count'] } },
        'cohort-app',
      ),
      provider('patients', { scopes: ['global', 'patient'], command: { id: 'patient', aliases: ['patient'] } }),
      provider('chart', { scopes: ['patient'], command: { id: 'lab', aliases: ['lab'] } }),
      provider('pages', { lane: 'navigate', scopes: ['global', 'patient'], command: { id: 'go', aliases: ['go'] } }),
    ],
    [],
    'en',
    noTranslations,
    [
      {
        name: 'answer',
        moduleName: 'chartsearch-app',
        meta: { scopes: ['patient'], command: { id: 'ask', aliases: ['ask'] } },
      },
    ],
  );
  const listed = (scope: 'global' | 'patient') =>
    orderForListing(table.commands, (command: OmnibarCommandEntry) => command.scopes.includes(scope)).map(
      ({ id }) => id,
    );

  it('lists the commands available outside a chart first, Patients above Cohorts, then the greyed ones', () => {
    expect(listed('global')).toEqual(['patient', 'cohort', 'go', 'lab', 'ask']);
  });

  it('lists the commands available in a chart first and Cohorts, greyed, last', () => {
    expect(listed('patient')).toEqual(['patient', 'lab', 'go', 'ask', 'cohort']);
  });

  it('keeps the given order within each group and leaves the list it was given alone', () => {
    const commands = ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id, aliases: [id], examples: [], scopes: [] }));
    const given = commands.map(({ id }) => id);
    const ordered = orderForListing(commands, (command) => command.id === 'b' || command.id === 'd');
    expect(ordered.map(({ id }) => id)).toEqual(['b', 'd', 'a', 'c']);
    expect(commands.map(({ id }) => id)).toEqual(given);
  });
});

describe('parseCommandInput', () => {
  const table = buildCommandTable(
    [
      provider('chart', { command: { id: 'lab', aliases: ['lab', 'labs'] } }),
      provider('pages', { scopes: ['global'], command: { id: 'go', aliases: ['go'] } }),
    ],
    [],
    'en',
    noTranslations,
  );
  const inChart = (command: { scopes: Array<string> }) => command.scopes.includes('patient');
  const parse = (value: string) => parseCommandInput(value, table, inChart);

  it('lists the commands for a bare "/" or a word still being typed', () => {
    expect(parse('/')).toEqual({ mode: 'listing', prefix: '' });
    expect(parse('/la')).toEqual({ mode: 'listing', prefix: 'la' });
    expect(parse('/lab')).toEqual({ mode: 'listing', prefix: 'lab' });
  });

  it('chooses a command on an exact alias and a space, with the rest as the query', () => {
    expect(parse('/lab ')).toMatchObject({ mode: 'chosen', command: { id: 'lab' }, rest: '' });
    expect(parse('/LABS  cd4 count')).toMatchObject({ mode: 'chosen', command: { id: 'lab' }, rest: 'cd4 count' });
  });

  it('reads "/word " that names no command as plain text, and says so', () => {
    expect(parse('/usr/bin x')).toEqual({ mode: 'text', text: '/usr/bin x', notCommand: 'usr/bin' });
    expect(parse('/la cd4')).toEqual({ mode: 'text', text: '/la cd4', notCommand: 'la' });
  });

  it('reads a command not available here as plain text, naming it', () => {
    expect(parse('/go ward')).toMatchObject({ mode: 'text', text: '/go ward', unavailable: { id: 'go' } });
  });

  it('starts a command only with "/" as the very first character', () => {
    expect(parse(' /lab cd4')).toEqual({ mode: 'text', text: ' /lab cd4' });
    expect(parse('cd4 /lab')).toEqual({ mode: 'text', text: 'cd4 /lab' });
    expect(parse('/ cd4')).toEqual({ mode: 'text', text: '/ cd4' });
  });

  it('lists every command for help: "?" alone, as other keyboards type it too, or "/help"', () => {
    for (const typed of ['?', ' ? ', '？', '؟', '/help', '/HELP ']) {
      expect(parse(typed)).toEqual({ mode: 'listing', prefix: '', help: true });
    }
    expect(parse('? cd4')).toEqual({ mode: 'text', text: '? cd4' });
    expect(parse('what is this?')).toEqual({ mode: 'text', text: 'what is this?' });
  });

  it('reads a "?" typed in the "/" list, as its hint says, as help for what that list shows', () => {
    expect(parse('/?')).toEqual({ mode: 'listing', prefix: '', help: true });
    expect(parse('/la?')).toEqual({ mode: 'listing', prefix: 'la', help: true });
    expect(parse('/la？')).toEqual({ mode: 'listing', prefix: 'la', help: true });
    expect(parse('/help?')).toEqual({ mode: 'listing', prefix: '', help: true });
    expect(parse('/lab ?')).toMatchObject({ mode: 'chosen', command: { id: 'lab' }, rest: '?' });
  });

  it('leaves "/help" to an app that declares a help command of its own', () => {
    const withHelp = buildCommandTable(
      [provider('guide', { command: { id: 'help', aliases: ['help'] } })],
      [],
      'en',
      noTranslations,
    );

    expect(parseCommandInput('/help ', withHelp, inChart)).toMatchObject({ mode: 'chosen', command: { id: 'help' } });
    expect(parseCommandInput('/help', withHelp, inChart)).toEqual({ mode: 'listing', prefix: 'help' });
  });

  it('keeps "?" as help whatever answers to "help", even a command not available here', () => {
    const notHere = (command: { scopes: Array<string> }) => command.scopes.includes('global');
    const withHelp = buildCommandTable(
      [provider('guide', { command: { id: 'kb', aliases: ['help'] } })],
      [],
      'en',
      noTranslations,
    );
    const helpAliasInConfig = buildCommandTable(
      [provider('pages', { lane: 'navigate', scopes: ['global'], command: { id: 'go', aliases: ['go'] } })],
      [{ id: 'go', aliases: ['help'] }],
      'en',
      noTranslations,
    );

    for (const table of [withHelp, helpAliasInConfig]) {
      for (const isAvailable of [inChart, notHere]) {
        expect(parseCommandInput('?', table, isAvailable)).toEqual({ mode: 'listing', prefix: '', help: true });
      }
    }
    expect(parseCommandInput('/help ', helpAliasInConfig, notHere)).toMatchObject({
      mode: 'chosen',
      command: { id: 'go' },
    });
  });
});

describe('command examples', () => {
  it('merges every declaring module’s examples, cleaned, without repeats and cut to three', () => {
    const table = buildCommandTable(
      [
        provider('drugs', { command: { id: 'order', aliases: ['order'] } }, 'drugs-app'),
        provider('tests', { command: { id: 'order', aliases: ['order'] } }, 'tests-app'),
      ],
      [],
      'en',
      translations({
        'drugs-app': { 'omnibarCommand.order.examples': ' amox ,, metformin ' },
        'tests-app': { 'omnibarCommand.order.examples': 'amox, cbc, malaria smear' },
      }),
    );

    expect(table.byId.get('order')?.examples).toEqual(['amox', 'metformin', 'cbc']);
  });

  it('takes each module’s first example before any module’s second, so a module giving three leaves room', () => {
    const table = buildCommandTable(
      [
        provider('drugs', { command: { id: 'order', aliases: ['order'] } }, 'drugs-app'),
        provider('tests', { command: { id: 'order', aliases: ['order'] } }, 'tests-app'),
      ],
      [],
      'en',
      translations({
        'drugs-app': { 'omnibarCommand.order.examples': 'amox, metformin, paracetamol' },
        'tests-app': { 'omnibarCommand.order.examples': 'cbc' },
      }),
    );

    expect(table.byId.get('order')?.examples).toEqual(['amox', 'cbc', 'metformin']);
  });

  it('cuts each example to 40 characters and drops direction controls from it', () => {
    const table = buildCommandTable(
      [provider('chart', { command: { id: 'lab', aliases: ['lab'] } })],
      [],
      'en',
      translations({
        [omnibarModule]: { 'omnibarCommand.lab.examples': `\u202Ecd4\u202C, ${'a'.repeat(60)}` },
      }),
    );

    expect(table.byId.get('lab')?.examples).toEqual(['cd4', `${'a'.repeat(39)}…`]);
  });

  it('has none when no module gives examples', () => {
    const table = buildCommandTable(
      [provider('chart', { command: { id: 'lab', aliases: ['lab'] } })],
      [],
      'en',
      noTranslations,
    );

    expect(table.byId.get('lab')?.examples).toEqual([]);
  });
});
