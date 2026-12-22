import { execSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { describePush, pushAll, split, splitshBinary, SplitTarget } from '../../../src/steps/monorepo/split';

/**
 * Splits a small monorepo with the bundled splitsh-lite and pushes the
 * packages to bare repositories on disk, standing in for GitHub.
 */

function git(cwd: string, command: string): string {
  return execSync(`git ${command}`, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function write(root: string, file: string, content: string) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), content);
}

function commit(root: string, message: string) {
  git(root, 'add .');
  git(root, `-c user.name=Test -c user.email=test@example.com commit -qm "${message}"`);
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flarum-split-'));
  const root = path.join(dir, 'monorepo');

  fs.mkdirSync(root);
  git(root, 'init -q -b main');
  write(root, 'extensions/tags/composer.json', '{"name":"flarum/tags"}\n');
  write(root, 'php-packages/testing/composer.json', '{"name":"flarum/testing"}\n');
  write(root, 'framework/core/composer.json', '{"name":"flarum/core"}\n');
  commit(root, 'init');

  const remote = (name: string) => {
    const bare = path.join(dir, `${name}.git`);
    git(dir, `init -q --bare ${bare}`);
    return bare;
  };

  const targets: SplitTarget[] = [
    { name: 'tags', prefix: 'extensions/tags', gitRemote: remote('tags'), branch: '2.x' },
    { name: 'testing', prefix: 'php-packages/testing', gitRemote: remote('testing'), branch: 'main' },
    { name: 'core', prefix: 'framework/core', gitRemote: remote('core'), branch: '2.x' },
  ];

  const splitAll = () => targets.map((t) => ({ ...t, sha: split(root, splitshBinary(), t.prefix) }));

  return { root, targets, splitAll };
}

const head = (bare: string, branch: string) => git(bare, `rev-parse refs/heads/${branch}`);

jest.setTimeout(30_000);

describe('monorepo split', () => {
  it('pushes each package, creating its branch, without touching the monorepo checkout', async () => {
    const { root, targets, splitAll } = setup();
    const before = { branch: git(root, 'branch --show-current'), remotes: git(root, 'remote'), branches: git(root, 'branch') };

    const results = await pushAll(root, splitAll(), false, { concurrency: 2 });

    expect(results.map((r) => [r.name, r.outcome, r.error])).toStrictEqual([
      ['tags', 'new branch', undefined],
      ['testing', 'new branch', undefined],
      ['core', 'new branch', undefined],
    ]);
    expect(describePush(results[0])).toBe(`tags → 2.x: new branch, ${results[0].sha.slice(0, 7)}`);

    for (const r of results) {
      expect(head(r.gitRemote, r.branch)).toBe(r.sha);
      expect(git(r.gitRemote, `ls-tree --name-only ${r.branch}`)).toBe('composer.json');
    }

    expect(git(targets[0].gitRemote, `log --format=%s ${targets[0].branch}`)).toBe('init');

    expect({ branch: git(root, 'branch --show-current'), remotes: git(root, 'remote'), branches: git(root, 'branch') }).toStrictEqual(before);
    expect(git(root, 'status --porcelain')).toBe('');
  });

  it('fast-forwards packages that changed, and leaves the others as they were', async () => {
    const { root, targets, splitAll } = setup();
    await pushAll(root, splitAll(), false);
    const testingBefore = head(targets[1].gitRemote, 'main');

    write(root, 'extensions/tags/README.md', 'Tags\n');
    commit(root, 'docs(tags): add a readme');

    const results = await pushAll(root, splitAll(), false);

    expect(results.map((r) => [r.name, r.outcome])).toStrictEqual([
      ['tags', 'fast-forward'],
      ['testing', 'up to date'],
      ['core', 'up to date'],
    ]);
    expect(describePush(results[0])).toMatch(/^tags → 2\.x: fast-forward [\da-f]+\.\.[\da-f]+$/);
    expect(git(targets[0].gitRemote, 'log --format=%s 2.x')).toBe('docs(tags): add a readme\ninit');
    expect(head(targets[1].gitRemote, 'main')).toBe(testingBefore);
  });

  it('reports a package whose repository has commits the monorepo lacks, and still pushes the rest', async () => {
    const { root, targets, splitAll } = setup();
    await pushAll(root, splitAll(), false);

    // A commit made in the package's own repository.
    const clone = path.join(path.dirname(root), 'tags-clone');
    git(path.dirname(root), `clone -q -b 2.x ${targets[0].gitRemote} ${clone}`);
    write(clone, 'stray.txt', 'stray\n');
    commit(clone, 'stray');
    git(clone, 'push -q origin 2.x');
    const stray = head(targets[0].gitRemote, '2.x');

    write(root, 'extensions/tags/README.md', 'Tags\n');
    write(root, 'framework/core/README.md', 'Core\n');
    commit(root, 'docs: add readmes');

    const results = await pushAll(root, splitAll(), false);

    expect(results[0].error).toMatch(/^\[rejected]/);
    expect(head(targets[0].gitRemote, '2.x')).toBe(stray);
    expect(results[2].error).toBeUndefined();
    expect(git(targets[2].gitRemote, 'log -1 --format=%s 2.x')).toBe('docs: add readmes');

    const forced = await pushAll(root, splitAll(), true);

    expect(forced[0].outcome).toBe('forced update');
    expect(head(targets[0].gitRemote, '2.x')).toBe(forced[0].sha);
  });

  it('reports what a dry run would push, and pushes nothing', async () => {
    const { root, targets, splitAll } = setup();
    await pushAll(root, splitAll(), false);
    const before = targets.map((t) => head(t.gitRemote, t.branch));

    const clone = path.join(path.dirname(root), 'core-clone');
    git(path.dirname(root), `clone -q -b 2.x ${targets[2].gitRemote} ${clone}`);
    write(clone, 'stray.txt', 'stray\n');
    commit(clone, 'stray');
    git(clone, 'push -q origin 2.x');
    before[2] = head(targets[2].gitRemote, '2.x');

    write(root, 'extensions/tags/README.md', 'Tags\n');
    write(root, 'framework/core/README.md', 'Core\n');
    commit(root, 'docs: add readmes');

    const results = await pushAll(root, splitAll(), false, { dryRun: true });

    expect(results.map((r) => [r.name, r.outcome, r.error?.replace(/ \(.*\)$/, '')])).toStrictEqual([
      ['tags', 'fast-forward', undefined],
      ['testing', 'up to date', undefined],
      ['core', undefined, '[rejected]'],
    ]);
    expect(targets.map((t) => head(t.gitRemote, t.branch))).toStrictEqual(before);

    const forced = await pushAll(root, splitAll(), true, { dryRun: true });

    expect(forced[2].outcome).toBe('forced update');
    expect(targets.map((t) => head(t.gitRemote, t.branch))).toStrictEqual(before);
  });

  it('refuses to split a prefix no commit touches', () => {
    const { root } = setup();

    expect(() => split(root, splitshBinary(), 'extensions/missing')).toThrow('Could not split extensions/missing: no commits touch it');
  });

  it('never pushes an empty sha, which would delete the branch', async () => {
    const { root, targets, splitAll } = setup();
    const [tags] = await pushAll(root, splitAll(), false);

    const [result] = await pushAll(root, [{ ...targets[0], sha: '' }], true);

    expect(result.error).toMatch(/not a commit sha/);
    expect(head(targets[0].gitRemote, '2.x')).toBe(tags.sha);
  });
});
