import { simpleGit, SimpleGit, SimpleGitOptions } from 'simple-git';

/**
 * simple-git ignores the user's `GIT_AUTHOR_NAME`, `GIT_SSH_COMMAND` and the
 * like unless they are named.
 */
export function gitIn(dir: string, options: Partial<SimpleGitOptions> = {}): SimpleGit {
  return simpleGit(dir, { allowEnvironment: Object.keys(process.env), ...options });
}
