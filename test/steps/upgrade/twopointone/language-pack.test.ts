import fs from 'fs';
import os from 'os';
import path from 'path';
import { PhpSubsystemProvider } from '../../../../src/providers/php-provider';
import LanguagePack from '../../../../src/steps/upgrade/twopointone/backend/language-pack';

const php = new PhpSubsystemProvider(path.resolve(__dirname, '../../../../php-subsystem/index.php'));

const localePack = (extra: Record<string, any> = {}) => ({
  name: 'acme/lang-klingon',
  require: { 'flarum/core': '^2.1' },
  extra: { 'flarum-extension': { title: 'Klingon' }, 'flarum-locale': { code: 'tlh', title: 'tlhIngan Hol' }, ...extra },
});

/** Runs the step on extend.php, then composer.json, as it would in an extension. */
async function upgrade(composer: Record<string, any>, extend: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'upgrade-2-1-lang-'));
  fs.writeFileSync(path.join(root, 'composer.json'), JSON.stringify(composer, null, 4));

  const step = new LanguagePack({} as any, root, 1, 1, false);
  (step as any).php = php;

  const run = async (file: string, code: string) => {
    const result = await step.applyReplacements(file, code, step.advancedContent(file, code));

    return (result.updated as string | null) ?? code;
  };

  const updatedExtend = await run('extend.php', extend);
  const updatedComposer = JSON.parse(await run('composer.json', JSON.stringify(composer, null, 4)));

  return {
    extend: updatedExtend,
    composer: updatedComposer,
    todos: (step as any).followUps.map((t: any) => t.text) as string[],
    notes: step.pauseMessage(),
  };
}

describe('the 2.1 language pack step', () => {
  it('declares the code and title on the extender, and takes them out of composer.json', async () => {
    const { extend, composer, todos } = await upgrade(localePack(), '<?php\n\nreturn new Flarum\\Extend\\LanguagePack();\n');

    expect(extend).toBe("<?php\n\nreturn (new Flarum\\Extend\\LanguagePack())\n    ->code('tlh')\n    ->title('tlhIngan Hol');\n");
    expect(composer.extra).toEqual({ 'flarum-extension': { title: 'Klingon', category: 'language' } });
    expect(todos).toEqual([]);
  });

  it('moves the direction too, keeps tabs, and resolves imported names', async () => {
    const { extend } = await upgrade(
      localePack({ 'flarum-locale': { code: 'ar', title: 'العربية', direction: 'rtl' } }),
      "<?php\n\nuse Flarum\\Extend;\n\nreturn [\n\tnew Extend\\LanguagePack('/translations'),\n];\n"
    );

    expect(extend).toBe(
      "<?php\n\nuse Flarum\\Extend;\n\nreturn [\n\t(new Extend\\LanguagePack('/translations'))\n\t\t->code('ar')\n\t\t->title('العربية')\n\t\t->direction('rtl'),\n];\n"
    );
  });

  it('adds only the calls the extender does not make yet', async () => {
    const { extend, composer } = await upgrade(localePack(), "<?php\n\nreturn (new Flarum\\Extend\\LanguagePack())\n    ->code('tlh');\n");

    expect(extend).toBe("<?php\n\nreturn (new Flarum\\Extend\\LanguagePack())\n    ->code('tlh')\n    ->title('tlhIngan Hol');\n");
    expect(composer.extra['flarum-locale']).toBeUndefined();
  });

  it("escapes the title's quotes", async () => {
    const { extend } = await upgrade(
      localePack({ 'flarum-locale': { code: 'xx', title: "It's \\ fine" } }),
      '<?php\n\nreturn new Flarum\\Extend\\LanguagePack();\n'
    );

    expect(extend).toContain("->title('It\\'s \\\\ fine')");
  });

  it.each([
    [undefined, '^2.1'],
    ['^2.0', '^2.1'],
    ['^2.2', '^2.2'],
  ])("requires flarum-lang/utils 2.1 for its extender's methods (was %s)", async (was, expected) => {
    const composer = localePack();
    if (was) (composer.require as Record<string, string>)['flarum-lang/utils'] = was;

    const { extend, composer: updated } = await upgrade(
      composer,
      "<?php\n\nreturn [\n    new FlarumLang\\Utils\\Extend\\LanguagePackWithVariants([\n        'label' => 'Style',\n    ]),\n];\n"
    );

    expect(extend).toContain(
      "    (new FlarumLang\\Utils\\Extend\\LanguagePackWithVariants([\n        'label' => 'Style',\n    ]))\n        ->code('tlh')\n        ->title('tlhIngan Hol'),\n"
    );
    expect(updated.require['flarum-lang/utils']).toBe(expected);
  });

  it('leaves composer.json the locale when the extender may not have the methods, and says so', async () => {
    const extend = '<?php\n\nreturn [new Acme\\Lang\\CustomLanguagePack()];\n';
    const { extend: updated, composer, todos } = await upgrade(localePack(), extend);

    expect(updated).toBe(extend);
    expect(composer.extra['flarum-locale']).toEqual({ code: 'tlh', title: 'tlhIngan Hol' });
    expect(composer.extra['flarum-extension'].category).toBe('language');
    expect(todos).toEqual([expect.stringContaining('Acme\\Lang\\CustomLanguagePack. If it has code() and title()')]);
  });

  it('says so when extend.php has no LanguagePack extender', async () => {
    const { composer, todos } = await upgrade(localePack(), '<?php\n\nreturn [];\n');

    expect(composer.extra['flarum-locale']).toBeDefined();
    expect(todos).toEqual([expect.stringContaining('No LanguagePack extender was found')]);
  });

  it('asks for the language category rather than replacing another', async () => {
    const { composer, todos } = await upgrade(
      localePack({ 'flarum-extension': { title: 'Klingon', category: 'feature' } }),
      '<?php\n\nreturn new Flarum\\Extend\\LanguagePack();\n'
    );

    expect(composer.extra['flarum-extension'].category).toBe('feature');
    expect(todos).toEqual([expect.stringContaining('has the "feature" category')]);
  });

  it('changes nothing in an extension that is not a language pack', async () => {
    const composer = { name: 'acme/rockets', extra: { 'flarum-extension': { title: 'Rockets' } } };
    const extend = "<?php\n\nreturn [new Flarum\\Extend\\Frontend('forum')];\n";

    const result = await upgrade(composer, extend);

    expect(result.extend).toBe(extend);
    expect(result.composer).toEqual(composer);
  });

  it('changes nothing in a language pack already declared on its extender', async () => {
    const composer = { name: 'acme/lang-klingon', extra: { 'flarum-extension': { title: 'Klingon', category: 'language' } } };
    const extend = "<?php\n\nreturn (new Flarum\\Extend\\LanguagePack())\n    ->code('tlh')\n    ->title('tlhIngan Hol');\n";

    const result = await upgrade(composer, extend);

    expect(result.extend).toBe(extend);
    expect(result.composer).toEqual(composer);
    expect(result.todos).toEqual([]);
  });
});
