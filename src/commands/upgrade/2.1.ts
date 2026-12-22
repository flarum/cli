import chalk from 'chalk';
import fs from 'fs';
import path from 'path';
import BaseCommand from '../../base-command';
import UpgradeCommand, { UpgradeStepClass } from '../../upgrade-command';
import Dependencies from '../../steps/upgrade/twopointone/dependencies';
import Deprecations from '../../steps/upgrade/twopointone/backend/deprecations';
import AccessTokens from '../../steps/upgrade/twopointone/backend/access-tokens';
import RequiredOnUpdate from '../../steps/upgrade/twopointone/backend/required-on-update';
import Stratigility from '../../steps/upgrade/twopointone/backend/stratigility';
import LanguagePack from '../../steps/upgrade/twopointone/backend/language-pack';
import NotificationTypes from '../../steps/upgrade/twopointone/backend/notification-types';
import Confirm from '../../steps/upgrade/twopointone/frontend/confirm';
import LogicalProperties from '../../steps/upgrade/twopointone/frontend/logical-properties';
import Review from '../../steps/upgrade/twopointone/review';
import { UPDATE_GUIDE } from '../../steps/upgrade/twopointone/todo-comments';

/**
 * Whether a flarum/core constraint only allows 1.x, so the extension needs
 * the 2.0 upgrade first.
 */
export function onlyAllowsOnePointX(constraint: string): boolean {
  return /(^|[^\d.])1\./.test(constraint) && !/(^|[^\d.])2(\.|$)/.test(constraint);
}

export default class TwoPointOne extends UpgradeCommand {
  static description = 'Upgrade a Flarum 2.0 extension to Flarum 2.1';

  static flags = UpgradeCommand.upgradeFlags('2.1');

  static args = [...BaseCommand.args];

  protected readonly flarumVersion = '2.1';

  protected stepClasses(): UpgradeStepClass[] {
    return [
      Dependencies,
      // Backend
      Deprecations,
      AccessTokens,
      RequiredOnUpdate,
      Stratigility,
      LanguagePack,
      NotificationTypes,
      // Frontend
      Confirm,
      LogicalProperties,
      // What only the author can decide, once the steps above have changed what they can.
      Review,
    ];
  }

  protected async additionalPreRunChecks(extRoot: string): Promise<void> {
    let core: unknown;

    try {
      const composer = JSON.parse(fs.readFileSync(path.join(extRoot, 'composer.json'), 'utf8'));
      core = composer.require?.['flarum/core'];
    } catch {
      core = undefined;
    }

    if (typeof core === 'string' && onlyAllowsOnePointX(core)) {
      this.error(`The extension requires flarum/core ${core}. Upgrade it to Flarum 2.0 first, with fl upgrade 2.0.`, { code: 'FL_ERR' });
    }

    await super.additionalPreRunChecks(extRoot);
  }

  protected upgradeWelcome(): string {
    return `
    Welcome to the Flarum 2.1 upgrade. 2.1 is a minor release, so most extensions keep working without changes.
    This command requires Flarum 2.1, replaces what 2.1 deprecates where the replacement does the same,
    and marks with @TODO comments the code that 2.1's changes may affect, where only you can decide what to do.

    Make sure you have no uncommitted changes. Each step is committed to git, so you can easily revert it.
    Run with --check first to see what it would change without changing anything.
    The update guide: ${UPDATE_GUIDE}
    `;
  }

  protected upgradeGoodbye(): string {
    const composer = chalk.bold.bgYellow('composer update');
    const yarn = chalk.bold.bgYellow('yarn install');

    return `    Your extension has been upgraded to Flarum 2.1.
    Look for the @TODO comments the upgrade added: each says what changed and links to the update guide.
    ${UPDATE_GUIDE}

    Make sure to run ${composer} and ${yarn}, then test your extension.
    `;
  }
}
