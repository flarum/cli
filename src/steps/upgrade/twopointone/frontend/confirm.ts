import { parse } from '@babel/parser';
import traverse, { NodePath } from '@babel/traverse';
import * as t from '@babel/types';
import chalk from 'chalk';
import { AdvancedContent, BaseUpgradeStep, GitCommit, Replacement } from '../../twopointoh/base';
import { guide, parserPlugins } from '../todo-comments';

/** A change to make to the code, by its position. */
type Edit = { start: number; end: number; text: string };

const EVENT_METHODS = new Set(['preventDefault', 'stopPropagation', 'stopImmediatePropagation']);

/** The name of a property, method or attribute key, when it has a plain one. */
function keyName(key: t.Node | undefined | null): string | null {
  if (t.isIdentifier(key) || t.isJSXIdentifier(key)) return key.name;
  if (t.isStringLiteral(key)) return key.value;

  return null;
}

/** Whether the call is the browser's confirm(): confirm() or window.confirm(), not a binding of the code's own. */
function isBrowserConfirm(path: NodePath<t.CallExpression>): boolean {
  const callee = path.node.callee;

  if (t.isIdentifier(callee, { name: 'confirm' })) return !path.scope.hasBinding('confirm');

  return (
    t.isMemberExpression(callee) &&
    !callee.computed &&
    t.isIdentifier(callee.object, { name: 'window' }) &&
    t.isIdentifier(callee.property, { name: 'confirm' }) &&
    !path.scope.hasBinding('window')
  );
}

/** Whether a function is an event handler, whose return value nothing reads. */
function isEventHandler(path: NodePath): boolean {
  const parent = path.parentPath;

  if (!parent) return false;

  if (parent.isMemberExpression() && parent.node.object === path.node && t.isIdentifier(parent.node.property, { name: 'bind' })) {
    return parent.parentPath?.isCallExpression() ? isEventHandler(parent.parentPath) : false;
  }

  if (parent.isObjectProperty()) return parent.node.value === path.node && /^on/i.test(keyName(parent.node.key) ?? '');

  if (parent.isJSXExpressionContainer() && parent.parentPath?.isJSXAttribute()) {
    return /^on/i.test(keyName(parent.parentPath.node.name as t.JSXIdentifier) ?? '');
  }

  return false;
}

/**
 * Whether code that calls the function would notice it becoming async, beyond
 * the return value: a callback another function calls and doesn't wait for,
 * such as one given to forEach(), would.
 */
function callersCanTakeAsync(path: NodePath): boolean {
  if (path.isFunctionDeclaration() || path.isClassMethod() || path.isClassPrivateMethod() || path.isObjectMethod()) return true;

  const parent = path.parentPath;

  if (!parent) return false;
  if (isEventHandler(path)) return true;

  if (parent.isMemberExpression() && parent.node.object === path.node && t.isIdentifier(parent.node.property, { name: 'bind' })) {
    const call = parent.parentPath;

    return Boolean(call?.isCallExpression() && callersCanTakeAsync(call));
  }

  if (parent.isClassProperty() || parent.isClassPrivateProperty()) return parent.node.value === path.node;
  if (parent.isVariableDeclarator()) return parent.node.init === path.node;
  if (parent.isAssignmentExpression()) return parent.node.right === path.node;
  if (parent.isObjectProperty()) return parent.node.value === path.node;
  if (parent.isExportDefaultDeclaration()) return true;

  // Flarum's extend() and override() callbacks.
  if (parent.isCallExpression() && parent.node.arguments.includes(path.node as t.Expression)) {
    const callee = parent.node.callee;
    const name = t.isIdentifier(callee) ? callee.name : t.isMemberExpression(callee) ? keyName(callee.property) : null;

    return name === 'extend' || name === 'override';
  }

  return false;
}

/** The methods of the class a function is in that are async or return a promise, by name. */
function promiseMethods(path: NodePath): Set<string> {
  const names = new Set<string>();
  const body = path.findParent((parent) => parent.isClassBody()) as NodePath<t.ClassBody> | null;

  for (const member of body?.node.body ?? []) {
    if (!t.isClassMethod(member) && !t.isClassProperty(member)) continue;

    const fn = t.isClassMethod(member)
      ? member
      : t.isArrowFunctionExpression(member.value) || t.isFunctionExpression(member.value)
        ? member.value
        : null;
    const name = keyName(member.key);

    if (!fn || !name) continue;

    const annotation = (fn.returnType as t.TSTypeAnnotation | null | undefined)?.typeAnnotation;
    const returnsPromise = t.isTSTypeReference(annotation) && t.isIdentifier(annotation.typeName, { name: 'Promise' });

    if (fn.async || returnsPromise) names.add(name);
  }

  return names;
}

