import { parseSync } from '@swc/core';

/**
 * Finds the names a function body reads from outside itself.
 *
 * A validator written inline in a schema is copied into the module's `./config-validators` entry
 * point, so it must be self-contained: one that reads a module constant would throw
 * `ReferenceError` when it runs. The copy is refused unless this finds nothing.
 *
 * Scopes are not modelled, so a name declared in an inner scope and read in an outer one is missed:
 * `a.length < limit && a.every((b) => { const limit = ...; })` reads as fully bound. A validator
 * that shadows its own names should be a named export instead.
 *
 * Property names, member names and labels are excluded explicitly, because a false positive names
 * an identifier the author can do nothing about.
 */

/**
 * Globals a transposed function may use: the language's and the browser's. An allowlist rather than
 * the build's `globalThis`, which would admit Node-only globals.
 */
const allowedGlobals = new Set([
  'AbortController',
  'AggregateError',
  'Array',
  'ArrayBuffer',
  'Atomics',
  'BigInt',
  'BigInt64Array',
  'BigUint64Array',
  'Blob',
  'Boolean',
  'DataView',
  'Date',
  'Error',
  'EvalError',
  'Float32Array',
  'Float64Array',
  'FormData',
  'Function',
  'Headers',
  'Infinity',
  'Int16Array',
  'Int32Array',
  'Int8Array',
  'Intl',
  'JSON',
  'Map',
  'Math',
  'NaN',
  'Number',
  'Object',
  'Promise',
  'Proxy',
  'RangeError',
  'ReferenceError',
  'Reflect',
  'RegExp',
  'Request',
  'Response',
  'Set',
  'String',
  'Symbol',
  'SyntaxError',
  'TextDecoder',
  'TextEncoder',
  'TypeError',
  'URIError',
  'URL',
  'URLSearchParams',
  'Uint16Array',
  'Uint32Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'WeakMap',
  'WeakRef',
  'WeakSet',
  'atob',
  'btoa',
  'clearInterval',
  'clearTimeout',
  'console',
  'crypto',
  'decodeURI',
  'decodeURIComponent',
  'document',
  'encodeURI',
  'encodeURIComponent',
  'fetch',
  'globalThis',
  'isFinite',
  'isNaN',
  'localStorage',
  'location',
  'navigator',
  'parseFloat',
  'parseInt',
  'performance',
  'queueMicrotask',
  'sessionStorage',
  'setInterval',
  'setTimeout',
  'structuredClone',
  'undefined',
  'window',
]);

/**
 * Node types that give their body its own `this` and `arguments`. An arrow does not, so inside an arrow
 * both are read from the function the arrow was written in.
 */
const contextBoundaries = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'MethodProperty',
  'GetterProperty',
  'SetterProperty',
  'ClassDeclaration',
  'ClassExpression',
]);

/** Collects `this` and `arguments` where they are read from outside the function. */
function collectContextReads(node: unknown, into: Set<string>): void {
  if (!node || typeof node !== 'object') {
    return;
  }

  if (Array.isArray(node)) {
    node.forEach((child) => collectContextReads(child, into));
    return;
  }

  const current = node as Node;

  if (contextBoundaries.has(current.type)) {
    return;
  }

  if (current.type === 'ThisExpression') {
    into.add('this');
  } else if (current.type === 'Identifier' && current.value === 'arguments') {
    into.add('arguments');
  }

  // `v.arguments`, `{ arguments: 1 }` and `{ arguments: a } = v` name a property, not the object.
  const skippedKey =
    current.type === 'MemberExpression'
      ? current.property?.type !== 'Computed' && 'property'
      : (current.type === 'KeyValueProperty' || current.type === 'KeyValuePatternProperty') &&
        current.key?.type !== 'Computed' &&
        'key';

  for (const key of Object.keys(current)) {
    if (key !== 'span' && key !== skippedKey) {
      collectContextReads(current[key], into);
    }
  }
}

/**
 * Node types whose `key` names a member rather than reading a variable: `{ a: b }`, `{ a() {} }`,
 * `get a() {}`, and their class equivalents. A computed key is an expression and does get read.
 */
const memberNamedByKey = new Set([
  'KeyValueProperty',
  'MethodProperty',
  'GetterProperty',
  'SetterProperty',
  'ClassMethod',
  'ClassProperty',
  'Constructor',
  'PrivateMethod',
  'PrivateProperty',
]);

type Node = Record<string, any>;

/** Collects the names a binding pattern introduces: `a`, `{a, b: c}`, `[a]`, `a = 1`, `...rest`. */
function collectPattern(node: unknown, into: Set<string>): void {
  if (!node || typeof node !== 'object') {
    return;
  }

  if (Array.isArray(node)) {
    node.forEach((child) => collectPattern(child, into));
    return;
  }

  const current = node as Node;

  switch (current.type) {
    case 'Identifier':
      into.add(current.value);
      return;
    // An arrow's parameters are patterns directly; a function's are wrapped, under either name
    // depending on the swc version.
    case 'Param':
    case 'Parameter':
      collectPattern(current.pat, into);
      return;
    case 'ArrayPattern':
      collectPattern(current.elements, into);
      return;
    case 'ObjectPattern':
      collectPattern(current.properties, into);
      return;
    // `{ a: b }` binds `b`; `a` is a property name.
    case 'KeyValuePatternProperty':
      collectPattern(current.value, into);
      return;
    // `{ a = 1 }` binds `a`, and its default is an expression rather than a pattern.
    case 'AssignmentPatternProperty':
      collectPattern(current.key, into);
      return;
    case 'AssignmentPattern':
      collectPattern(current.left, into);
      return;
    case 'RestElement':
      collectPattern(current.argument, into);
      return;
    default:
      return;
  }
}

