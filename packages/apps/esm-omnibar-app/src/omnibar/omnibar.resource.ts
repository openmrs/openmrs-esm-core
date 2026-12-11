import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { interpolateUrl, launchWorkspace2, navigate, showModal } from '@openmrs/esm-framework';
import { decodeSegment, patientIdsInPath, patientIdsInText } from './patient-path';
import { getWorkspace2Store, workspaceGroupIsOpen } from './workspace-group';
import { looksLikeIdentifier } from '../omnibar-contract';
import {
  OMNIBAR_CONTRACT_VERSION,
  OMNIBAR_SELECTED_EVENT,
  type OmnibarCompletion,
  type OmnibarLane,
  type OmnibarPatient,
  type OmnibarProviderMeta,
  type OmnibarReport,
  type OmnibarReportDetail,
  type OmnibarResult,
  type OmnibarScope,
  type OmnibarSelectedDetail,
  type OmnibarSource,
  type OmnibarTarget,
} from './types';

export interface ProviderGroup extends OmnibarReport {
  providerId: string;
  lane: OmnibarLane;
  order: number;
  neverDefault?: boolean;
  defaultsToSolePatient?: boolean;
  dedupeKey?: string;
}

export interface SelectableResult extends OmnibarResult {
  providerId: string;
  /** Stable across re-renders, so selection follows the item rather than the row index. */
  key: string;
  /**
   * It may take the default highlight: its provider may inside a chart, and it doesn't name another
   * patient than the chart's; or it is the one patient row its group allows by `defaultsToSolePatient`.
   * Otherwise only an arrow key or the pointer selects it.
   */
  mayBeDefault: boolean;
  /**
   * Its target names another patient than the chart's. A highlight never moves onto it from another
   * row by itself; only the scanned patient row (see `defaultsToSolePatient`) can land on it first.
   */
  namesOtherPatient: boolean;
}

export interface ProviderInfo {
  lane: OmnibarLane;
  order: number;
  /** Its results are never highlighted by default, only by an arrow key or the pointer. */
  neverDefault?: boolean;
  /**
   * Its one patient row may be the default even so, whichever patient it names, under the checks in
   * `scannedPatientRow`. The host sets this only for its own patient search, inside a chart, for a
   * query that looks like an identifier: Enter then opens a scanned wristband's patient.
   */
  defaultsToSolePatient?: boolean;
  dedupeKey?: string;
}

/** The host's own patient search: the only provider whose one patient row the host vouches for. */
export const builtInPatientSearch = {
  name: 'omnibar-patient-search-provider',
  moduleName: '@openmrs/esm-omnibar-app',
};

const laneRank: Record<OmnibarLane, number> = { record: 0, navigate: 1, answer: 2 };

/** `a` comes before `b` in the list: an earlier lane, or the same lane and a lower order. */
export const ranksBefore = (a: Pick<ProviderInfo, 'lane' | 'order'>, b: Pick<ProviderInfo, 'lane' | 'order'>) =>
  laneRank[a.lane] < laneRank[b.lane] || (a.lane === b.lane && a.order < b.order);

/** A provider whose rows may be the default and that hasn't answered the current query yet. */
export interface UnansweredProvider extends ProviderInfo {
  providerId: string;
  /** It answered that the source is still indexing, with nothing found yet. */
  indexing: boolean;
}

/** The most results one group shows, after dedupe. Any more are dropped. */
export const maxResultsPerGroup = 50;
/** The most results read from one report, so one report can't make the bar walk an endless list. */
const maxResultsRead = 200;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
// Bidirectional embedding, override and isolate controls, and the direction marks. In a title they can
// reorder what a clinician reads, such as the digits of a value; each line finds its own direction
// with dir="auto" instead.
const directionControls = /[\u202A-\u202E\u2066-\u2069\u200E\u200F]/g;
const plainText = (text: string) => text.replace(directionControls, '');
const textOrNothing = (value: unknown) => (typeof value === 'string' ? value : undefined);
const plainTextOrNothing = (value: unknown) => (typeof value === 'string' ? plainText(value) : undefined);

