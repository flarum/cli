import { StepManager } from 'boilersmith/step-manager';
import { ComposerInstall } from '../steps/misc/composer';
import BaseCommand from '../base-command';
import yosay from 'yosay';
import { FlarumProviders } from '../providers';
import { genExtScaffolder } from '../steps/gen-ext-scaffolder';
import { GitInit } from '../steps/misc/git';
import { JsInstall } from '../steps/misc/js-install';

export default class Init extends BaseCommand {
  static description = 'Create a new Flarum extension';

  static flags = { ...BaseCommand.flags };

  static args = [...BaseCommand.args];

  protected requireExistingExtension = false;

  protected steps(stepManager: StepManager<FlarumProviders>, _extRoot: string): StepManager<FlarumProviders> {
    // Both run after the skeleton, which asks for the main git branch and the
    // JS package manager they use.
    return stepManager
      .namedStep('skeleton', genExtScaffolder().genInitStep())
      .step(new GitInit(), { optional: true, confirmationMessage: 'Run `git init`? (recommended)', default: true }, [
        { sourceStep: 'skeleton', exposedName: 'params.mainGitBranch', consumedName: 'mainGitBranch' },
      ])
      .step(new ComposerInstall(), { optional: true, confirmationMessage: 'Run `composer install`? (recommended)', default: true })
      .step(new JsInstall(), { optional: true, confirmationMessage: 'Install the JS dependencies? (recommended)', default: true }, [
        { sourceStep: 'skeleton', exposedName: 'modules.js', dontRunIfFalsy: true },
        { sourceStep: 'skeleton', exposedName: 'params.jsPackageManager', consumedName: 'jsPackageManager' },
      ]);
  }

  protected welcomeMessage(): string {
    return yosay('Welcome to a Flarum extension generator\n\n- Flarum Team');
  }

  protected goodbyeMessage(): string {
    return 'Extension generation complete! Visit https://docs.flarum.org/extend/ to learn more about Flarum extension development.';
  }

  protected async additionalPreRunChecks(extRoot: string): Promise<void> {
    if (await this.confirmOverrideFiles(extRoot, '**/*', 'Directory not empty. Overwrite?')) {
      this.deleteFiles(extRoot, '**/*');
    }
  }
}
