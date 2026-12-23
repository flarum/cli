import { Store } from 'mem-fs';
import { IO } from 'boilersmith/io';
import { Paths } from 'boilersmith/paths';
import { DefaultProviders, Step } from 'boilersmith/step-manager';
import { gitIn } from '../../utils/git';

export class GitInit implements Step {
  type = 'Run git init';

  composable = false;

  async run(fs: Store, paths: Paths, io: IO, _providers: DefaultProviders): Promise<Store> {
    const git = gitIn(paths.package());

    await git.init();

    // Start on the main branch that was picked, rather than git's own default,
    // which is often `master`. This avoids `git init --initial-branch`, which
    // needs git 2.28. A repository that already has commits keeps its branch.
    const branch = io.hasCached('mainGitBranch')
      ? String(await io.getParam<string>({ name: 'mainGitBranch', type: 'text', message: 'Main git branch' })).trim()
      : '';
    // With --quiet, git prints the commit or nothing, and simple-git does not
    // reject when git fails without writing to stderr.
    const hasCommits = await git
      .revparse(['--verify', '--quiet', 'HEAD'])
      .then((commit) => commit.trim() !== '')
      .catch(() => false);

    if (branch && !hasCommits) {
      await git.raw(['symbolic-ref', 'HEAD', `refs/heads/${branch}`]);
    }

    return fs;
  }

  exposes = [];

  getExposed(): Record<string, unknown> {
    return {};
  }
}