// Code-unit order, the same in every locale, so a canonical form never depends on the user's language.
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : Number(a > b));

/**
 * A value written out with its object keys sorted, so two writings of the same target or report
 * compare equal. Throws on a cycle.
 */
function canonicalJson(value: unknown, ancestors: Array<object> = []): string {
  if (!isObject(value)) {
    return JSON.stringify(value) ?? 'null';
  }
  if (ancestors.includes(value)) {
    throw new TypeError('A circular value has no canonical form');
  }
  const inside = [...ancestors, value];
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item, inside)).join(',')}]`;
  }
  const fields = Object.keys(value)
    .sort(byCodeUnit)
    .filter((key) => value[key] !== undefined && typeof value[key] !== 'function')
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key], inside)}`);
  return `{${fields.join(',')}}`;
}

/** A target compared by value. Undefined for one that can't be written out, such as circular props. */
export function targetSignature(target: OmnibarTarget): string | undefined {
  try {
    return canonicalJson(target);
  } catch {
    return undefined;
  }
}

const copyOf = (props: unknown) => (isObject(props) ? { ...props } : undefined);

/**
 * A dialog's props without their top-level functions or a `close`. The dialog the app registered does
 * what it confirms; a callback in the props would run the provider's own code instead, and the
 * framework's `close` isn't the provider's to replace.
 */
const dataOnly = (props: unknown) =>
  isObject(props)
    ? Object.fromEntries(Object.entries(props).filter(([key, value]) => typeof value !== 'function' && key !== 'close'))
    : undefined;

/**
 * The bar's own copy of a target, so a provider changing its object after reporting it changes
 * nothing on screen or on Enter. Its props are copied one level deep, a dialog's without functions.
 */
function copyTarget(target: OmnibarTarget): OmnibarTarget {
  if (target.type === 'navigate') {
    return { type: 'navigate', to: target.to };
  }
  if (target.type === 'modal') {
    return { type: 'modal', modalName: target.modalName, modalProps: dataOnly(target.modalProps) };
  }
  const required: unknown = target.requiresOpenGroup;
  return {
    type: 'workspace',
    workspaceName: target.workspaceName,
    workspaceProps: copyOf(target.workspaceProps),
    windowProps: copyOf(target.windowProps),
    groupProps: copyOf(target.groupProps),
    requiresOpenGroup: isObject(required)
      ? ({ workspaceName: required.workspaceName, patientUuid: required.patientUuid } as {
          workspaceName: string;
          patientUuid: string;
        })
      : undefined,
  };
}

function isKnownTarget(target: unknown): target is OmnibarTarget {
  return (
    isObject(target) &&
    ((target.type === 'navigate' && typeof target.to === 'string') ||
      (target.type === 'workspace' && typeof target.workspaceName === 'string') ||
      (target.type === 'modal' && typeof target.modalName === 'string'))
  );
}

function cleanPatient(patient: unknown): OmnibarPatient | undefined {
  if (!isObject(patient) || typeof patient.uuid !== 'string') {
    return undefined;
  }
  const identifiers = Array.isArray(patient.identifiers)
    ? patient.identifiers
        .filter(
          (identifier): identifier is NonNullable<OmnibarPatient['identifiers']>[number] =>
            isObject(identifier) && typeof identifier.identifier === 'string',
        )
        .map(({ identifier, typeUuid, typeName }) => ({
          identifier: plainText(identifier),
          typeUuid: textOrNothing(typeUuid),
          typeName: plainTextOrNothing(typeName),
        }))
    : undefined;
  return {
    uuid: patient.uuid,
    gender: textOrNothing(patient.gender),
    birthdate: textOrNothing(patient.birthdate),
    identifiers,
  };
}

function cleanResult(result: unknown): OmnibarResult | null {
  if (!isObject(result) || typeof result.id !== 'string' || typeof result.title !== 'string') {
    return null;
  }
  if (!isKnownTarget(result.target)) {
    return null;
  }
  const target = copyTarget(result.target);
  return {
    id: result.id,
    title: plainText(result.title),
    subtitle: plainTextOrNothing(result.subtitle),
    patient: cleanPatient(result.patient),
    target,
    // A dialog is an action, not a record, so it never stands in for a record's row in dedupe
    dedupeId: target.type === 'modal' ? undefined : textOrNothing(result.dedupeId),
  };
}

