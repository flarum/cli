import BaseCommand from '../../base-command';
import UpgradeCommand, { UpgradeStepClass } from '../../upgrade-command';
import Dependencies from '../../steps/upgrade/twopointoh/dependencies';
import Infrastructure from '../../steps/upgrade/twopointoh/infra';
import ImportExt from '../../steps/upgrade/twopointoh/frontend/export-registry/import-ext';
import Compat from '../../steps/upgrade/twopointoh/frontend/export-registry/compat';
import UsageOfLazyModules from '../../steps/upgrade/twopointoh/frontend/code-splitting/usage-of-lazy-modules';
import MiscFrontendChanges from '../../steps/upgrade/twopointoh/frontend/misc';
import AdminExtender from '../../steps/upgrade/twopointoh/frontend/admin-extender';
import FormatCode from '../../steps/upgrade/twopointoh/frontend/format';
import chalk from 'chalk';
import MiscBackendChanges from '../../steps/upgrade/twopointoh/backend/misc';
import Filesystem from '../../steps/upgrade/twopointoh/backend/filesystem';
import Mailer from '../../steps/upgrade/twopointoh/backend/mailer';
import JsonApi from '../../steps/upgrade/twopointoh/backend/json-api';
import Search from '../../steps/upgrade/twopointoh/backend/search';
import LessChanges from '../../steps/upgrade/twopointoh/less';
import PhpUnit from '../../steps/upgrade/twopointoh/backend/phpunit';
import ModelFactories from '../../steps/upgrade/twopointoh/backend/model-factories';
import EmailViews from '../../steps/upgrade/twopointoh/backend/email-views';
import InterventionImage from '../../steps/upgrade/twopointoh/backend/intervention-image';

export default class TwoPointOh extends UpgradeCommand {
  static description = 'Upgrade an extension to Flarum 2.0';

  static flags = UpgradeCommand.upgradeFlags('2.0');

  static args = [...BaseCommand.args];

  protected readonly flarumVersion = '2.0';

  protected stepClasses(): UpgradeStepClass[] {
    return [
      // Frontend
      FormatCode,
      Dependencies,
      Infrastructure,
      Compat,
      ImportExt,
      UsageOfLazyModules,
      MiscFrontendChanges,
      AdminExtender,
      // Backend
      MiscBackendChanges,
      Filesystem,
      Mailer,
      EmailViews,
      JsonApi,
      InterventionImage,
      Search,
      ModelFactories,
      PhpUnit,
      // LESS
      LessChanges,
    ];
  }

  protected upgradeWelcome(): string {
    const beforeProceeding = chalk.bold.red('Before proceeding:');
    const command = chalk.bold.bgYellow.black('fl update js-imports');
    const makeSure = chalk.bold.dim(`- Make sure your extend.php file directly returns an array of extenders.
    - All JS imports from Flarum are frontend-specific. (You can use ${command} to update them)
    - You have read the full upgrade guide at least once: https://docs.flarum.org/2.x/extend/update-2_0
    - For better results, make sure your CRUD controllers if any are properly named: Create{Model}Controller, Update{Model}Controller, etc.`);

    return `
    Welcome to the Flarum 2.0 upgrade process. This command will attempt to upgrade your extension code to be compatible with Flarum 2.0
    Make sure you have no current uncommitted changes. Each step will be committed to git, so you can easily revert if something goes wrong.
    Some changes cannot be made by the tool, so you may need to manually update your code. References to the Flarum 2.0 upgrade guide will be provided.

    ${beforeProceeding}
    ${makeSure}
    `;
  }

  protected upgradeGoodbye(): string {
    const composer = chalk.bold.bgYellow('composer update');
    const yarn = chalk.bold.bgYellow('yarn install');

    return `    Your extension has been successfully upgraded to Flarum 2.0.
    You may need to make some manual changes to your code. Look for added @TODO comments in your code.
    Please refer to the Flarum 2.0 upgrade guide for more information.
    https://docs.flarum.org/2.x/extend/update-2_0

    Make sure to run ${composer} and ${yarn} then test your extension to ensure everything is working as expected.
    `;
  }
}
