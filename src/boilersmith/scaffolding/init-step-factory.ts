import { Store } from 'mem-fs';
import { IO } from 'boilersmith/io';
import { Paths } from '../paths';
import { DefaultProviders, Step } from '../step-manager';
import { renameKeys } from '../utils/rename-keys';
import { applyModule, Module, ModuleStatusCache, promptModulesEnabled, setModuleValue } from './module';
import { getParamName, promptParamValues, TemplateParam } from './template-param';
import { ExcludeScaffoldingFunc } from './scaffolder';

export function initStepFactory<MN extends string, Providers extends DefaultProviders>(
  scaffoldDir: string,
  modules: Module<MN>[],
  templateParams: TemplateParam[],
  excludeScaffoldingFunc?: ExcludeScaffoldingFunc,
  moduleStatusCache?: ModuleStatusCache<MN>
): Step<Providers> {
  let modulesEnabled: Record<string, boolean>;
  let paramVals: Record<string, unknown>;

  return {
    type: 'Generate package skeleton',

    composable: true,

    async run<Providers>(fs: Store, paths: Paths, io: IO, _providers: Providers): Promise<Store> {
      paramVals = await promptParamValues(templateParams, paths, io);
      modulesEnabled = await promptModulesEnabled(modules, io);

      const excludeScaffolding = excludeScaffoldingFunc ? excludeScaffoldingFunc(fs, paths) : { files: [], configKeys: {} };

      for (const m of modules) {
        if (modulesEnabled[m.name] && (!m.togglable || !m.dependsOn.some((dep) => !modulesEnabled[dep]))) {
          applyModule(m, modulesEnabled, paramVals, scaffoldDir, fs, paths, excludeScaffolding, true);
        }
      }

      if (moduleStatusCache) {
        modules.forEach((m) => {
          setModuleValue(m, modulesEnabled[m.name], fs, paths, moduleStatusCache);
        });
      }

      return fs;
    },

    // The answers too, so that later steps act on them, such as installing
    // the JS dependencies with the package manager that was chosen.
    exposes: [...modules.map((m) => `modules.${m.name}`), ...templateParams.map((p) => `params.${getParamName(p)}`)],

    getExposed(_paths: Paths, _paramProvider: IO): Record<string, unknown> {
      return { ...renameKeys(modulesEnabled, (k) => `modules.${k}`), ...renameKeys(paramVals, (k) => `params.${k}`) };
    },
  };
}