/**
 * A provider's report in the shape the bar draws, or null to ignore it. A provider is trusted code,
 * but a mistake in one must not break the bar outside its error boundary: a report without a text
 * query and heading, or whose results aren't a list, is ignored; a result without a text id and
 * title, or with a target the bar doesn't know, is dropped; only the first 200 results are read (the
 * cut to 50 shown comes after dedupe); an answer with no list of sources has none; and direction
 * controls are taken out of every text.
 */
export function cleanReport(report: unknown): OmnibarReport | null {
  if (!isObject(report) || typeof report.query !== 'string' || typeof report.title !== 'string') {
    return null;
  }
  const { results, answer, detail, completions } = report;
  if (results !== undefined && !Array.isArray(results)) {
    return null;
  }
  const query = report.query;
  return {
    query,
    status: report.status as OmnibarReport['status'],
    title: plainText(report.title),
    results: Array.isArray(results)
      ? results
          .slice(0, maxResultsRead)
          .map(cleanResult)
          .filter((result): result is OmnibarResult => result !== null)
      : undefined,
    answer: isObject(answer)
      ? {
          text: plainTextOrNothing(answer.text) ?? '',
          streaming: Boolean(answer.streaming),
          sources: Array.isArray(answer.sources)
            ? answer.sources
                .filter(
                  (source): source is OmnibarSource =>
                    isObject(source) &&
                    typeof source.label === 'string' &&
                    isKnownTarget(source.target) &&
                    // A source is a record the answer drew on. A dialog is an action, not a record.
                    source.target.type !== 'modal',
                )
                .map((source) => ({
                  label: plainText(source.label),
                  target: copyTarget(source.target) as OmnibarSource['target'],
                }))
            : [],
        }
      : undefined,
    detail:
      isObject(detail) && typeof detail.state === 'string'
        ? { state: detail.state as OmnibarReportDetail['state'], note: plainTextOrNothing(detail.note) }
        : undefined,
    completions: Array.isArray(completions)
      ? completions
          .slice(0, 20)
          .map((comp) => cleanCompletion(comp, query))
          .filter((comp): comp is OmnibarCompletion => comp !== null)
          .slice(0, 5)
      : undefined,
  };
}

/** C0 control characters (U+0000–U+001F) and DEL (U+007F). */
// \p{Cc} matches Unicode General Category Cc (control chars: C0 U+0000–U+001F, DEL U+007F, C1 U+0080–U+009F).
// Control characters: C0, DEL and C1. Any of them drops a completion.
const controlChars = /\p{Cc}/u;
// Invisible format characters, such as zero-width spaces and joiners: stripped from completions.
const completionText = (text: string) => plainText(text).replace(/\p{Cf}/gu, '');

/** Cap `text` to at most `length` Unicode characters, appending … if cut. */
function capTextTo(text: string, length: number): string {
  const chars = Array.from(text);
  return chars.length > length ? `${chars.slice(0, length - 1).join('')}…` : text;
}

/**
 * A single completion in the shape the bar can use, or null to drop it. Validates all rules
 * described in the contract: insert length, no control characters, replace within the query,
 * result doesn't start with "/" and differs from the query, label/detail plain one-line text.
 */
