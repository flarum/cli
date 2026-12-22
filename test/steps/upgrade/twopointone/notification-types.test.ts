import fs from 'fs';
import os from 'os';
import path from 'path';
import { PhpSubsystemProvider } from '../../../../src/providers/php-provider';
import NotificationTypes, {
  addTypeNames,
  englishLocale,
  humanize,
  LABEL_TODO,
} from '../../../../src/steps/upgrade/twopointone/backend/notification-types';

const php = new PhpSubsystemProvider(path.resolve(__dirname, '../../../../php-subsystem/index.php'));

const TODO = `# @TODO: ${LABEL_TODO}`;

const blueprint = (type: string, mailable = true, returns = `'${type}'`) => `<?php

namespace Acme\\Interstellar\\Notification;

use Flarum\\Notification\\Blueprint\\BlueprintInterface;
use Flarum\\Notification\\MailableInterface;

class LaunchBlueprint implements BlueprintInterface${mailable ? ', MailableInterface' : ''}
{
    public static function getType(): string
    {
        return ${returns};
    }
}
`;

/** Runs the step over the files in order, as it would in an extension. */
async function upgrade(files: Record<string, string>) {
  const step = new NotificationTypes({} as any, '/extension', 1, 1, false);
  (step as any).php = php;

  const out: Record<string, string> = {};

  for (const [file, code] of Object.entries(files)) {
    // eslint-disable-next-line no-await-in-loop
    const result = await step.applyReplacements(file, code, step.advancedContent(file, code));
    out[file] = (result.updated as string | null) ?? code;
  }

  return { files: out, todos: (step as any).followUps.map((t: any) => t.text) as string[] };
}

describe('the 2.1 notification types step', () => {
  it('names each emailed type in the English locale, under a new core: map', async () => {
    const { files } = await upgrade({
      'src/Notification/LaunchBlueprint.php': blueprint('rocketLaunched'),
      'src/Notification/QuietBlueprint.php': blueprint('rocketQuiet', false),
      'locale/en.yml': 'acme-interstellar:\n  forum:\n    launch: Launch\n',
      'composer.json': '{}',
    });

    expect(files['locale/en.yml']).toBe(
      `acme-interstellar:\n  forum:\n    launch: Launch\n\ncore:\n  email:\n    notification:\n      types:\n        ${TODO}\n        rocketLaunched: Rocket launched\n`
    );
  });

  it('adds to the core: map the file already has, in its indentation, keeping what follows', async () => {
    const code = `acme-interstellar:
    forum:
        launch: Launch

core:
    email:
        notification:
            types:
                rocketLanded: Rocket landings # named already

# Comments at the end stay at the end.
zed: z
`;
    const result = addTypeNames('locale/en.yml', code, ['rocketLanded', 'rocketLaunched', 'rocketLaunched'])!;

    expect(result.added).toEqual(['rocketLaunched']);
    expect(result.code).toBe(
      code.replace('# named already\n', `# named already\n                ${TODO}\n                rocketLaunched: Rocket launched\n`)
    );
  });

  it('adds the missing levels under a core: map that has other keys', () => {
    const code = 'core:\n  forum:\n    index:\n      title: Rockets\n';

    expect(addTypeNames('locale/en.yml', code, ['rocketLaunched'])!.code).toBe(
      `core:\n  forum:\n    index:\n      title: Rockets\n  email:\n    notification:\n      types:\n        ${TODO}\n        rocketLaunched: Rocket launched\n`
    );
  });

  it('changes nothing when every type is named', () => {
    expect(
      addTypeNames('locale/en.yml', 'core:\n  email:\n    notification:\n      types:\n        rocketLaunched: Launches\n', ['rocketLaunched'])
    ).toBeNull();
  });

  it('starts an empty locale file, and one without a final newline', () => {
    expect(addTypeNames('locale/en.yml', '', ['a'])!.code).toBe(`core:\n  email:\n    notification:\n      types:\n        ${TODO}\n        a: A\n`);
    expect(addTypeNames('locale/en.yml', 'x: y', ['a'])!.code).toMatch(/^x: y\n\ncore:\n/);
  });

  it('refuses a file where the keys cannot go', () => {
    expect(() => addTypeNames('locale/en.yml', 'core: Core\n', ['a'])).toThrow('core in locale/en.yml is not a block map');
    expect(() => addTypeNames('locale/en.yml', 'core: { forum: { a: b } }\n', ['a'])).toThrow('is not a block map');
    expect(() => addTypeNames('locale/en.yml', '{ a: b }\n', ['a'])).toThrow('does not hold a map');
    expect(() => addTypeNames('locale/en.yml', 'a: [\n', ['a'])).toThrow('is not valid YAML');
  });

  it.each([
    ['postMentioned', 'Post mentioned'],
    ['newPost', 'New post'],
    ['acme_rocket.launched', 'Acme rocket launched'],
  ])('humanizes %s', (type, name) => {
    expect(humanize(type)).toBe(name);
  });

  it('quotes a key YAML would misread', () => {
    expect(addTypeNames('locale/en.yml', '', ['acme:launch'])!.code).toContain('        "acme:launch": Acme launch\n');
  });

  it('says so when a blueprint type is not a string, or there is no English locale', async () => {
    const { todos } = await upgrade({
      'src/Notification/LaunchBlueprint.php': blueprint('rocketLaunched', true, 'self::TYPE'),
      'src/Notification/OtherBlueprint.php': blueprint('rocketLanded').replace('LaunchBlueprint', 'OtherBlueprint'),
      'composer.json': '{}',
    });

    expect(todos).toEqual([
      expect.stringContaining("Acme\\Interstellar\\Notification\\LaunchBlueprint is emailed, but its getType() doesn't return a string"),
      expect.stringContaining('There is no locale/en.yml: add core.email.notification.types.rocketLanded'),
    ]);
  });

  it('changes nothing in an extension that emails nothing', async () => {
    const locale = 'acme-interstellar:\n  forum: {}\n';
    const { files, todos } = await upgrade({ 'src/Users.php': '<?php\n\nclass Users {}\n', 'locale/en.yml': locale, 'composer.json': '{}' });

    expect(files['locale/en.yml']).toBe(locale);
    expect(todos).toEqual([]);
  });

  it.each([
    [
      'the folder extend.php registers',
      "new Extend\\Locales(__DIR__.'/resources/locale')",
      ['resources/locale/en.yml', 'locale/en.yml'],
      'resources/locale/en.yml',
    ],
    ['locale/, without a Locales extender', '', ['locale/en.yml'], 'locale/en.yml'],
    ['resources/locale/, without a Locales extender', '', ['resources/locale/en.yml'], 'resources/locale/en.yml'],
    ['locale/ when there is none', '', [], 'locale/en.yml'],
  ])('finds the English locale in %s', (_, extender, files, expected) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'upgrade-2-1-locale-'));
    fs.writeFileSync(path.join(root, 'extend.php'), `<?php\n\nreturn [${extender}];\n`);

    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), 'a: b\n');
    }

    expect(englishLocale(root)).toBe(expected);
  });
});
