import chalk from 'chalk';
import fs from 'fs';
import path from 'path';
import { isMap, isScalar, parseDocument, YAMLMap } from 'yaml';
import { AdvancedContent, BaseUpgradeStep, GitCommit, Replacement } from '../../twopointoh/base';
import { guide, todoComment } from '../todo-comments';

/** Where an extension keeps its locale files when extend.php doesn't say. */
const LOCALE_FOLDERS = ['locale', 'resources/locale'];

/**
 * The English locale file of the extension at the root: in the folder
 * extend.php registers with the Locales extender, or in one of the usual ones.
 */
export function englishLocale(root: string): string {
  let folders = LOCALE_FOLDERS;

  try {
    const extend = fs.readFileSync(path.join(root, 'extend.php'), 'utf8');
    const registered = [...extend.matchAll(/Locales\(\s*__DIR__\s*\.\s*["']\/?([^"']+?)\/?["']/g)].map((m) => m[1]);

    folders = [...registered, ...LOCALE_FOLDERS];
  } catch {
    // No extend.php: look in the usual folders.
  }

  const folder = folders.find((f) => fs.existsSync(path.join(root, f, 'en.yml'))) ?? folders[0];

  return `${folder}/en.yml`;
}

const PATH = ['core', 'email', 'notification', 'types'];

export const LABEL_TODO =
  'Name this notification type for the email footer, in the style of core\'s "Replies to your posts". ' + guide('notifications');

/** A first guess at a type's name, from its key: postMentioned → Post mentioned. */
export function humanize(type: string): string {
  const words = type
    .replace(/([\da-z])([A-Z])/g, '$1 $2')
    .replace(/[^\dA-Za-z]+/g, ' ')
    .trim()
    .toLowerCase();

  return words.charAt(0).toUpperCase() + words.slice(1);
}

const yamlKey = (key: string) => (/^[\w-]+$/.test(key) ? key : JSON.stringify(key));

/** The indentation the file uses for one level: its first indented line's, or two spaces. */
function indentUnit(code: string): string {
  return /^( +)\S/m.exec(code)?.[1] ?? '  ';
}

/**
 * Adds core.email.notification.types.<type> to a locale file for each type
 * it doesn't name yet, with a name to start from and a TODO to write a
 * better one. The keys are added as text, inside a core: map the file may
 * already have, so the rest of the file keeps its formatting.
 *
 * Returns null when every type has a name, and throws when the file can't
 * take the keys.
 */
export function addTypeNames(file: string, code: string, types: string[]): { code: string; added: string[] } | null {
  const doc = parseDocument(code);

  if (doc.errors.length > 0) {
    throw new Error(`${file} is not valid YAML: ${doc.errors[0].message}`);
  }

  let map: YAMLMap | null = isMap(doc.contents) ? doc.contents : null;
  let depth = 0;

  if ((doc.contents !== null && !map) || map?.flow) {
    throw new Error(`${file} does not hold a map of translations.`);
  }

  while (map && depth < PATH.length) {
    const pair = map.items.find((item) => isScalar(item.key) && item.key.value === PATH[depth]);

    if (!pair) break;

    if (!isMap(pair.value) || pair.value.flow) {
      throw new Error(`${PATH.slice(0, depth + 1).join('.')} in ${file} is not a block map, so the notification types can't be added under it.`);
    }

    map = pair.value;
    depth++;
  }

  const named = depth === PATH.length ? map!.items.map((item) => (isScalar(item.key) ? String(item.key.value) : '')) : [];
  const added = [...new Set(types)].filter((type) => !named.includes(type));

  if (added.length === 0) return null;

  const unit = indentUnit(code);
  const lines = PATH.slice(depth).map((key, i) => `${unit.repeat(depth + i)}${key}:`);

  for (const type of added) {
    lines.push(unit.repeat(PATH.length) + todoComment(file, LABEL_TODO), `${unit.repeat(PATH.length)}${yamlKey(type)}: ${humanize(type)}`);
  }

  const block = lines.join('\n') + '\n';

  let updated: string;

  if (depth === 0) {
    const ending = code === '' || code.endsWith('\n\n') ? '' : code.endsWith('\n') ? '\n' : '\n\n';

    updated = code + ending + block;
  } else {
    const at = map!.range![1];
    const before = code.slice(0, at);

    updated = before + (before.endsWith('\n') ? '' : '\n') + block + code.slice(at);
  }

  // The keys went in as text: make sure the file still reads, and has them where core looks.
  const check = parseDocument(updated);

  if (check.errors.length > 0 || added.some((type) => !check.hasIn([...PATH, type]))) {
    throw new Error(`The notification types could not be added to ${file}: add core.email.notification.types.<type> by hand.`);
  }

  return { code: updated, added };
}

/**
 * Since Flarum 2.1, the footer of a notification email names the type, with
 * the translation core.email.notification.types.<type>, and leaves out a type
 * without one. This adds one for each type the extension emails.
 */
export default class NotificationTypes extends BaseUpgradeStep {
  type = 'Name the notification types the extension emails, for the email footer.';

  /** The types of the blueprints that are emailed. */
  protected types: string[] = [];

  /** Whether the types reached the locale file. */
  protected handled = false;

  /** The English locale file, found when the step starts. */
  protected locale = 'locale/en.yml';

  replacements(file: string): Replacement[] {
    if (file === this.locale) return [this.nameTypes()];
    if (file === 'composer.json') return [this.reportMissingLocale()];

    return [this.findTypes()];
  }

  /** The blueprints come first, then the locale file; composer.json only to say when there was none. */
  targets(): string[] {
    this.locale = englishLocale(this.root);

    return ['src/**/*.php', this.locale, 'composer.json'];
  }

  findTypes(): Replacement {
    return (file, code) => {
      const result = this.php!.run('upgrade.2-1.mailable-types', { file, code });

      for (const type of (result.types ?? []) as string[]) {
        if (!this.types.includes(type)) this.types.push(type);
      }

      for (const blueprint of (result.unknown ?? []) as string[]) {
        this.leaveTodo(
          file,
          `${blueprint} is emailed, but its getType() doesn't return a string: add core.email.notification.types.<type> to ${this.locale} for it.`
        );
      }

      return null;
    };
  }

  nameTypes(): Replacement {
    return (file, code) => {
      this.handled = true;

      if (this.types.length === 0) return null;

      const result = addTypeNames(file, code, this.types);

      return result ? { updated: result.code } : null;
    };
  }

  reportMissingLocale(): Replacement {
    return () => {
      if (this.types.length > 0 && !this.handled) {
        this.leaveTodo(
          this.locale,
          `There is no ${this.locale}: add core.email.notification.types.${this.types[0]}${this.types.length > 1 ? ' (and the other emailed types)' : ''} to your English locale file, so the email footer names it.`
        );
      }

      return null;
    };
  }

  /** Only the keys are added: the rest of the file stays as it was. */
  advancedContent(_file: string, _code: string): AdvancedContent {
    return null;
  }

  async updateCode(_file: string, _code: string, updated: string | AdvancedContent): Promise<string> {
    return updated as string;
  }

  gitCommit(): GitCommit {
    return {
      message: 'chore(2.1): name the emailed notification types for the email footer',
      description: 'Add core.email.notification.types.<type> to the English locale for each notification type the extension emails.',
    };
  }

  pauseMessage(): string {
    const readMore = chalk.dim(`Read more: ${guide('notifications')}`);

    return `The email footer now names the notification type, with core.email.notification.types.<type>, and leaves out a type without one.
                     ${this.locale} now has a name for each type the extension emails, made from its key and marked with a @TODO:
                     write it as core does, such as "Replies to your posts", and remove the comment.
                     ${readMore}`;
  }
}
