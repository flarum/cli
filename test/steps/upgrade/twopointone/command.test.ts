import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Config } from '@oclif/core';
import TwoPointOne, { onlyAllowsOnePointX } from '../../../../src/commands/upgrade/2.1';

function git(root: string, command: string): string {
  return execSync(`git ${command}`, { cwd: root, encoding: 'utf8' }).trim();
}

/** A Flarum 2.0 extension with something for each step of the 2.1 upgrade, committed. */
function extension(overrides: Record<string, string> = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'upgrade-2-1-'));

  const files: Record<string, string> = {
    'composer.json': JSON.stringify(
      { name: 'acme/flarum-interstellar', require: { 'flarum/core': '^2.0' }, 'require-dev': { 'flarum/testing': '^2.0' } },
      null,
      4
    ),
    'extend.php': `<?php

namespace Acme\\Interstellar;

use Flarum\\Extend;

return [
    (new Extend\\ServiceProvider())
        ->register(InterstellarServiceProvider::class),
];
`,
    'src/InterstellarServiceProvider.php': `<?php

namespace Acme\\Interstellar;

use Acme\\Interstellar\\Tokens\\LaunchToken;
use Flarum\\Foundation\\AbstractServiceProvider;
use Flarum\\Http\\AccessToken;
use Flarum\\Http\\RememberAccessToken;

class InterstellarServiceProvider extends AbstractServiceProvider
{
    public function register()
    {
        AccessToken::setModel('launch', LaunchToken::class);

        $this->container->instance('acme.lifetime', RememberAccessToken::rememberCookieLifeTime());
    }
}
`,
    'src/Api/RocketResource.php': `<?php

namespace Acme\\Interstellar\\Api;

class RocketResource
{
    public function fields(): array
    {
        return [
            Schema\\Str::make('name')
                ->requiredOnUpdate(),
        ];
    }
}
`,
    'less/forum.less': `.Rocket {
  margin-left: 10px;

  &-badge {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
  }
}
`,
    'src/Notification/LaunchBlueprint.php': `<?php

namespace Acme\\Interstellar\\Notification;

use Flarum\\Notification\\Blueprint\\BlueprintInterface;
use Flarum\\Notification\\MailableInterface;

class LaunchBlueprint implements BlueprintInterface, MailableInterface
{
    public static function getType(): string
    {
        return 'rocketLaunched';
    }
}
`,
    'locale/en.yml': `acme-interstellar:
  admin:
    launch_confirmation: Launch?
`,
    'src/Http/Pipe.php': `<?php

namespace Acme\\Interstellar\\Http;

use Zend\\Stratigility\\MiddlewarePipe;
`,
    'src/Users.php': `<?php

namespace Acme\\Interstellar;

class Users
{
    public function find(string $email)
    {
        return $this->users->findByEmail($email);
    }
}
`,
    'js/src/admin/components/RocketPage.js': `import app from 'flarum/admin/app';

export default class RocketPage {
  launch() {
    if (!confirm(app.translator.trans('acme-interstellar.admin.launch_confirmation'))) return;

    this.rocket.launch();
  }

  launchAll(rockets) {
    rockets.forEach((rocket) => {
      if (confirm(rocket.name())) rocket.launch();
    });
  }
}
`,
    ...overrides,
  };

  for (const [file, contents] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), contents);
  }

  git(root, 'init -q');
  git(root, 'config user.name Test');
  git(root, 'config user.email test@example.com');
  git(root, 'add .');
  git(root, 'commit -qm init');

  return root;
}

async function upgrade(root: string, ...argv: string[]): Promise<{ report: any; exitCode: number }> {
  // As much of oclif's config as running a command uses.
  const config = { bin: 'flarum-cli', scopedEnvVarKey: (key: string) => `FLARUM_CLI_${key}` } as unknown as Config;
  const cwd = process.cwd();

  let out = '';
  const write = jest.spyOn(process.stdout, 'write').mockImplementation((chunk: any) => {
    out += chunk.toString();
    return true;
  });

  try {
    await new TwoPointOne([root, '--json', ...argv], config)._run();
  } finally {
    write.mockRestore();
    process.chdir(cwd);
  }

  const exitCode = process.exitCode ?? 0;
  process.exitCode = undefined;

  return { report: JSON.parse(out), exitCode };
}

const read = (root: string, file: string) => fs.readFileSync(path.join(root, file), 'utf8');

// Each step runs PHP on every file it reads.
jest.setTimeout(60_000);