/** Whether a returned value is already a promise, so returning it from an async function changes nothing. */
function isPromise(expression: t.Expression, methods: Set<string>): boolean {
  if (t.isNewExpression(expression)) return t.isIdentifier(expression.callee, { name: 'Promise' });
  if (!t.isCallExpression(expression) || !t.isMemberExpression(expression.callee)) return false;

  const { object, property } = expression.callee;
  const name = keyName(property);

  if (t.isIdentifier(object, { name: 'Promise' })) return true;
  if (name === 'then' || name === 'catch' || name === 'finally') return true;

  return t.isThisExpression(object) && name !== null && methods.has(name);
}

/** Whether the function returns a value its callers may read, other than a promise. */
function returnsValue(path: NodePath<t.Function>): boolean {
  const node = path.node;

  if (t.isArrowFunctionExpression(node) && !t.isBlockStatement(node.body)) return !isEventHandler(path);

  const methods = promiseMethods(path);
  let returns = false;

  path.traverse({
    Function(inner) {
      inner.skip();
    },
    ReturnStatement(ret) {
      if (ret.node.argument && !isPromise(ret.node.argument, methods)) returns = true;
    },
  });

  return returns;
}

/** Why the function can't become async, or null when it can. */
function whyNotAsync(path: NodePath<t.Function>, firstConfirm: number): string | null {
  const node = path.node;

  if (node.generator) return 'a generator';
  if ((t.isClassMethod(node) || t.isObjectMethod(node)) && node.kind !== 'method') return `a ${node.kind}`;
  if (node.async) return null;
  if (!callersCanTakeAsync(path)) return 'a callback that would not wait for it';

  const annotation = (node.returnType as t.TSTypeAnnotation | null | undefined)?.typeAnnotation;

  if (annotation && !t.isTSVoidKeyword(annotation)) return 'typed to return something other than void';
  if (returnsValue(path)) return 'returning a value';

  let handlesEventAfter = false;

  path.traverse({
    CallExpression(call) {
      const callee = call.node.callee;

      if (t.isMemberExpression(callee) && EVENT_METHODS.has(keyName(callee.property) ?? '') && (call.node.start ?? 0) > firstConfirm) {
        handlesEventAfter = true;
      }
    },
  });

  return handlesEventAfter ? 'handling the event after it asks' : null;
}

/** Where `async ` goes in front of the function. */
function asyncPosition(code: string, node: t.Function): number {
  if (t.isClassMethod(node) || t.isClassPrivateMethod(node) || t.isObjectMethod(node)) {
    let at = node.key.start!;

    if (node.computed) {
      while (at > 0 && code[at - 1] !== '[') at--;
      at--;
    }

    return at;
  }

  return node.start!;
}

/** Whether `await app.confirm(...)` needs brackets where the call is. */
function needsParentheses(path: NodePath<t.CallExpression>): boolean {
  if ((path.node.extra as { parenthesized?: boolean } | undefined)?.parenthesized) return false;

  const parent = path.parentPath.node;

  return (
    t.isUnaryExpression(parent) ||
    t.isBinaryExpression(parent) ||
    t.isLogicalExpression(parent) ||
    (t.isConditionalExpression(parent) && parent.test === path.node) ||
    (t.isMemberExpression(parent) && parent.object === path.node) ||
    (t.isOptionalMemberExpression(parent) && parent.object === path.node) ||
    (t.isCallExpression(parent) && parent.callee === path.node) ||
    t.isTSAsExpression(parent) ||
    t.isTSNonNullExpression(parent)
  );
}