/** Collects every name the function binds: parameters, locals, and nested declarations. */
function collectBindings(node: unknown, into: Set<string>): void {
  if (!node || typeof node !== 'object') {
    return;
  }

  if (Array.isArray(node)) {
    node.forEach((child) => collectBindings(child, into));
    return;
  }

  const current = node as Node;

  // Anything that takes parameters binds them, whichever kind of function it is.
  if (Array.isArray(current.params)) {
    collectPattern(current.params, into);
  }

  switch (current.type) {
    case 'VariableDeclarator':
      collectPattern(current.id, into);
      break;
    case 'FunctionDeclaration':
    case 'ClassDeclaration':
    case 'FunctionExpression':
    case 'ClassExpression':
      collectPattern(current.identifier, into);
      break;
    // A `catch (e)` binds `e`, and an object literal's setter binds its single parameter, which is
    // `param` rather than the `params` array every other kind of function uses.
    case 'CatchClause':
    case 'SetterProperty':
      collectPattern(current.param, into);
      break;
    default:
      break;
  }

  for (const key of Object.keys(current)) {
    if (key !== 'span') {
      collectBindings(current[key], into);
    }
  }
}

/** Collects every name the function reads, ignoring property names and object keys. */
function collectReferences(node: unknown, into: Set<string>): void {
  if (!node || typeof node !== 'object') {
    return;
  }

  if (Array.isArray(node)) {
    node.forEach((child) => collectReferences(child, into));
    return;
  }

  const current = node as Node;

  if (current.type === 'Identifier') {
    into.add(current.value);
    return;
  }

  if (current.type === 'MemberExpression') {
    collectReferences(current.object, into);

    // `a[b]` reads `b`; `a.b` does not.
    if (current.property?.type === 'Computed') {
      collectReferences(current.property, into);
    }

    return;
  }

  if (current.type === 'KeyValuePatternProperty') {
    // `const { a: b } = x` binds `b`; `a` names the property being read off `x`, not a variable.
    // `const { [a]: b } = x` does read `a`.
    if (current.key?.type === 'Computed') {
      collectReferences(current.key, into);
    }

    collectReferences(current.value, into);
    return;
  }

  if (current.type === 'LabeledStatement') {
    // `outer: for (...)` and the `break outer` that matches it name a label, not a variable.
    collectReferences(current.body, into);
    return;
  }

  if (current.type === 'BreakStatement' || current.type === 'ContinueStatement') {
    return;
  }

  if (memberNamedByKey.has(current.type)) {
    if (current.key?.type === 'Computed') {
      collectReferences(current.key, into);
    }

    for (const key of Object.keys(current)) {
      if (key !== 'span' && key !== 'key') {
        collectReferences(current[key], into);
      }
    }

    return;
  }

  for (const key of Object.keys(current)) {
    if (key !== 'span') {
      collectReferences(current[key], into);
    }
  }
}

/** Globals that are namespaces of built-in functions rather than classes. */
const builtInNamespaces = new Set(['Atomics', 'Intl', 'JSON', 'Math', 'Reflect']);

/**
 * Finds the expression that names a built-in function, such as `Number.isInteger`, among the globals a
 * transposed function may use and their static members. Such a function's source cannot be copied
 * out, so it can only be written by name.
 */
export function findGlobalFunctionName(fn: Function): string | undefined {
  for (const name of allowedGlobals) {
    const owner = (globalThis as Record<string, unknown>)[name];

    if (owner === fn) {
      return name;
    }

    // Only built-in classes and namespaces have built-ins as members. Host objects such as `window`
    // also carry whatever the module put there, which the validators entry point loaded alone won't see.
    if (typeof owner !== 'function' && !builtInNamespaces.has(name)) {
      continue;
    }

    // Up the chain too: a class's statics may be inherited, as happy-dom's `URL` inherits Node's.
    for (
      let current: object | null = owner as object;
      current && current !== Function.prototype && current !== Object.prototype;
    ) {
      for (const key of Object.getOwnPropertyNames(current)) {
        const descriptor = Object.getOwnPropertyDescriptor(current, key);

        if (descriptor && 'value' in descriptor && descriptor.value === fn) {
          return `${name}.${key}`;
        }
      }

      current = Object.getPrototypeOf(current);
    }
  }

  return undefined;
}

/**
 * Returns the names `source` reads from its surrounding scope, sorted, or an empty array when it
 * reads none and can therefore be lifted.
 *
 * @param source The function's source, as `Function.prototype.toString` gives it.
 * @throws If the source cannot be parsed, which means it cannot be lifted either.
 */
export function findFreeVariables(source: string): Array<string> {
  // Wrapped so that a bare arrow or anonymous function expression parses. Method shorthand still
  // throws, failing the build, which is right since it could not be copied out either.
  const ast = parseSync(`(${source})`, { syntax: 'ecmascript', target: 'es2022' });

  const bindings = new Set<string>();
  const references = new Set<string>();

  collectBindings(ast, bindings);
  collectReferences(ast, references);
  // `arguments` is only ever a variable through `collectContextReads`.
  references.delete('arguments');

  const free = [...references].filter((name) => !bindings.has(name) && !allowedGlobals.has(name));
  const expression = (ast.body[0] as Node | undefined)?.expression?.expression;

  if (expression?.type === 'ArrowFunctionExpression') {
    const contextReads = new Set<string>();
    collectContextReads([expression.params, expression.body], contextReads);
    free.push(...contextReads);
  }

  return free.sort();
}
