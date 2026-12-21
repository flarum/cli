import { GitCommit, Replacement } from '../twopointoh/base';
import TwoPointOhDependencies from '../twopointoh/dependencies';

const FLARUM = '^2.1';

/**
 * Requires Flarum 2.1, and brings the frontend tooling up to what Flarum 2.1
 * builds with, as the 2.0 upgrade does: extensions upgraded to 2.0 by an
 * older CLI never got it.
 */
export default class Dependencies extends TwoPointOhDependencies {
  type = 'Update the extension dependencies to Flarum 2.1.';

  protected flarumVersion = '2.1';

  gitCommit(): GitCommit {
    return {
      message: 'chore(2.1): update dependencies',
      description: 'Update dependencies to Flarum 2.1 compatible versions.',
    };
  }

  updateComposerJson(): Replacement {
    return (_file, _code, advanced) => {
      const composer = advanced as Record<string, any>;
      const require = composer.require ?? {};
      const requireDev = composer['require-dev'] ?? {};

      if (require['flarum/core']) {
        this.raise(require, 'flarum/core', FLARUM);
      }

      for (const name of ['flarum/core', 'flarum/testing', 'flarum/phpstan']) {
        if (requireDev[name]) {
          this.raise(requireDev, name, FLARUM);
        }
      }

      if (require['fof/pwa'] || requireDev['fof/pwa']) {
        this.leaveTodo(
          'composer.json',
          'Flarum 2.1 conflicts with fof/pwa before 2.1, which registers the same /sw and /offline routes: require fof/pwa 2.1 or later.'
        );
      }

      return { updated: composer };
    };
  }
}