/** The frontend a file belongs to, for its import of app. */
function frontendOf(file: string): string {
  return file.match(/(?:^|\/)js\/src\/(admin|forum|common)\//)?.[1] ?? 'common';
}

export type ConfirmRewrite = {
  code: string;
  /** How many calls were rewritten. */
  rewritten: number;
};

/**
 * The code with the browser's confirm() replaced by `await app.confirm()`,
 * where the function that asks can become async without its callers noticing.
 * Only what changes is touched: the rest of the file stays as it was.
 *
 * Null when the code can't be parsed or nothing could be rewritten.
 */
export function rewriteConfirms(file: string, code: string): ConfirmRewrite | null {
  let ast: t.File;

  try {
    ast = parse(code, { sourceType: 'module', plugins: parserPlugins(file) });
  } catch {
    return null;
  }

  const calls = new Map<NodePath<t.Function>, NodePath<t.CallExpression>[]>();
  let program: NodePath<t.Program> | null = null;

  traverse(ast, {
    Program(path) {
      program = path;
    },
    CallExpression(path) {
      if (!isBrowserConfirm(path) || path.node.arguments.length === 0 || !t.isExpression(path.node.arguments[0])) return;

      const fn = path.getFunctionParent();

      if (fn) calls.set(fn, [...(calls.get(fn) ?? []), path]);
    },
  });

  const edits: Edit[] = [];
  const unwrapped = new Set<t.Node>();
  let rewritten = 0;

  for (const [fn, fnCalls] of calls) {
    if (whyNotAsync(fn, Math.min(...fnCalls.map((call) => call.node.start!)))) continue;

    if (!fn.node.async) {
      edits.push({ start: asyncPosition(code, fn.node), end: asyncPosition(code, fn.node), text: 'async ' });

      const annotation = (fn.node.returnType as t.TSTypeAnnotation | null | undefined)?.typeAnnotation;

      if (annotation) edits.push({ start: annotation.start!, end: annotation.end!, text: 'Promise<void>' });
    }

    for (const call of fnCalls) {
      let message = call.node.arguments[0] as t.Expression;

      // app.confirm() shows the translation itself.
      if (
        t.isCallExpression(message) &&
        t.isIdentifier(message.callee, { name: 'extractText' }) &&
        message.arguments.length === 1 &&
        t.isExpression(message.arguments[0])
      ) {
        unwrapped.add(message.callee);
        message = message.arguments[0];
      }

      const asked = `await app.confirm({ message: ${code.slice(message.start!, message.end!)} })`;

      edits.push({ start: call.node.start!, end: call.node.end!, text: needsParentheses(call) ? `(${asked})` : asked });
      rewritten++;
    }
  }

  if (rewritten === 0 || !program) return null;

  edits.push(...importEdits(file, code, program, unwrapped));

  let updated = code;

  for (const edit of edits.sort((a, b) => b.start - a.start || b.end - a.end)) {
    updated = updated.slice(0, edit.start) + edit.text + updated.slice(edit.end);
  }

  return { code: updated, rewritten };
}

/**
 * Import app where the file doesn't, and drop the import of extractText where
 * nothing uses it any more.
 */
function importEdits(file: string, code: string, program: NodePath<t.Program>, unwrapped: Set<t.Node>): Edit[] {
  const imports = program.node.body.filter((node): node is t.ImportDeclaration => t.isImportDeclaration(node));
  const removed: t.ImportDeclaration[] = [];
  const edits: Edit[] = [];

  const extractText = program.scope.getBinding('extractText');
  const declaration = extractText?.path.parentPath?.node;

  if (
    extractText &&
    t.isImportDeclaration(declaration) &&
    declaration.specifiers.length === 1 &&
    // An import that nothing used before the rewrite is the author's to remove.
    extractText.referencePaths.length > 0 &&
    extractText.referencePaths.every((reference) => unwrapped.has(reference.node))
  ) {
    removed.push(declaration);
  }

  const appImport = program.scope.hasBinding('app') ? null : `import app from 'flarum/${frontendOf(file)}/app';`;
  const anchor = [...imports].reverse().find((node) => !removed.includes(node));

  for (const node of removed) {
    // The import of app takes the place of the last import, when that one goes.
    const replacement = !anchor && appImport && node === removed[removed.length - 1] ? appImport : null;
    const end = replacement ? node.end! : code[node.end!] === '\r' ? node.end! + 2 : code[node.end!] === '\n' ? node.end! + 1 : node.end!;

    edits.push({ start: node.start!, end, text: replacement ?? '' });
  }

  if (appImport && anchor) {
    edits.push({ start: anchor.end!, end: anchor.end!, text: `\n${appImport}` });
  } else if (appImport && removed.length === 0) {
    edits.push({ start: 0, end: 0, text: `${appImport}\n\n` });
  }

  return edits;
}

/**
 * Asks with app.confirm(), a themed dialog, rather than the browser's
 * confirm(), as Flarum 2.1 does. A call it can't rewrite safely is left for
 * the review step to mark.
 */
export default class Confirm extends BaseUpgradeStep {
  type = "Ask with app.confirm() rather than the browser's confirm().";

  replacements(_file: string): Replacement[] {
    return [
      (file, code) => {
        const result = rewriteConfirms(file, code);

        return result ? { updated: result.code } : null;
      },
    ];
  }

  /** The rewrite makes its own edits: the rest of the file stays as it was. */
  advancedContent(_file: string, _code: string): AdvancedContent {
    return null;
  }

  async updateCode(_file: string, _code: string, updated: string | AdvancedContent): Promise<string> {
    return updated as string;
  }

  targets(): string[] {
    return ['js/src/**/*.{js,jsx,ts,tsx}'];
  }

  gitCommit(): GitCommit {
    return {
      message: "chore(2.1): ask with app.confirm() rather than the browser's confirm()",
      description: "Ask with app.confirm(), a themed dialog, rather than the browser's confirm().",
    };
  }

  pauseMessage(): string {
    const readMore = chalk.dim(`Read more: ${guide('frontend')}`);

    return `confirm() was replaced with await app.confirm({ message }), which asks in a themed dialog, and the functions that ask are now async.
                     An async function returns before the user answers: check callers that rely on it having finished.
                     Consider giving each dialog a confirmText, and danger: true for one that deletes something.
                     Only the calls changed, so run your formatter (yarn format) to tidy one that spanned several lines.
                     Calls that could not be rewritten safely are marked by the review step.
                     ${readMore}`;
  }
}
