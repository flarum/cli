import { parse, ParserPlugin } from '@babel/parser';
import * as t from '@babel/types';
import { TODO_MARKER } from '../twopointoh/todos';

export const UPDATE_GUIDE = 'https://docs.flarum.org/extend/update-2_x/';

/** A section of the 2.1 update guide. */
export const guide = (anchor: string): string => `${UPDATE_GUIDE}#${anchor}`;

/** Work to mark on a line, counted from 0. */
export type LineTodo = { line: number; text: string };

const JS = /\.(js|jsx|ts|tsx|mjs|cjs)$/;

/** The comment that marks the work, in the file's language. */
export function todoComment(file: string, text: string): string {
  if (file.endsWith('.blade.php')) return `{{-- ${TODO_MARKER}: ${text} --}}`;
  if (file.endsWith('.css')) return `/* ${TODO_MARKER}: ${text} */`;
  if (/\.ya?ml$/.test(file)) return `# ${TODO_MARKER}: ${text}`;

  return `// ${TODO_MARKER}: ${text}`;
}

/**
 * Whether a line of the file holds nothing but a comment. A # starts one only
 * in PHP, where #[ starts an attribute instead.
 */
export function isCommentLine(file: string, line: string): boolean {
  if (/^\s*(\/\/|\/\*|\*)/.test(line)) return true;
  if (file.endsWith('.blade.php')) return /^\s*{{--/.test(line);
  if (file.endsWith('.php')) return /^\s*#(?!\[)/.test(line);

  return false;
}

export function parserPlugins(file: string): ParserPlugin[] {
  if (file.endsWith('.ts')) return ['typescript'];
  if (file.endsWith('.tsx')) return ['typescript', 'jsx'];

  return ['jsx'];
}

/**
 * For each line of a JS or TS file, the line a comment about it goes above:
 * the first line of the innermost statement, class member, property or JSX
 * attribute that holds it and starts its line. A comment there can't land in
 * JSX text or a template literal, where it would change what the code does.
 *
 * Throws when the file can't be parsed.
 */
function jsAnchors(file: string, code: string, lines: number[]): Map<number, number> {
  const ast = parse(code, { sourceType: 'module', plugins: parserPlugins(file), errorRecovery: false });
  const rows = code.split(/\r?\n/);
  const startsItsLine = (node: t.Node) => {
    const row = rows[node.loc!.start.line - 1] ?? '';

    return node.loc!.start.column === row.length - row.trimStart().length;
  };

  const anchors = new Map<number, number>();

  const visit = (node: t.Node | null | undefined) => {
    if (!node || typeof node.type !== 'string' || !node.loc) return;

    const anchor =
      (t.isStatement(node) && !t.isBlockStatement(node) && !t.isProgram(node)) ||
      t.isClassMethod(node) ||
      t.isClassPrivateMethod(node) ||
      t.isClassProperty(node) ||
      t.isClassPrivateProperty(node) ||
      t.isObjectProperty(node) ||
      t.isObjectMethod(node) ||
      t.isJSXAttribute(node) ||
      t.isTSPropertySignature(node) ||
      t.isTSMethodSignature(node);

    if (anchor && startsItsLine(node)) {
      const start = node.loc.start.line - 1;
      const end = node.loc.end.line - 1;

      for (const line of lines) {
        // Nodes are visited outside in, so a later match is an inner one.
        if (line >= start && line <= end && start >= (anchors.get(line) ?? -1)) {
          anchors.set(line, start);
        }
      }
    }

    for (const key of t.VISITOR_KEYS[node.type] ?? []) {
      const child = (node as any)[key];

      if (Array.isArray(child)) child.forEach(visit);
      else visit(child);
    }
  };

  visit(ast.program);

  return anchors;
}

/**
 * Where a comment above the line goes: above the doc block that documents it,
 * if there is one, so the two stay together.
 */
function docBlockStart(rows: string[], line: number): number {
  if (!rows[line - 1]?.trim().endsWith('*/')) return line;

  for (let i = line - 1; i >= 0; i--) {
    if (rows[i].trim().startsWith('/**')) return i;
    if (!/^\s*(\*|\/\*)/.test(rows[i])) break;
  }

  return line;
}

/**
 * The code with a TODO comment above each line that needs work, indented as
 * the line it is about. A TODO already in the comments right above is not
 * added again, so running a step again doesn't repeat them.
 *
 * Throws when a JS or TS file can't be parsed.
 */
export function withTodos(file: string, code: string, todos: LineTodo[]): string {
  if (todos.length === 0) return code;

  const eol = code.includes('\r\n') ? '\r\n' : '\n';
  const rows = code.split(/\r?\n/);
  const anchors = JS.test(file)
    ? jsAnchors(
        file,
        code,
        todos.map((todo) => todo.line)
      )
    : null;

  const byAnchor = new Map<number, string[]>();

  for (const todo of todos) {
    const anchor = anchors?.get(todo.line) ?? todo.line;
    const texts = byAnchor.get(anchor) ?? [];

    if (!texts.includes(todo.text)) texts.push(todo.text);

    byAnchor.set(anchor, texts);
  }

  for (const anchor of [...byAnchor.keys()].sort((a, b) => b - a)) {
    const indent = rows[anchor].match(/^\s*/)![0];

    // The comments already right above the line.
    const above: string[] = [];

    for (let i = anchor - 1; i >= 0 && isCommentLine(file, rows[i]); i--) above.push(rows[i]);

    const added = byAnchor
      .get(anchor)!
      .filter((text) => !above.some((row) => row.includes(text)))
      .map((text) => indent + todoComment(file, text));

    rows.splice(docBlockStart(rows, anchor), 0, ...added);
  }

  return rows.join(eol);
}