function cleanCompletion(completion: unknown, query: string): OmnibarCompletion | null {
  if (!isObject(completion)) return null;
  const { insert, replace, label, detail } = completion;

  if (typeof insert !== 'string') return null;
  const cleanInsert = completionText(insert);
  const insertChars = Array.from(cleanInsert);
  if (insertChars.length < 1 || insertChars.length > 120) return null;
  if (controlChars.test(cleanInsert)) return null;

  if (!Number.isInteger(replace) || (replace as number) < 0 || (replace as number) > query.length) return null;

  const resultText = query.slice(0, query.length - (replace as number)) + cleanInsert;
  if (resultText.startsWith('/')) return null;
  if (resultText === query) return null;

  if (label !== undefined) {
    if (typeof label !== 'string') return null;
    const cleanLabel = completionText(label);
    if (controlChars.test(cleanLabel)) return null;
  }
  if (detail !== undefined) {
    if (typeof detail !== 'string') return null;
    const cleanDetail = completionText(detail);
    if (controlChars.test(cleanDetail)) return null;
  }

  return {
    insert: cleanInsert,
    replace: replace as number,
    label: label !== undefined ? capTextTo(completionText(label as string), 200) : undefined,
    detail: detail !== undefined ? capTextTo(completionText(detail as string), 200) : undefined,
  };
}

/** A failed or unavailable group shows only its heading and one line, so its results are dropped. */
export function isCollapsed(report: OmnibarReport): boolean {
  return report.detail?.state === 'failed' || report.detail?.state === 'unavailable';
}

/** A report without its targets, which are what can hold props that can't be written out. */
const withoutTargets = (report: OmnibarReport) => ({
  ...report,
  results: report.results?.map(({ target, ...rest }) => rest),
  answer: report.answer && { ...report.answer, sources: report.answer.sources.map(({ label }) => label) },
});

/**
 * True when two cleaned reports draw the same: query, status, heading, detail, and every result's id,
 * text, record and target, or the answer, whatever order their keys are in. When the targets can't
 * be compared, such as for circular props, the rest of the report decides, and when nothing can be,
 * the stored report stays. Either way such a provider can't keep the bar re-rendering.
 */
function sameReport(stored: OmnibarReport | undefined, report: OmnibarReport): boolean {
  if (!stored) {
    return false;
  }
  try {
    return canonicalJson(stored) === canonicalJson(report);
  } catch {
    try {
      return canonicalJson(withoutTargets(stored)) === canonicalJson(withoutTargets(report));
    } catch {
      return true;
    }
  }
}

/**
 * Among providers that share a dedupe key, shows each record (`dedupeId`) once. Groups must already
 * be in rank order (lane, then order). The copy kept is the first that may take the default
 * highlight; failing that, the first that at least stays on the chart's patient; failing that, the
 * first of all. So a row a chart never highlights, which could point anywhere, can't push out the
 * chart's own row by ranking above it. A group left with nothing is dropped too.
 */
function dropCopies(
  groups: Array<ProviderGroup>,
  namesOtherPatient: (result: OmnibarResult) => boolean,
): Array<ProviderGroup> {
  const preference = (group: ProviderGroup, result: OmnibarResult) =>
    namesOtherPatient(result) ? 2 : group.neverDefault ? 1 : 0;
  const keeper = new Map<string, { result: OmnibarResult; preference: number }>();
  for (const group of groups) {
    for (const result of (group.dedupeKey && group.results) || []) {
      const record = result.dedupeId && `${group.dedupeKey}\n${result.dedupeId}`;
      if (!record) {
        continue;
      }
      const kept = keeper.get(record);
      const rank = preference(group, result);
      if (!kept || rank < kept.preference) {
        keeper.set(record, { result, preference: rank });
      }
    }
  }
  return groups.flatMap((group) => {
    if (!group.dedupeKey || !group.results?.length) {
      return [group];
    }
    const results = group.results.filter(
      (result) => !result.dedupeId || keeper.get(`${group.dedupeKey}\n${result.dedupeId}`)?.result === result,
    );
    if (!results.length) {
      return [];
    }
    return [results.length === group.results.length ? group : { ...group, results }];
  });
}

/**
 * True when a result names no patient outside `uuids` (lower case), by its target or its patient, and
 * its target can be read.
 */
function namesNoOneBut(result: OmnibarResult, uuids: Array<string>): boolean {
  const named = patientsNamedBy(result.target);
  return (
    named !== null &&
    [...named, ...(result.patient ? [result.patient.uuid] : [])].every((uuid) => uuids.includes(uuid.toLowerCase()))
  );
}

