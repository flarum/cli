import chalk from 'chalk';
import { BaseUpgradeStep, GitCommit, Replacement } from '../../twopointoh/base';
import { UPDATE_GUIDE } from '../todo-comments';

/**
 * Replaces the backend APIs Flarum 2.1 deprecates where the replacement does
 * the same. The review step points out the ones that need a decision.
 */
export default class Deprecations extends BaseUpgradeStep {
  type = 'Replace backend APIs Flarum 2.1 deprecates.';

  replacements(file: string): Replacement[] {
    if (!file.endsWith('.php')) return [];

    return [(file, code) => ({ updated: this.php!.run('upgrade.2-1.deprecations', { file, code }).code })];
  }

  targets(): string[] {
    return ['extend.php', 'src/**/*.php'];
  }

  gitCommit(): GitCommit {
    return {
      message: 'chore(2.1): replace deprecated backend APIs',
      description: 'Replace backend APIs Flarum 2.1 deprecates with the ones that do the same.',
    };
  }

  pauseMessage(): string {
    const readMore = chalk.dim(`Read more: ${UPDATE_GUIDE}`);

    return `Calls to backend APIs Flarum 2.1 deprecates were replaced:
                     - RememberAccessToken::rememberCookieLifeTime() with lifetime(), which also reads what the site configured.
                     - flushJs() and flushCss() with markDirty(), which defers the rebuild to the next request rather than deleting the compiled files.
                     - FrontendServiceProvider::computeDarkBodyBg() with DarkBodyBackground::cssColor().
                     ${readMore}`;
  }
}
