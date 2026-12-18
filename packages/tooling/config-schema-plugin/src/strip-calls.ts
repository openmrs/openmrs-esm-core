import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseSync } from '@swc/core';
import MagicString from 'magic-string';

/**
 * Rewrites a module's runtime schema declarations into assertions that the schema shipped in the
 * routes registry instead.
 *
 * `defineConfigSchema(moduleName, configSchema)` becomes `requireStaticConfigSchema(moduleName)`,
 * which drops the only reference to the schema so the bundler can shake it out.
 *
 * Replaced rather than deleted so that a registry entry missing its schema fails loudly. Keeping the
 * first argument means the runtime checks whichever module it names, so the analysis here only has
 * to be safe, never complete.
 *
 * A module's own declaration is recognised by its name: a string literal, or a constant declared in
 * the same file or exported from a file it imports with a relative path.
 *
 * Only unambiguous calls are rewritten. Anything else keeps declaring its schema at runtime, where
 * the config system prefers the registry's copy.
 */

/** The framework specifiers a module may import the schema functions from. */
const frameworkSpecifiers = ['@openmrs/esm-framework', '@openmrs/esm-framework/src/internal'];

const markers = {
  defineConfigSchema: 'requireStaticConfigSchema',
  defineExtensionConfigSchema: 'requireStaticExtensionConfigSchema',
} as const;

type StrippableName = keyof typeof markers;

export interface StripPlan {
  /** The module's own package name, the only one whose schema this may assume responsibility for. */
  moduleName: string;
  /** The module names extraction recorded a schema for, the module's own and any other. */
  declaredModuleNames: Array<string>;
  /** The extension names extraction recorded a schema for. */
  extensionNames: Array<string>;
}

export interface StripResult {
  code: string;
  map?: string;
  /** What was rewritten, for reporting. Empty when the source was left alone. */
  stripped: Array<string>;
  /** Other files read to resolve a module name, which the result depends on. */
  dependencies: Array<string>;
}

export function stripSchemaCalls(source: string, fileName: string, plan: StripPlan): StripResult {
  const program = parse(source, fileName);
  const dependencies: Array<string> = [];

  const base = program.span.start + 1;
  const characterAt = byteOffsetMapper(source);
  const at = (span: { start: number; end: number }) => ({
    start: characterAt(span.start - base),
    end: characterAt(span.end - base),
  });

  const bindings = findFrameworkBindings(program);

  if (bindings.size === 0) {
    return { code: source, stripped: [], dependencies };
  }

  const references = countReferences(program, new Set(bindings.keys()));
  const calls = findCallStatements(program, bindings, findFrameworkImports(program));

  for (const call of calls) {
    if (call.literalName === undefined && call.identifierName !== undefined) {
      call.resolvedName = resolveStringConstant(program, call.identifierName, fileName, dependencies);
    }
  }

  // A binding used as anything other than the callee of a bare call statement may be passed
  // somewhere this cannot see, so nothing about it can be proven and none of its calls are touched.
  const usable = new Set(
    Array.from(bindings.keys()).filter(
      (local) => references.get(local) === calls.filter((call) => call.local === local).length,
    ),
  );

  const strippable = calls.filter(
    (call) => usable.has(call.local) && call.droppedArgumentsArePure && isProvable(call, plan),
  );

  if (strippable.length === 0) {
    return { code: source, stripped: [], dependencies };
  }

  const edited = new MagicString(source);
  const needed = new Map<string, Set<StrippableName>>();

  for (const call of strippable) {
    const callee = at(call.callee);
    const argumentEnd = at(call.firstArgument).end;
    // The call expression's end is just past its closing parenthesis, so stopping one short of it
    // keeps the parenthesis and takes only the arguments in between.
    const closingParenthesis = at(call.callExpression).end - 1;

    edited.overwrite(callee.start, callee.end, localMarkerName(call.imported));
    // Everything after the first argument goes, which is what drops the reference to the schema.
    edited.remove(argumentEnd, closingParenthesis);

    if (!needed.has(call.source)) {
      needed.set(call.source, new Set());
    }

    needed.get(call.source)!.add(call.imported);
  }

  for (const [importSource, names] of needed) {
    const specifiers = Array.from(names, (name) => `${markers[name]} as ${localMarkerName(name)}`).join(', ');
    edited.prepend(`import { ${specifiers} } from ${JSON.stringify(importSource)};\n`);
  }

  return {
    code: edited.toString(),
    map: edited.generateMap({ source: fileName, includeContent: true, hires: true }).toString(),
    stripped: strippable.map((call) => call.description),
    dependencies,
  };
}