/**
 * The patient row the group with `defaultsToSolePatient` may make the default: the only patient row
 * of a group that has finished searching, holding exactly the query or an ID-shaped word of it (in
 * any case), and
 * linking on this site to that patient and no one else. None while any other row on screen names
 * someone besides that patient and the chart's, so Enter never picks between two people. Rows that
 * aren't a patient, such as "All patient results", don't count.
 */
function scannedPatientRow(
  groups: Array<ProviderGroup>,
  query: string,
  chartPatientUuid: string | undefined,
): OmnibarResult | undefined {
  const group = groups.find((candidate) => candidate.defaultsToSolePatient);
  const patients = group?.status === 'ready' ? (group.results ?? []).filter((result) => result.patient) : [];
  if (patients.length !== 1) {
    return undefined;
  }
  const [row] = patients;
  const typed = [query, ...query.split(/\s+/).filter(looksLikeIdentifier)]
    .map((text) => text.trim().toLowerCase())
    .filter(Boolean);
  const holdsTyped = row.patient.identifiers?.some(({ identifier }) => typed.includes(identifier.trim().toLowerCase()));
  const patient = row.patient.uuid.toLowerCase();
  const vouchedFor = [patient, chartPatientUuid?.toLowerCase()].filter(Boolean);
  const others = groups.flatMap((candidate) => candidate.results ?? []).filter((result) => result !== row);
  return holdsTyped &&
    row.target.type === 'navigate' &&
    leadsOnThisSite(row.target.to) &&
    patientsNamedBy(row.target)?.length &&
    namesNoOneBut(row, [patient]) &&
    others.every((result) => namesNoOneBut(result, vouchedFor))
    ? row
    : undefined;
}

/**
 * Collects reports from providers for the current query. A report for any other query is dropped,
 * so a slow response to "cd" can never overwrite results for "cd4".
 *
 * Each mount of a provider also reports through its own function, tied to a generation. A change of
 * `contextKey` (chart, scope, or the bar closing and opening) starts a new generation for every
 * provider, and a provider that leaves starts one for itself, so a mount that is gone reports into
 * nothing, even from a timer or fetch it never cancelled and for the same query. Generations move on
 * during render, before the providers are handed their new `report`.
 */
