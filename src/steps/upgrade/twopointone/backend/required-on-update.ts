import chalk from 'chalk';
import { BaseUpgradeStep, GitCommit, Replacement } from '../../twopointoh/base';
import { guide, LineTodo, withTodos } from '../todo-comments';

const REQUIRED_ON_UPDATE = /->(\s*)requiredOnUpdate(\s*)\(\s*\)/;
const EVERY_REQUIRED_ON_UPDATE = new RegExp(REQUIRED_ON_UPDATE.source, 'g');

export const TODO =
  "This was requiredOnUpdate(), which Flarum 2.0 applied on create. Flarum 2.1 requires it in every update, partial ones included: keep requiredOnCreate() to keep 2.0's behaviour, or call requiredOnUpdate() if the field must be in every update. " +
  guide('other-backend-changes');

/**
 * Flarum 2.0's requiredOnUpdate() required the field when creating, not when
 * updating. 2.1 requires it in every update, which a partial update that
 * leaves the field out would now fail. requiredOnCreate() is what the field
 * was required on.
 */
export default class RequiredOnUpdate extends BaseUpgradeStep {
  type = 'Keep requiredOnUpdate() fields required on create, as Flarum 2.0 required them.';

  replacements(file: string): Replacement[] {
    if (!file.endsWith('.php')) return [];

    return [
      (file, code) => {
        if (!REQUIRED_ON_UPDATE.test(code)) return null;

        const rows = code.split(/\r?\n/);
        const todos: LineTodo[] = [];

        rows.forEach((row, line) => {
          if (REQUIRED_ON_UPDATE.test(row)) todos.push({ line, text: TODO });
        });

        // Swap the calls first: the comments shift the lines.
        const swapped = code.replace(EVERY_REQUIRED_ON_UPDATE, '->$1requiredOnCreate$2()');

        return { updated: withTodos(file, swapped, todos) };
      },
    ];
  }

  targets(): string[] {
    return ['extend.php', 'src/**/*.php'];
  }

  gitCommit(): GitCommit {
    return {
      message: 'fix(2.1): keep requiredOnUpdate() fields required on create',
      description: "Flarum 2.0's requiredOnUpdate() required the field on create. Flarum 2.1 requires it in every update instead.",
    };
  }

  pauseMessage(): string {
    const readMore = chalk.dim(`Read more: ${guide('other-backend-changes')}`);

    return `In Flarum 2.0, requiredOnUpdate() required the field when creating, not when updating. 2.1 requires it in every update, partial ones included.
                     Each call was replaced with requiredOnCreate(), which keeps 2.0's behaviour, and marked with a @TODO: decide which the field needs.
                     ${readMore}`;
  }
}
