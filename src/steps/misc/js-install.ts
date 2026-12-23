import { execSync } from 'child_process';
import { Store } from 'mem-fs';
import { IO } from 'boilersmith/io';
import { Paths } from 'boilersmith/paths';
import { DefaultProviders, Step } from 'boilersmith/step-manager';

/**
 * Installs the JS dependencies with the package manager that was picked when
 * the extension was generated, which `init` hands over as `jsPackageManager`.
 */
export class JsInstall implements Step {
  type = 'Install JS dependencies';

  composable = false;

  async run(fs: Store, paths: Paths, io: IO, _providers: DefaultProviders): Promise<Store> {
    const packageManager = await io.getParam<string>({
      name: 'jsPackageManager',
      type: 'select',
      message: 'JS Package Manager',
      initial: 0,
      choices: [
        { title: 'Yarn', value: 'yarn' },
        { title: 'NPM', value: 'npm' },
      ],
    });

    execSync(`${packageManager === 'npm' ? 'npm' : 'yarn'} install`, { cwd: paths.package('js') });

    return fs;
  }

  exposes = [];

  getExposed(): Record<string, unknown> {
    return {};
  }
}