export function useResultCollector(
  query: string,
  providerInfo: Record<string, ProviderInfo>,
  contextKey = '',
  /** The chart's patient, in patient scope only. A result that names another one is never the default. */
  chartPatientUuid?: string,
  /**
   * The chart open on the page, whatever the bar's scope. A dialog draws over it, so dialog rows are
   * judged against it, and aren't drawn at all when no chart is open, since they couldn't open.
   */
  pageChartPatientUuid?: string,
) {
  const [reports, setReports] = useState<Record<string, OmnibarReport>>({});
  const queryRef = useRef(query);
  queryRef.current = query;

  const generations = useRef({
    contextKey,
    context: 0,
    mounted: new Set(Object.keys(providerInfo)),
    left: new Map<string, number>(),
  });
  const live = generations.current;
  if (live.contextKey !== contextKey) {
    live.contextKey = contextKey;
    live.context += 1;
  }
  for (const providerId of live.mounted) {
    if (!providerInfo[providerId]) {
      live.left.set(providerId, (live.left.get(providerId) ?? 0) + 1);
    }
  }
  live.mounted = new Set(Object.keys(providerInfo));

  const reporters = useRef(new Map<string, { generation: string; reporter: (report: OmnibarReport) => void }>());
  const getReporter = useCallback((providerId: string) => {
    const generationOf = () => `${generations.current.context}:${generations.current.left.get(providerId) ?? 0}`;
    const generation = generationOf();
    const cached = reporters.current.get(providerId);
    if (cached?.generation === generation) {
      return cached.reporter;
    }
    const reporter = (sent: OmnibarReport) => {
      const report = cleanReport(sent);
      if (!report || generationOf() !== generation || report.query !== queryRef.current) {
        return;
      }
      // A report equal to the one stored changes nothing, so a provider that reports on every render
      // doesn't re-render the bar, and itself, forever.
      setReports((previous) =>
        sameReport(previous[providerId], report) ? previous : { ...previous, [providerId]: report },
      );
    };
    reporters.current.set(providerId, { generation, reporter });
    return reporter;
  }, []);

  const clear = useCallback(() => setReports({}), []);

  const groups = useMemo<Array<ProviderGroup>>(
    () =>
      Object.entries(reports)
        .filter(([providerId, report]) => report.query === query && providerInfo[providerId])
        .map(([providerId, report]) => ({
          ...report,
          results: isCollapsed(report)
            ? []
            : report.results?.filter((result) => result.target.type !== 'modal' || Boolean(pageChartPatientUuid)),
          providerId,
          ...providerInfo[providerId],
        }))
        .sort((a, b) => laneRank[a.lane] - laneRank[b.lane] || a.order - b.order),
    [reports, query, providerInfo, pageChartPatientUuid],
  );

  // A dialog row is judged against the chart on the page, as opening it is; any other row against the
  // scope's chart
  const namesOtherPatient = useCallback(
    (result: OmnibarResult) =>
      result.target.type === 'modal'
        ? !pageChartPatientUuid || targetNamesOtherPatient(result.target, pageChartPatientUuid)
        : Boolean(chartPatientUuid) && targetNamesOtherPatient(result.target, chartPatientUuid),
    [chartPatientUuid, pageChartPatientUuid],
  );
  // Dedupe picks its keepers from every row read, so a chart's own copy past the first 50 still keeps
  // its record from another provider. Only then is each group cut to the 50 it shows. An idle group
  // isn't drawn, so its rows can't be highlighted or opened either.
  const listGroups = useMemo(
    () =>
      dropCopies(
        groups.filter((group) => group.lane !== 'answer' && group.status !== 'idle'),
        namesOtherPatient,
      ).map((group) =>
        (group.results?.length ?? 0) > maxResultsPerGroup
          ? { ...group, results: group.results.slice(0, maxResultsPerGroup) }
          : group,
      ),
    [groups, namesOtherPatient],
  );
  const answerGroups = useMemo(
    () => groups.filter((group) => group.lane === 'answer' && group.status !== 'idle'),
    [groups],
  );

  const selectable = useMemo<Array<SelectableResult>>(() => {
    const scanned = scannedPatientRow(listGroups, query, chartPatientUuid);
    return listGroups.flatMap((group) =>
      (group.results ?? []).map((result) => ({
        ...result,
        providerId: group.providerId,
        key: `${group.providerId}:${result.id}`,
        mayBeDefault: result === scanned || (!group.neverDefault && !namesOtherPatient(result)),
        namesOtherPatient: namesOtherPatient(result),
      })),
    );
  }, [listGroups, query, chartPatientUuid, namesOtherPatient]);

  // The record-lane providers that may take the default and haven't answered this query yet: no
  // report for it, `loading` with nothing to show, or still indexing (`projecting`) with nothing to
  // show and no note. A provider adds the note once it has stopped re-checking, so that one has
  // answered. Read before dedupe, which drops a group left empty.
  const unanswered = useMemo<Array<UnansweredProvider>>(
    () =>
      Object.entries(providerInfo).flatMap<UnansweredProvider>(([providerId, info]) => {
        if (info.lane !== 'record' || info.neverDefault) {
          return [];
        }
        const report = reports[providerId];
        if (!report || report.query !== query) {
          return [{ ...info, providerId, indexing: false }];
        }
        if (report.results?.length) {
          return [];
        }
        if (report.status === 'loading') {
          return [{ ...info, providerId, indexing: false }];
        }
        if (report.detail?.state === 'projecting' && !report.detail.note) {
          return [{ ...info, providerId, indexing: true }];
        }
        return [];
      }),
    [reports, query, providerInfo],
  );

  // Completions from the first ranked provider that reports any for the current query.
  const firstCompletions = useMemo<Array<OmnibarCompletion>>(
    () => groups.find((group) => group.completions?.length)?.completions ?? [],
    [groups],
  );

  return { getReporter, clear, listGroups, answerGroups, selectable, unanswered, firstCompletions };
}

