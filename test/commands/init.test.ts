import { execSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { prompt } from 'prompts';
import { PromptsIO } from 'boilersmith/io';
import { NodePaths } from 'boilersmith/paths';
import { StepManager } from 'boilersmith/step-manager';
import Init from '../../src/commands/init';
import { FlarumProviders } from '../../src/providers';
import { gitIn } from '../../src/utils/git';

// Records the installs rather than running them; git itself still runs.
jest.mock('child_process', () => ({ ...jest.requireActual('child_process'), execSync: jest.fn() }));

const mockedExecSync = execSync as jest.MockedFunction<typeof execSync>;

describe('fl init', function () {
  const answers = {
    packageName: 'flarum/test',
    packageDescription: 'Text ext description',
    packageNamespace: 'Flarum\\Test',
    authorName: 'Flarum Team',
    authorEmail: 'flarum@flarum.org',
    licenseType: 'MIT',
    extensionName: 'Flarum Test',
    advancedInstallation: false,
  };

  let dir: string;

  beforeEach(function () {
    dir = mkdtempSync(join(tmpdir(), 'flarum-cli-init-'));
    mockedExecSync.mockClear();
  });

  afterEach(function () {
    rmSync(dir, { recursive: true, force: true });
  });

  async function init(args: Record<string, unknown>, confirmations: boolean[]) {
    const steps = (Init.prototype as unknown as { steps: Init['steps'] }).steps.call(null, new StepManager<FlarumProviders>(), dir);

    // Run `git init`, `composer install` and the JS install?
    prompt.inject(confirmations);

    const result = await steps.run(new NodePaths({ package: dir }), new PromptsIO(), {} as FlarumProviders, false, { ...answers, ...args });
    expect(result).toMatchObject({ succeeded: true });

    return mockedExecSync.mock.calls.map(([command, options]) => [command, options?.cwd]);
  }

  it('installs the JS dependencies with npm when npm is picked', async function () {
    expect(await init({ jsPackageManager: 'npm', mainGitBranch: 'main' }, [false, false, true])).toStrictEqual([['npm install', join(dir, 'js')]]);
  });

  it('installs the JS dependencies with yarn when yarn is picked', async function () {
    expect(await init({ jsPackageManager: 'yarn', mainGitBranch: 'main' }, [false, false, true])).toStrictEqual([['yarn install', join(dir, 'js')]]);
  });

  it('starts the repository on the main branch that is picked', async function () {
    await init({ jsPackageManager: 'npm', mainGitBranch: 'trunk' }, [true, false, false]);

    expect((await gitIn(dir).raw(['symbolic-ref', 'HEAD'])).trim()).toBe('refs/heads/trunk');
  });
});