describe('upgrade 2.1', () => {
  it('upgrades a 2.0 extension, committing each step that changed something', async () => {
    const root = extension();

    const { report, exitCode } = await upgrade(root);

    expect(exitCode).toBe(0);
    expect(report.status).toBe('succeeded');
    expect(report.steps.map((step: any) => [step.step, step.status])).toEqual([
      [1, 'committed'],
      [2, 'committed'],
      [3, 'committed'],
      [4, 'committed'],
      [5, 'committed'],
      // Not a language pack.
      [6, 'no-changes'],
      [7, 'committed'],
      [8, 'committed'],
      [9, 'committed'],
      [10, 'committed'],
    ]);

    expect(JSON.parse(read(root, 'composer.json')).require['flarum/core']).toBe('^2.1');
    expect(read(root, 'src/InterstellarServiceProvider.php')).toContain('RememberAccessToken::lifetime()');
    expect(read(root, 'src/InterstellarServiceProvider.php')).not.toContain('setModel');
    expect(read(root, 'extend.php')).toContain('->type(Tokens\\LaunchToken::class)');
    expect(read(root, 'src/Api/RocketResource.php')).toContain('->requiredOnCreate()');
    expect(read(root, 'src/Http/Pipe.php')).toContain('use Laminas\\Stratigility\\MiddlewarePipe;');
    expect(read(root, 'src/Users.php')).toContain('// @TODO: findByEmail() is deprecated');

    // The call in launch() is rewritten; the one in a forEach() callback is left for the review step.
    const page = read(root, 'js/src/admin/components/RocketPage.js');

    expect(page).toContain('  async launch() {');
    expect(page).toContain("if (!(await app.confirm({ message: app.translator.trans('acme-interstellar.admin.launch_confirmation') }))) return;");
    expect(page).toContain('      if (confirm(rocket.name())) rocket.launch();');

    // The emailed type gets a name for the email footer.
    expect(read(root, 'locale/en.yml')).toContain('      types:\n        # @TODO: Name this notification type');
    expect(read(root, 'locale/en.yml')).toContain('        rocketLaunched: Rocket launched\n');
    expect(report.steps[6].todos).toEqual([expect.objectContaining({ file: 'locale/en.yml', line: 9 })]);

    // Less moves to logical properties, except left/right in a rule that also translates.
    const less = read(root, 'less/forum.less');

    expect(less).toContain('  margin-inline-start: 10px;');
    expect(less).toContain('    left: 50%;');
    expect(report.steps[8].todos).toEqual([expect.objectContaining({ file: 'less/forum.less', line: 6 })]);

    // The review step's TODOs are reported with where they are.
    expect(report.steps[9].todos).toEqual([
      expect.objectContaining({ file: 'js/src/admin/components/RocketPage.js', line: 12 }),
      expect.objectContaining({ file: 'src/Users.php', line: 9 }),
    ]);
    expect(git(root, 'log --format=%s')).toContain('chore(2.1): mark code Flarum 2.1 changes may affect');
  });

  it('changes nothing in an extension already up to date', async () => {
    const root = extension();

    await upgrade(root);
    const head = git(root, 'rev-parse HEAD');
    const { report } = await upgrade(root, '--force-steps');

    expect(report.steps.map((step: any) => step.status)).toEqual(Array.from({ length: 10 }).fill('no-changes'));
    expect(git(root, 'rev-parse HEAD')).toBe(head);
  });

  it('checks what it would change without changing anything', async () => {
    const root = extension();
    const head = git(root, 'rev-parse HEAD');

    const { report, exitCode } = await upgrade(root, '--check');

    expect(exitCode).toBe(0);
    expect(report.steps[0]).toMatchObject({ status: 'would-change', files: ['composer.json'] });
    expect(git(root, 'rev-parse HEAD')).toBe(head);
    expect(git(root, 'status --porcelain')).toBe('');
  });

  it('refuses an extension still on Flarum 1.x, pointing to the 2.0 upgrade', async () => {
    const root = extension({ 'composer.json': JSON.stringify({ name: 'acme/flarum-interstellar', require: { 'flarum/core': '^1.8' } }) });

    const { report, exitCode } = await upgrade(root);

    expect(exitCode).not.toBe(0);
    expect(report.error).toContain('fl upgrade 2.0');
    expect(git(root, 'log --format=%s')).toBe('init');
  });

  it.each([
    ['^1.8', true],
    ['^1.2.0', true],
    ['^2.0', false],
    ['^1.8 || ^2.0', false],
    ['^2.10', false],
    ['^11.0', false],
    ['*', false],
  ])('takes flarum/core %s to need the 2.0 upgrade first: %s', (constraint, expected) => {
    expect(onlyAllowsOnePointX(constraint)).toBe(expected);
  });
});