export function getProviderOrder(
  meta: { order?: number; patientScopeOrder?: number } | undefined,
  scope: OmnibarScope,
): number {
  const base = meta?.order ?? 100;
  return scope === 'patient' ? (meta?.patientScopeOrder ?? base) : base;
}

const providersOnOtherContracts = new Set<string>();

/**
 * True when an extension's meta declares the scope. The meta comes from another app's routes.json
 * unchecked, so `scopes` that isn't a list declares none, rather than throwing for the whole omnibar.
 */
export function declaresScope(meta: { scopes?: unknown } | undefined, scope: OmnibarScope): boolean {
  return Array.isArray(meta?.scopes) && meta.scopes.includes(scope);
}

/**
 * True when this host speaks the contract the provider was built against: a whole number from 1 to
 * the version this host speaks, missing meaning 1. Any other provider is never mounted, and the
 * console names it once per page load. Only the extension name and the version this host speaks are
 * logged, never the provider's value or anything typed.
 */
export function speaksContractOf(extensionName: string, meta: Pick<OmnibarProviderMeta, 'contract'>): boolean {
  const contract: unknown = meta.contract ?? 1;
  if (Number.isInteger(contract) && (contract as number) >= 1 && (contract as number) <= OMNIBAR_CONTRACT_VERSION) {
    return true;
  }
  if (!providersOnOtherContracts.has(extensionName)) {
    providersOnOtherContracts.add(extensionName);
    console.warn(
      `Omnibar provider ${extensionName} was not mounted: its contract isn't one this omnibar speaks (${OMNIBAR_CONTRACT_VERSION})`,
    );
  }
  return false;
}

/**
 * The patients a target names. A link names one by an id (a UUID, or its 32 hex digits) in the
 * `/patient/<id>/` position of its path, each segment decoded as the router decodes it, or after
 * `patient/` in its query string or hash. A workspace or a modal names one by a string `patientUuid`
 * in any of its props, decoded the same way; any other `patientUuid`, such as an array, names no one.
 * Null for a link that can't be read, that still holds a `${` placeholder after interpolation, or that
 * navigate() would act on as a different path: it names no one this host can vouch for.
 */
function patientsNamedBy(target: OmnibarTarget): Array<string> | null {
  if (target.type === 'navigate') {
    try {
      if (interpolateUrl(target.to).includes('${')) {
        return null;
      }
    } catch {
      return null;
    }
    const link = readLink(target.to);
    if (!link || pathOf(link.acted) !== pathOf(link.url)) {
      return null;
    }
    return [...patientIdsInPath(link.url.pathname), ...patientIdsInText(link.url.search + link.url.hash)];
  }
  const bags =
    target.type === 'modal' ? [target.modalProps] : [target.workspaceProps, target.windowProps, target.groupProps];
  return bags
    .map((props) => (props as { patientUuid?: unknown } | undefined)?.patientUuid)
    .filter((uuid): uuid is string => typeof uuid === 'string')
    .map(decodeSegment);
}

/**
 * True when the target names a patient other than the chart's, or can't be read. A dialog draws over
 * the chart without saying whose it is, so one that names no patient counts as another patient's.
 */
export function targetNamesOtherPatient(target: OmnibarTarget, chartPatientUuid: string): boolean {
  const named = patientsNamedBy(target);
  if (named === null || (target.type === 'modal' && named.length === 0)) {
    return true;
  }
  return named.some((uuid) => uuid.toLowerCase() !== chartPatientUuid.toLowerCase());
}

const isOnThisSite = (url: URL) => url.origin === window.location.origin && !url.username && !url.password;

const pathOf = (url: URL) => url.pathname + url.search + url.hash;

/**
 * A link as this host reads it, and as navigate() will act on it: navigate() interpolates the path
 * again and cuts the first copy of this site's origin out of it, so /<origin>//host leaves the site
 * and /patient<origin>/<id>/chart opens that patient's chart. Null for a link that can't be read.
 */
