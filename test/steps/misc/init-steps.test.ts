import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { create as createMemFs } from 'mem-fs';
import { PromptsIO } from 'boilersmith/io';
import { NodePaths } from 'boilersmith/paths';
import { GitInit } from '../../../src/steps/misc/git';
import { JsInstall } from '../../../src/steps/misc/js-install';
import { gitIn } from '../../../src/utils/git';

async function head(dir: string): Promise<string> {
  return (await gitIn(dir).raw(['symbolic-ref', 'HEAD'])).trim();
}

describe('init steps', function () {
  let dir: string;

  beforeEach(function () {
    dir = mkdtempSync(join(tmpdir(), 'flarum-cli-init-'));
  });

  afterEach(function () {
    rmSync(dir, { recursive: true, force: true });
  });

  async function run(step: GitInit | JsInstall, params: Record<string, unknown>) {
    await step.run(createMemFs(), new NodePaths({ package: dir }), new PromptsIO(params, [], true), {} as never);
  }

  describe('GitInit', function () {
    it('starts the repository on the branch that was picked', async function () {
      await run(new GitInit(), { mainGitBranch: 'trunk' });

      expect(await head(dir)).toBe('refs/heads/trunk');
    });

    it('leaves the branch of a repository that has commits', async function () {
      const git = gitIn(dir);
      await git.init();
      await git.raw(['symbolic-ref', 'HEAD', 'refs/heads/develop']);
      await git.raw([
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '--allow-empty',
        '-m',
        'Initial',
      ]);

      await run(new GitInit(), { mainGitBranch: 'main' });

      expect(await head(dir)).toBe('refs/heads/develop');
    });

    it("keeps git's default without a branch", async function () {
      const defaultBranch = (await gitIn(dir).getConfig('init.defaultBranch')).value ?? 'master';

      await run(new GitInit(), {});

      expect(await head(dir)).toBe(`refs/heads/${defaultBranch}`);
    });
  });

  describe('JsInstall', function () {
    beforeEach(function () {
      mkdirSync(join(dir, 'js'));
      writeFileSync(join(dir, 'js/package.json'), '{"name": "test", "private": true}');
    });

    it('installs with npm when npm was picked', async function () {
      await run(new JsInstall(), { jsPackageManager: 'npm' });

      expect(existsSync(join(dir, 'js/package-lock.json'))).toBe(true);
      expect(existsSync(join(dir, 'js/yarn.lock'))).toBe(false);
    });

    it('installs with yarn when yarn was picked', async function () {
      await run(new JsInstall(), { jsPackageManager: 'yarn' });

      expect(existsSync(join(dir, 'js/yarn.lock'))).toBe(true);
      expect(existsSync(join(dir, 'js/package-lock.json'))).toBe(false);
    });
  });
});
