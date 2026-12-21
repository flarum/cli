import chalk from 'chalk';
import { BaseUpgradeStep, GitCommit, Replacement } from '../../twopointoh/base';
import { guide, LineTodo, withTodos } from '../todo-comments';

const RESPONSE_FACTORY_TODO =
  'Stratigility 4 constructs this with a Psr\\Http\\Message\\ResponseFactoryInterface instead of a callable that returns a response. ' +
  guide('other-backend-changes');

/** The handlers whose constructor takes a response factory in Stratigility 4, by the class they import. */
const TAKES_RESPONSE_FACTORY: Record<string, string> = {
  NotFoundHandler: 'Laminas\\Stratigility\\Handler\\NotFoundHandler',
  ErrorHandler: 'Laminas\\Stratigility\\Middleware\\ErrorHandler',
};

/**
 * Flarum 2.1 requires Stratigility 4, for PHP 8.6. The Zend aliases are gone,
 * the NotFoundHandler middleware moved to the handlers, and the handlers take
 * a response factory.
 */
export default class Stratigility extends BaseUpgradeStep {
  type = 'Use Stratigility 4.';

  replacements(file: string): Replacement[] {
    if (file === 'composer.json') return [this.flagDirectRequirement()];

    if (!file.endsWith('.php')) return [];

    return [this.renameClasses(), this.flagResponseFactories()];
  }

  renameClasses(): Replacement {
    return (_file, code) => {
      const updated = code
        .replace(/\bZend\\Stratigility\\/g, 'Laminas\\Stratigility\\')
        .replace(/\bLaminas\\Stratigility\\Middleware\\NotFoundHandler\b/g, 'Laminas\\Stratigility\\Handler\\NotFoundHandler');

      return updated === code ? null : { updated };
    };
  }

  flagResponseFactories(): Replacement {
    return (file, code) => {
      const constructed = Object.entries(TAKES_RESPONSE_FACTORY)
        .filter(([, fqn]) => code.includes(fqn))
        .map(([name]) => name);

      if (constructed.length === 0) return null;

      const todos: LineTodo[] = [];
      const construction = new RegExp(`\\bnew\\s+\\\\?(?:Laminas\\\\Stratigility\\\\(?:Handler|Middleware)\\\\)?(${constructed.join('|')})\\s*\\(`);

      code.split(/\r?\n/).forEach((row, line) => {
        if (construction.test(row)) todos.push({ line, text: RESPONSE_FACTORY_TODO });
      });

      return todos.length > 0 ? { updated: withTodos(file, code, todos) } : null;
    };
  }

  flagDirectRequirement(): Replacement {
    return (_file, _code, advanced) => {
      const composer = advanced as Record<string, any>;
      const requires = { ...composer.require, ...composer['require-dev'] };

      for (const name of ['laminas/laminas-stratigility', 'zendframework/zend-stratigility']) {
        if (requires[name]) {
          this.leaveTodo('composer.json', `It requires ${name} ${requires[name]}: Flarum 2.1 requires laminas/laminas-stratigility ^4.`);
        }
      }

      return null;
    };
  }

  targets(): string[] {
    return ['composer.json', 'extend.php', 'src/**/*.php', 'tests/**/*.php'];
  }

  gitCommit(): GitCommit {
    return {
      message: 'chore(2.1): use Stratigility 4',
      description: 'Flarum 2.1 requires laminas/laminas-stratigility 4.',
    };
  }

  pauseMessage(): string {
    const readMore = chalk.dim(`Read more: ${guide('other-backend-changes')}`);

    return `Flarum 2.1 requires Stratigility 4. The Zend\\Stratigility aliases were replaced with the Laminas\\Stratigility classes,
                     and Middleware\\NotFoundHandler with Handler\\NotFoundHandler. Handlers that now take a response factory are marked with a @TODO.
                     ${readMore}`;
  }
}