function readLink(to: string): { url: URL; acted: URL } | null {
  try {
    const url = new URL(interpolateUrl(to), window.location.href);
    const acted = new URL(interpolateUrl(pathOf(url)).replace(window.location.origin, ''), window.location.origin);
    return { url, acted };
  } catch {
    return null;
  }
}

/** True when a link stays on this site, as read and as navigate() acts on it. False for one that can't be read. */
function leadsOnThisSite(to: string): boolean {
  const link = readLink(to);
  return Boolean(link) && isOnThisSite(link.url) && isOnThisSite(link.acted);
}

/**
 * The only place a result turns into an action. Resolves false when it refuses: a link off this site
 * or that can't be read, or a workspace launch whose required group is no longer open for that
 * patient, or whose workspace, window or group props name another patient than that group's or,
 * inside a chart, the chart's, or a modal opened off a chart or whose props don't name the chart's
 * patient. True otherwise. A workspace launch that fails rejects. A modal whose name isn't registered
 * still resolves true: the framework reports that itself, in its own error toast.
 */
export async function executeTarget(
  target: OmnibarTarget,
  /**
   * The chart's patient. For a workspace, pass it in patient scope only. For a modal, pass the chart
   * open on the page whatever the bar's scope, since the dialog draws over that chart.
   */
  chartPatientUuid?: string,
): Promise<boolean> {
  switch (target.type) {
    case 'navigate': {
      // A result only moves the user around this site. Another origin, however the URL spells it
      // (//host, \\host, https:\\host), is somewhere a provider could send a clinician unseen, and a
      // javascript: or data: URL has no origin at all. The string navigate() will act on is checked as
      // well (see readLink). A link that can't be read is refused the same way.
      const link = readLink(target.to);
      if (!link || !isOnThisSite(link.url) || !isOnThisSite(link.acted)) {
        return false;
      }
      navigate({ to: pathOf(link.url) });
      return true;
    }
    case 'workspace': {
      // The group check vouches for one patient and the chart for another, so props that name anyone
      // else are refused, whichever of the three bags names them.
      const required = target.requiresOpenGroup;
      const vouchedFor = [required?.patientUuid, chartPatientUuid].filter(
        (uuid): uuid is string => typeof uuid === 'string',
      );
      if (
        (required &&
          !workspaceGroupIsOpen(getWorkspace2Store().getState(), required.workspaceName, required.patientUuid)) ||
        vouchedFor.some((uuid) => targetNamesOtherPatient(target, uuid))
      ) {
        return false;
      }
      await launchWorkspace2(
        target.workspaceName,
        target.workspaceProps ?? null,
        target.windowProps ?? null,
        target.groupProps ?? null,
      );
      return true;
    }
    case 'modal': {
      // A dialog opens only over a chart, and only when its props name that chart's patient
      if (!chartPatientUuid || targetNamesOtherPatient(target, chartPatientUuid)) {
        return false;
      }
      const dispose = showModal(target.modalName, { ...target.modalProps, closeModal: () => dispose() });
      return true;
    }
  }
}

export function announceSelection(detail: OmnibarSelectedDetail) {
  window.dispatchEvent(new CustomEvent<OmnibarSelectedDetail>(OMNIBAR_SELECTED_EVENT, { detail }));
}

function isTypingInField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/**
 * Ctrl/Cmd+K opens the bar for plain text and "/" opens it for a slash command, unless the user is
 * typing in some other field, where Ctrl/Cmd+K often means "insert link". "/" in the bar's own field
 * is typed as usual. A keystroke already handled elsewhere is left alone, which also means that when
 * two omnibars are mounted only the first one responds.
 */
export function useOmnibarShortcut(
  onTrigger: (kind: 'text' | 'command') => void,
  ownInput: RefObject<HTMLInputElement>,
) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) {
        return;
      }
      const inOtherField = event.target !== ownInput.current && isTypingInField(event.target);
      const isModK = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !inOtherField;
      const isSlash = event.key === '/' && !event.metaKey && !event.ctrlKey && !isTypingInField(event.target);
      if (isModK || isSlash) {
        event.preventDefault();
        onTrigger(isSlash ? 'command' : 'text');
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onTrigger, ownInput]);
}
