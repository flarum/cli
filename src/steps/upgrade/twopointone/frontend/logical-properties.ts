import chalk from 'chalk';
import { AdvancedContent, BaseUpgradeStep, GitCommit, Replacement } from '../../twopointoh/base';
import { guide, LineTodo, withTodos } from '../todo-comments';

const TRANSLATE_TODO =
  'Left as left/right: this rule also translates, and a translate does not mirror in right-to-left languages as inset-inline-start/end would. ' +
  guide('theme-and-less');

/** Physical properties and their logical equivalents, for horizontal (inline) layout. */
const PROPERTIES: Record<string, string> = {
  'margin-left': 'margin-inline-start',
  'margin-right': 'margin-inline-end',
  'padding-left': 'padding-inline-start',
  'padding-right': 'padding-inline-end',
  'border-left': 'border-inline-start',
  'border-right': 'border-inline-end',
  'border-left-width': 'border-inline-start-width',
  'border-right-width': 'border-inline-end-width',
  'border-left-style': 'border-inline-start-style',
  'border-right-style': 'border-inline-end-style',
  'border-left-color': 'border-inline-start-color',
  'border-right-color': 'border-inline-end-color',
  left: 'inset-inline-start',
  right: 'inset-inline-end',
};

/** Properties whose left and right values have logical equivalents. */
const VALUES: Record<string, Record<string, string>> = {
  float: { left: 'inline-start', right: 'inline-end' },
  clear: { left: 'inline-start', right: 'inline-end' },
  'text-align': { left: 'start', right: 'end' },
};

/** A property at the start of a declaration: after a line start, `{` or `;`. */
const DECLARATION = /(^|[;{])([\t ]*)([a-z-]+)([\t ]*:[\t ]*)([^\n;{}]*)/gm;

/**
 * The code with comments and strings blanked out, keeping every other
 * character where it was, so positions found in it are positions in the code.
 */
export function masked(code: string): string {
  return code.replace(/\/\*[\S\s]*?\*\/|(?<!:)\/\/[^\n]*|"(?:[^\n"\\]|\\.)*"|'(?:[^\n'\\]|\\.)*'/g, (match) => match.replace(/[^\n]/g, ' '));
}

/** The text of the block the position is in, from its `{` to its `}`. */
function enclosingBlock(text: string, position: number): string {
  let depth = 0;
  let start = 0;

  for (let i = position; i >= 0; i--) {
    if (text[i] === '}') depth++;
    if (text[i] === '{') {
      if (depth === 0) {
        start = i;
        break;
      }

      depth--;
    }
  }

  depth = 0;
  let end = text.length;

  for (let i = position; i < text.length; i++) {
    if (text[i] === '{') depth++;
    if (text[i] === '}') {
      if (depth === 0) {
        end = i;
        break;
      }

      depth--;
    }
  }

  return text.slice(start, end + 1);
}

const lineOf = (code: string, position: number) => code.slice(0, position).split('\n').length - 1;

/**
 * Rewrites physical left/right properties and values in Less to their logical
 * equivalents. Logical properties behave exactly like the physical ones in a
 * left-to-right language, and mirror in a right-to-left one.
 *
 * `left` and `right` stay physical in a rule that also translates, since a
 * translate doesn't mirror: those get a TODO instead.
 */
export function toLogical(code: string): { code: string; todos: LineTodo[] } | null {
  const text = masked(code);
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const todos: LineTodo[] = [];

  for (const match of text.matchAll(DECLARATION)) {
    const [, before, space, property, colon, value] = match;
    const start = match.index! + before.length + space.length;

    if (PROPERTIES[property]) {
      if ((property === 'left' || property === 'right') && /\btranslate/.test(enclosingBlock(text, start))) {
        todos.push({ line: lineOf(code, start), text: TRANSLATE_TODO });
        continue;
      }

      edits.push({ start, end: start + property.length, text: PROPERTIES[property] });
    } else if (VALUES[property]) {
      const keyword = /^(left|right)\b/.exec(value);

      if (keyword) {
        const valueStart = start + property.length + colon.length;
        edits.push({ start: valueStart, end: valueStart + keyword[1].length, text: VALUES[property][keyword[1]] });
      }
    }
  }

  if (edits.length === 0 && todos.length === 0) return null;

  let updated = code;

  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    updated = updated.slice(0, edit.start) + edit.text + updated.slice(edit.end);
  }

  return { code: updated, todos };
}

/**
 * Core's and the bundled extensions' Less use logical properties for
 * horizontal layout since Flarum 2.1, which supports right-to-left languages.
 * An extension's `margin-left: 0` that resets core's spacing resets the
 * wrong side in a right-to-left language, so its Less moves to logical
 * properties too.
 */
export default class LogicalProperties extends BaseUpgradeStep {
  type = 'Use logical properties for horizontal layout in Less.';

  replacements(_file: string): Replacement[] {
    return [
      (file, code) => {
        const result = toLogical(code);

        if (!result) return null;

        return { updated: withTodos(file, result.code, result.todos) };
      },
    ];
  }

  /** Only the properties change: the rest of the file stays as it was. */
  advancedContent(_file: string, _code: string): AdvancedContent {
    return null;
  }

  async updateCode(_file: string, _code: string, updated: string | AdvancedContent): Promise<string> {
    return updated as string;
  }

  targets(): string[] {
    return ['less/**/*.less'];
  }

  gitCommit(): GitCommit {
    return {
      message: 'chore(2.1): use logical properties for horizontal layout in Less',
      description:
        "margin-left → margin-inline-start, left → inset-inline-start, float: left → float: inline-start, text-align: left → text-align: start, and so on, so styles mirror in right-to-left languages as core's do.",
    };
  }

  pauseMessage(): string {
    const readMore = chalk.dim(`Read more: ${guide('theme-and-less')}`);

    return `Your Less now uses logical properties for horizontal layout, as core's does since Flarum 2.1. Left-to-right forums look the same as before.
                     In right-to-left languages, check anything your JavaScript positions with left/right or a transform: it stays physical, so the
                     CSS for it may need to stay physical too. Rules that also translate kept left/right and are marked with a @TODO.
                     Shorthands such as margin: 0 10px 0 5px are left as they are.
                     ${readMore}`;
  }
}
