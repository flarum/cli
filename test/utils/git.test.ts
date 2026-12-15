import fs from 'fs';
import os from 'os';
import path from 'path';
import { gitIn } from '../../src/utils/git';

describe('gitIn', () => {
  const env = process.env;
  let root: string;

  beforeEach(async () => {
    // Under a git hook, GIT_DIR points at the repository being committed to.
    process.env = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('GIT_')));
    process.env.GIT_CONFIG_GLOBAL = os.devNull;
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'git-in-'));

    await gitIn(root).init();
    await gitIn(root).addConfig('user.name', 'Configured');
    await gitIn(root).addConfig('user.email', 'configured@example.com');
  });

  afterEach(() => {
    process.env = env;
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('commits as the author set in the environment', async () => {
    process.env.GIT_AUTHOR_NAME = 'Environment';
    process.env.GIT_AUTHOR_EMAIL = 'environment@example.com';

    fs.writeFileSync(path.join(root, 'file'), '');
    await gitIn(root).add('.');
    await gitIn(root).commit('init');

    const author = await gitIn(root).raw(['log', '-1', '--format=%an <%ae>']);

    expect(author.trim()).toBe('Environment <environment@example.com>');
  });

  it('connects with the SSH command set in the environment', async () => {
    process.env.GIT_SSH_COMMAND = 'echo custom-ssh-command >&2; false';

    await gitIn(root).addRemote('origin', 'ssh://git@example.invalid/repo');

    await expect(gitIn(root).fetch('origin')).rejects.toThrow('custom-ssh-command');
  });

  it('still refuses options that run a command', async () => {
    await expect(gitIn(root).listRemote(['--exec=false', '.'])).rejects.toThrow('--exec is not permitted');
  });
});
