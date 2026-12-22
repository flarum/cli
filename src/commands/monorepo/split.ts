import { StepManager } from 'boilersmith/step-manager';
import BaseCommand from '../../base-command';
import { FlarumProviders } from '../../providers';
import { Flags } from '@oclif/core';
import { MonorepoSplit } from '../../steps/monorepo/split';

export default class Split extends BaseCommand {
  static description = 'Split monorepo changes into subrepos.';

  static flags = {
    force: Flags.boolean({ char: 'f', required: false }),
    'dry-run': Flags.boolean({
      required: false,
      description: 'Split every package and show what each push would do, without pushing or pulling.',
    }),
    ...BaseCommand.flags,
  };

  static args = [...BaseCommand.args];

  protected requireExistingExtension = false;

  protected steps(stepManager: StepManager<FlarumProviders>): StepManager<FlarumProviders> {
    return stepManager.step(new MonorepoSplit(this.flags.force, this.flags['no-interaction'], this.flags['dry-run']));
  }
}