/**
 * Parses a module. The leading `;` anchors the program span to offset 0: swc's offsets keep climbing
 * across parses and a program's span starts at its first token, so leading comments would otherwise
 * shift them.
 */
function parse(source: string, fileName: string): any {
  const jsx = fileName.endsWith('.tsx') || fileName.endsWith('.jsx');

  return parseSync(
    ';' + source,
    /\.tsx?$/.test(fileName)
      ? { syntax: 'typescript', tsx: jsx, target: 'es2022' }
      : { syntax: 'ecmascript', jsx, target: 'es2022' },
  );
}

/** Endings a relative import may leave off. */
const importExtensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js'];

/**
 * The string a name holds, when it is a top-level `const` of this file or is imported by name from a
 * relative file that exports it as one. `undefined` for anything else, including a name redeclared in
 * some inner scope, where the call might mean the inner one.
 */
function resolveStringConstant(
  program: any,
  name: string,
  fileName: string,
  dependencies: Array<string>,
): string | undefined {
  const declarations = countDeclarations(program, name);
  const local = findExportedOrLocalConstant(program.body, name, false);

  if (local !== undefined) {
    return declarations === 1 ? local : undefined;
  }

  if (declarations !== 0) {
    return undefined;
  }

  for (const item of program.body) {
    if (item.type !== 'ImportDeclaration' || item.typeOnly || !item.source.value.startsWith('.')) {
      continue;
    }

    const specifier = item.specifiers.find(
      (candidate: any) => candidate.type === 'ImportSpecifier' && candidate.local.value === name,
    );

    if (!specifier) {
      continue;
    }

    const base = resolve(dirname(fileName), item.source.value);
    // Which of several candidates the bundler picks depends on its `resolve.extensions`, so an import
    // that more than one file could satisfy is not resolved.
    const candidates = isFile(base)
      ? [base]
      : importExtensions.map((extension) => base + extension).filter((candidate) => isFile(candidate));

    if (candidates.length !== 1) {
      return undefined;
    }

    const [path] = candidates;

    dependencies.push(path);

    try {
      const imported = parse(readFileSync(path, 'utf8'), path);
      return findExportedOrLocalConstant(imported.body, specifier.imported?.value ?? name, true);
    } catch {
      return undefined;
    }
  }

  return undefined;
}

function isFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

/** Finds `export const name = '...'` among top-level statements, or also `const name = '...'` if not `exported`. */
function findExportedOrLocalConstant(body: Array<any>, name: string, exported: boolean): string | undefined {
  for (const item of body) {
    const declaration = item.type === 'ExportDeclaration' ? item.declaration : exported ? undefined : item;

    // An ambient `declare const` describes a global rather than holding a value.
    if (declaration?.type !== 'VariableDeclaration' || declaration.kind !== 'const' || declaration.declare) {
      continue;
    }

    for (const declarator of declaration.declarations) {
      if (declarator.id?.type === 'Identifier' && declarator.id.value === name) {
        return declarator.init?.type === 'StringLiteral' ? declarator.init.value : undefined;
      }
    }
  }

  return undefined;
}

/** Counts the places a name is declared, at any depth: variables, parameters, functions, classes. */
function countDeclarations(program: any, name: string): number {
  let count = 0;
  const countPattern = (pattern: any) =>
    walk(
      pattern,
      (node: any) => {
        if (node.type === 'Identifier' && node.value === name) {
          count++;
        }
      },
      isTypeOnly,
    );

  walk(
    program,
    (node: any) => {
      switch (node.type) {
        case 'VariableDeclarator':
          countPattern(node.id);
          break;
        case 'FunctionDeclaration':
        case 'FunctionExpression':
        case 'ClassDeclaration':
        case 'ClassExpression':
          if (node.identifier?.value === name) {
            count++;
          }
          break;
        case 'TsEnumDeclaration':
          if (node.id?.value === name) {
            count++;
          }
          break;
        // A class method keeps its parameters on an untyped `function` object, and a setter has one
        // `param`, so parameters are counted where they are declared rather than through `params`.
        // `Param` or `Parameter`, depending on the swc version.
        case 'Param':
        case 'Parameter':
          countPattern(node.pat);
          break;
        case 'CatchClause':
        case 'SetterProperty':
          countPattern(node.param);
          break;
        default:
          break;
      }

      if (Array.isArray(node.params)) {
        countPattern(node.params);
      }
    },
    isTypeOnly,
  );

  return count;
}

