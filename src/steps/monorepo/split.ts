import { IO } from 'boilersmith/io';
import { Paths } from 'boilersmith/paths';
import { Step } from 'boilersmith/step-manager';
import { execFile, execFileSync } from 'child_process';
import { Store } from 'mem-fs';
import { resolve } from 'path';
import { promisify } from 'util';
import { gitIn } from '../../utils/git';
import { composerPath, corePath, extensionPath, getMonorepoConf, npmPath } from '../../utils/monorepo';
import { FlarumProviders } from '../../providers';

const execFileAsync = promisify(execFile);

/**
 * How many pushes run at once. Pushing is bound by the network round trip,
 * not by the machine, so a handful at a time cuts the wait without
 * opening dozens of SSH connections to the same host.
 */
export const PUSH_CONCURRENCY = 8;

export type SplitTarget = {
  name: string;
  prefix: string;
  gitRemote: string;
  branch: string;
};

export type PushOutcome = 'up to date' | 'new branch' | 'fast-forward' | 'forced update';

export type PushResult = SplitTarget & {
  sha: string;
  outcome?: PushOutcome;
  /** For an update, the old and new commits, as `git push` gives them. */
  range?: string;
  error?: string;
};

/** The splitsh-lite binary bundled for this machine. */
export function splitshBinary(platform = process.platform, arch = process.arch): string {
  return platform === 'darwin' && arch === 'arm64'
    ? resolve(__dirname, '../../../bin/splitsh-lite-darwin-arm64')
    : resolve(__dirname, `../../../bin/splitsh-lite-${platform}`);
}

/**
 * splitsh-lite caches what it has split in .git/splitsh.db, so splitting a
 * package again only walks the commits since the last split. The cache is
 * a single locked database, so the splits run one after the other.
 */
export function split(cwd: string, splitExec: string, prefix: string): string {
  let sha: string;

  try {
    sha = execFileSync(splitExec, [`--prefix=${prefix}`], { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
      .toString()
      .trim();
  } catch (error) {
    const stderr = (error as { stderr?: Buffer }).stderr?.toString().trim();
    throw new Error(`Could not split ${prefix}${stderr ? `: ${stderr}` : ''}`);
  }

  // splitsh-lite succeeds with no output for a prefix with no commits, and
  // pushing an empty sha to a branch would delete that branch.
  if (!/^[\da-f]{40}$/.test(sha)) {
    throw new Error(`Could not split ${prefix}: no commits touch it`);
  }

  return sha;
}

const OUTCOMES: Record<string, PushOutcome> = {
  '=': 'up to date',
  '*': 'new branch',
  ' ': 'fast-forward',
  '+': 'forced update',
};

/**
 * Reads the ref line of `git push --porcelain`: a flag, the refspec and a
 * summary, separated by tabs.
 */
export function parsePorcelain(stdout: string): { flag: string; summary: string } | null {
  const line = stdout.split('\n').find((l) => /^[ !*+=-]\t/.test(l));
  if (!line) return null;

  const [flag, , summary = ''] = line.split('\t');

  return { flag, summary: summary.trim() };
}

/**
 * Pushes the split commit straight to the package's repository. No remote is
 * added and nothing is fetched or checked out. Without force, git refuses a
 * push that is not a fast-forward, which is when the package's repository has
 * commits that are not in the monorepo. A dry run asks the repository what
 * would happen and changes nothing.
 */
export async function push(
  cwd: string,
  sha: string,
  target: SplitTarget,
  force: boolean,
  dryRun = false
): Promise<Pick<PushResult, 'outcome' | 'range'>> {
  if (!/^[\da-f]{40}$/.test(sha)) {
    throw new Error(`Refusing to push "${sha}" to ${target.name}: not a commit sha`);
  }

  const args = [
    'push',
    '--porcelain',
    ...(force ? ['--force'] : []),
    ...(dryRun ? ['--dry-run'] : []),
    target.gitRemote,
    `${sha}:refs/heads/${target.branch}`,
  ];

  let stdout: string;

  try {
    ({ stdout } = await execFileAsync('git', args, { cwd }));
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; message: string };
    const ref = parsePorcelain(failure.stdout ?? '');

    throw new Error(ref?.flag === '!' ? ref.summary : failure.stderr?.trim() || failure.message);
  }

  const ref = parsePorcelain(stdout);
  const outcome = ref ? OUTCOMES[ref.flag] : undefined;

  if (!ref || !outcome) {
    throw new Error(`Unexpected answer from git push: ${stdout.trim()}`);
  }

  return { outcome, range: outcome === 'fast-forward' || outcome === 'forced update' ? ref.summary.split(' ')[0] : undefined };
}

export async function pushAll(
  cwd: string,
  splits: Array<SplitTarget & { sha: string }>,
  force: boolean,
  { dryRun = false, concurrency = PUSH_CONCURRENCY } = {}
): Promise<PushResult[]> {
  const results: PushResult[] = Array.from({ length: splits.length });
  let next = 0;

  const worker = async () => {
    while (next < splits.length) {
      const i = next++;
      const item = splits[i];

      try {
        // eslint-disable-next-line no-await-in-loop
        results[i] = { ...item, ...(await push(cwd, item.sha, item, force, dryRun)) };
      } catch (error) {
        results[i] = { ...item, error: (error as Error).message };
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, splits.length) }, worker));

  return results;
}

