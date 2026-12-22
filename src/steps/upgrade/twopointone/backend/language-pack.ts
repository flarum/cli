import chalk from 'chalk';
import fs from 'fs';
import path from 'path';
import { BaseUpgradeStep, GitCommit, Replacement } from '../../twopointoh/base';
import { asksForNewer } from '../../twopointoh/dependencies';
import { guide } from '../todo-comments';

type Locale = { code?: string; title?: string; direction?: string };

const UTILS = 'flarum-lang/utils';
const UTILS_EXTENDER = 'FlarumLang\\Utils\\Extend\\LanguagePackWithVariants';
const UTILS_VERSION = '^2.1';

/**
 * Since Flarum 2.1, a language pack declares its code, title and direction on
 * its LanguagePack extender, rather than under "extra.flarum-locale" in
 * composer.json, which goes in 3.0. It also has the language category, so the
 * admin dashboard lists it with the other languages.
 */
export default class LanguagePack extends BaseUpgradeStep {
  type = 'Declare the language pack on its LanguagePack extender.';

  /** "extra.flarum-locale", as composer.json had it before this step. */
  protected locale: Locale | null = null;

  /** The extenders the locale was declared on. */
  protected converted: string[] = [];

  replacements(file: string): Replacement[] {
    switch (file) {
      case 'extend.php':
        return [this.declareOnExtender()];
      case 'composer.json':
        return [this.updateComposerJson()];
      default:
        return [];
    }
  }

  /** extend.php comes first: composer.json only loses the locale once the extender has it. */
  targets(): string[] {
    return ['extend.php', 'composer.json'];
  }

  declareOnExtender(): Replacement {
    return (file, code) => {
      const composer = JSON.parse(fs.readFileSync(path.join(this.root, 'composer.json'), 'utf8'));
      const locale = composer.extra?.['flarum-locale'];

      if (!locale || typeof locale !== 'object') return null;

      this.locale = locale;

      const result = this.php!.run('upgrade.2-1.language-pack', { file, code, data: { locale } });

      this.converted = result.converted ?? [];

      if (this.converted.length === 0) {
        const extenders = (result.others ?? []) as string[];

        this.leaveTodo(
          'composer.json',
          extenders.length > 0
            ? `extend.php declares the language pack with ${extenders.join(', ')}. If it has code() and title(), declare the locale there and remove "extra.flarum-locale".`
            : 'No LanguagePack extender was found in extend.php: declare the locale on it with code() and title(), and remove "extra.flarum-locale".'
        );

        return null;
      }

      return result.code === code ? null : { updated: result.code };
    };
  }

  updateComposerJson(): Replacement {
    return (_file, _code, advanced) => {
      const composer = advanced as Record<string, any>;
      const extra = composer.extra ?? {};
      const isLanguagePack = this.locale !== null || extra['flarum-extension']?.category === 'language';

      if (!isLanguagePack) return null;

      if (this.converted.length > 0) {
        delete extra['flarum-locale'];
      }

      if (this.converted.includes(UTILS_EXTENDER)) {
        composer.require ??= {};
        const require = composer.require;

        if (!require[UTILS] || !asksForNewer(String(require[UTILS]), UTILS_VERSION)) {
          require[UTILS] = UTILS_VERSION;
        }
      }

      extra['flarum-extension'] ??= {};
      const extension = extra['flarum-extension'];

      if (!extension.category) {
        extension.category = 'language';
      } else if (extension.category !== 'language') {
        this.leaveTodo(
          'composer.json',
          `This language pack has the "${extension.category}" category: give it the "language" category, so the admin dashboard lists it with the other languages.`
        );
      }

      composer.extra = extra;

      return { updated: composer };
    };
  }

  gitCommit(): GitCommit {
    return {
      message: 'chore(2.1): declare the language pack on its LanguagePack extender',
      description:
        'Declare the code, title and direction with code(), title() and direction() rather than "extra.flarum-locale" in composer.json, and give the language pack the language category.',
    };
  }

  pauseMessage(): string {
    const readMore = chalk.dim(`Read more: ${guide('language-packs')}`);
    const utils = this.converted.includes(UTILS_EXTENDER)
      ? `\n                     ${UTILS} is required at ${UTILS_VERSION}, the first version whose extender has these methods.`
      : '';

    return `The language pack's code and title are now declared on its extender in extend.php, with code() and title(), rather than in composer.json.
                     Those methods need Flarum 2.1: a language pack that must still support Flarum 2.0 should keep "extra.flarum-locale".${utils}
                     A right-to-left language should also call ->direction('rtl').
                     ${readMore}`;
  }
}