/**
 * Builds a lookup from a UTF-8 byte offset into `source` to the string index of the same position.
 *
 * swc reports spans as byte offsets, while `MagicString` indexes UTF-16 code units. They differ as
 * soon as the source has any non-ASCII character, which would silently corrupt every later edit.
 */
function byteOffsetMapper(source: string): (byteOffset: number) => number {
  const byteLength = Buffer.byteLength(source, 'utf8');

  if (byteLength === source.length) {
    return (byteOffset) => byteOffset;
  }

  const characterAtByte = new Int32Array(byteLength + 1);
  let byte = 0;

  for (let index = 0; index < source.length;) {
    // A lone surrogate has no encoding of its own and is written as the replacement character,
    // which is three bytes, so measuring the code point gives the right width for it too.
    const codePoint = source.codePointAt(index)!;
    const width = codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;

    characterAtByte.fill(index, byte, byte + width);
    byte += width;
    index += codePoint > 0xffff ? 2 : 1;
  }

  characterAtByte[byteLength] = source.length;

  return (byteOffset) => characterAtByte[byteOffset] ?? source.length;
}

/** The local name a marker is imported under, prefixed so it cannot collide with the module's own. */
function localMarkerName(name: StrippableName): string {
  return `__openmrs_${markers[name]}`;
}

interface SchemaCall {
  /** The name the module imported, before any aliasing. */
  imported: StrippableName;
  /** The name it is referred to by in this file. */
  local: string;
  /** Which framework specifier it came from, so the marker is imported from the same place. */
  source: string;
  callee: Span;
  firstArgument: Span;
  /** The call itself, whose end is just past its closing parenthesis. */
  callExpression: Span;
  /** The extension name, when the first argument is a string literal. */
  literalName?: string;
  /** The name of the variable the first argument reads, when it is one. */
  identifierName?: string;
  /** What that variable holds, when it can be read statically. */
  resolvedName?: string;
  /** Whether the arguments the rewrite drops can be left unevaluated without changing behaviour. */
  droppedArgumentsArePure: boolean;
  description: string;
}

interface Span {
  start: number;
  end: number;
}

function findFrameworkBindings(program: any): Map<string, { imported: StrippableName; source: string }> {
  const bindings = new Map<string, { imported: StrippableName; source: string }>();

  for (const item of program.body) {
    if (item.type !== 'ImportDeclaration' || !frameworkSpecifiers.includes(item.source.value)) {
      continue;
    }

    for (const specifier of item.specifiers) {
      if (specifier.type !== 'ImportSpecifier') {
        continue;
      }

      const imported = (specifier.imported?.value ?? specifier.local.value) as string;

      if (Object.hasOwn(markers, imported)) {
        bindings.set(specifier.local.value, { imported: imported as StrippableName, source: item.source.value });
      }
    }
  }

  return bindings;
}

/** Counts every mention of the given names anywhere in the program, callee positions included. */
function countReferences(node: unknown, names: Set<string>): Map<string, number> {
  const counts = new Map<string, number>();

  walk(node, (current: any) => {
    if (current.type === 'Identifier' && names.has(current.value)) {
      counts.set(current.value, (counts.get(current.value) ?? 0) + 1);
    }
  });

  // The import specifier itself is a mention that is not a use.
  for (const name of names) {
    counts.set(name, (counts.get(name) ?? 0) - 1);
  }

  return counts;
}

/** Finds the calls that are bare statements whose callee is one of the bindings and nothing else. */
function findCallStatements(
  program: unknown,
  bindings: Map<string, { imported: StrippableName; source: string }>,
  frameworkImports: Set<string>,
) {
  const calls: Array<SchemaCall> = [];

  walk(program, (node: any) => {
    if (node.type !== 'ExpressionStatement' || node.expression?.type !== 'CallExpression') {
      return;
    }

    const call = node.expression;
    const binding = call.callee?.type === 'Identifier' ? bindings.get(call.callee.value) : undefined;

    if (!binding) {
      return;
    }

    const first = call.arguments?.[0];

    // A spread as the first argument hides what is being configured, so there is nothing to keep.
    if (!first || first.spread || !first.expression) {
      return;
    }

    const literalName = first.expression.type === 'StringLiteral' ? (first.expression.value as string) : undefined;

    calls.push({
      imported: binding.imported,
      local: call.callee.value,
      source: binding.source,
      callee: call.callee.span,
      firstArgument: first.expression.span,
      callExpression: call.span,
      literalName,
      identifierName: first.expression.type === 'Identifier' ? (first.expression.value as string) : undefined,
      droppedArgumentsArePure: call.arguments
        .slice(1)
        .every((argument: any) => !argument.spread && isFreeOfSideEffects(argument.expression, frameworkImports)),
      description: `${binding.imported}(${literalName !== undefined ? `'${literalName}'` : '...'})`,
    });
  });

  return calls;
}