/** One line for a package that was pushed, or would be. */
export function describePush(result: PushResult): string {
  const detail = result.range ? `${result.outcome} ${result.range}` : `${result.outcome}, ${result.sha.slice(0, 7)}`;

  return `${result.name} → ${result.branch}: ${detail}`;
}

export class MonorepoSplit implements Step<FlarumProviders> {
  type = 'Split monorepo changes to the respective cloned repos.';
  composable = false;
  exposes = [];
  force?: boolean;
  noInteraction?: boolean;
  dryRun?: boolean;

  constructor(force: boolean, noInteraction = false, dryRun = false) {
    this.force = force;
    this.noInteraction = noInteraction;
    this.dryRun = dryRun;
  }

  async run(fs: Store, paths: Paths, io: IO, _providers: FlarumProviders): Promise<Store> {
    const platform = process.platform;

    if (platform !== 'linux' && platform !== 'darwin') {
      io.error(`Your platform, "${platform}", is not supported. Split can only be run on linux and mac`, true);
      return fs;
    }

    if (
      this.force &&
      !this.dryRun &&
      !this.noInteraction &&
      !(await io.getParam({ type: 'confirm', name: 'confirm', initial: false, message: 'Are you sure you want to force split?' }))
    ) {
      io.error('Decided not to force push', true);
      return fs;
    }

    const splitExec = splitshBinary();

    const target = paths.requestedDir() ?? paths.package();

    // A dry run leaves the checkout alone, so it splits what is checked out.
    if (this.dryRun) {
      io.info('Dry run: splitting the checkout as it is, without pulling, and pushing nothing.', true);
    } else {
      await gitIn(target).pull();
    }

    const conf = getMonorepoConf(fs, paths);
    const targets: SplitTarget[] = [
      ...(conf.packages.npm ?? []).map((p) => ({ ...p, prefix: npmPath(p.name) })),
      ...(conf.packages.composer ?? []).map((p) => ({ ...p, prefix: composerPath(p.name) })),
      ...(conf.packages.extensions ?? []).map((p) => ({ ...p, prefix: extensionPath(p.name) })),
      ...(conf.packages.core ? [{ ...conf.packages.core, prefix: corePath(conf.packages.core.name) }] : []),
    ].map(({ name, gitRemote, mainBranch, prefix }) => ({ name, gitRemote, prefix, branch: mainBranch || 'main' }));

    const splits = targets.map((t) => ({ ...t, sha: split(target, splitExec, t.prefix) }));

    const results = await pushAll(target, splits, Boolean(this.force), { dryRun: this.dryRun });

    for (const r of results) {
      if (!r.error) io.info(`${this.dryRun ? 'Would push ' : ''}${describePush(r)}`, true);
    }

    const failed = results.filter((r) => r.error);

    if (failed.length > 0) {
      io.error(
        [
          `${this.dryRun ? 'Would not be able to push' : 'Could not push'} ${failed.length} of ${results.length} packages:`,
          ...failed.map((r) => `- ${r.name} (${r.gitRemote} ${r.branch}): ${r.error}`),
          this.force ? '' : 'A rejected push means that repository has commits that are not in the monorepo.',
        ]
          .filter(Boolean)
          .join('\n'),
        true
      );
    }

    return fs;
  }

  getExposed(): Record<string, unknown> {
    throw new Error('Method not implemented.');
  }
}