/**
 * Whether a call names one of the schemas extraction recorded. Extension schemas are matched by their
 * string-literal name; a module's own schema by a literal or a constant that holds its name.
 */
function isProvable(call: SchemaCall, plan: StripPlan): boolean {
  if (call.imported === 'defineExtensionConfigSchema') {
    return call.literalName !== undefined && plan.extensionNames.includes(call.literalName);
  }

  const name = call.literalName ?? call.resolvedName;

  return name === plan.moduleName && plan.declaredModuleNames.includes(plan.moduleName);
}

/** Node types whose evaluation can run code or change state. */
const sideEffectTypes = new Set([
  'AssignmentExpression',
  'AwaitExpression',
  'CallExpression',
  'ClassExpression',
  'NewExpression',
  'OptionalChainingCall',
  'SpreadElement',
  'TaggedTemplateExpression',
  'UpdateExpression',
  'YieldExpression',
]);

/** The local names of everything imported from the framework that no other declaration in the file shadows. */
function findFrameworkImports(program: any): Set<string> {
  const names = new Set<string>();

  for (const item of program.body) {
    if (item.type === 'ImportDeclaration' && frameworkSpecifiers.includes(item.source.value)) {
      for (const specifier of item.specifiers) {
        if (countDeclarations(program, specifier.local.value) === 0) {
          names.add(specifier.local.value);
        }
      }
    }
  }

  return names;
}

/** Whether a callee is a framework import or a member of one, such as `validators.oneOf`. */
function isFrameworkCallee(callee: any, frameworkImports: Set<string>): boolean {
  let root = callee;

  while (root?.type === 'MemberExpression') {
    // `validators[track()]` evaluates its key, which may do anything.
    if (root.property?.type === 'Computed') {
      return false;
    }

    root = root.object;
  }

  return root?.type === 'Identifier' && frameworkImports.has(root.value);
}

/**
 * Whether evaluating an expression is free of side effects. A function written in it is created but
 * not run, so its body does not count. Calls into the framework are taken to be free of them, since
 * what a schema calls there is a validator factory such as `validators.oneOf`.
 */
function isFreeOfSideEffects(node: unknown, frameworkImports: Set<string>): boolean {
  if (!node || typeof node !== 'object') {
    return true;
  }

  if (Array.isArray(node)) {
    return node.every((child) => isFreeOfSideEffects(child, frameworkImports));
  }

  const current = node as Record<string, any>;

  if (current.type === 'ArrowFunctionExpression' || current.type === 'FunctionExpression') {
    return true;
  }

  if (current.type === 'CallExpression' && isFrameworkCallee(current.callee, frameworkImports)) {
    return current.arguments.every(
      (argument: any) => !argument.spread && isFreeOfSideEffects(argument.expression, frameworkImports),
    );
  }

  if (
    sideEffectTypes.has(current.type) ||
    (current.type === 'UnaryExpression' && current.operator === 'delete') ||
    // An object or array literal's spread is `spread` on its element rather than a SpreadElement.
    (current.spread !== undefined && current.spread !== null)
  ) {
    return false;
  }

  return Object.entries(current).every(
    ([key, value]) => key === 'span' || isFreeOfSideEffects(value, frameworkImports),
  );
}

/** Visits every node of an swc AST, which has no shared shape to key off. */
function walk(node: unknown, visit: (node: any) => void, skip?: (key: string, value: any) => boolean): void {
  if (!node || typeof node !== 'object') {
    return;
  }

  if (Array.isArray(node)) {
    for (const item of node) {
      if (!skip?.('', item)) {
        walk(item, visit, skip);
      }
    }

    return;
  }

  if (typeof (node as any).type === 'string') {
    visit(node);
  }

  for (const [key, value] of Object.entries(node)) {
    if (key !== 'span' && !skip?.(key, value)) {
      walk(value, visit, skip);
    }
  }
}

/** TypeScript syntax that only describes types, where a name declares nothing at runtime. */
const typeOnlyKeys = new Set([
  'typeAnnotation',
  'typeParams',
  'typeParameters',
  'returnType',
  'superTypeParams',
  'implements',
]);
const typeOnlyNodes = new Set(['TsInterfaceDeclaration', 'TsTypeAliasDeclaration']);
const isTypeOnly = (key: string, value: any) => typeOnlyKeys.has(key) || typeOnlyNodes.has(value?.type);
