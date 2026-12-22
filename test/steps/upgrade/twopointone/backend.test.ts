import path from 'path';
import { PhpSubsystemProvider } from '../../../../src/providers/php-provider';
import AccessTokens from '../../../../src/steps/upgrade/twopointone/backend/access-tokens';
import RequiredOnUpdate, { TODO as REQUIRED_TODO } from '../../../../src/steps/upgrade/twopointone/backend/required-on-update';
import Stratigility from '../../../../src/steps/upgrade/twopointone/backend/stratigility';
import Dependencies from '../../../../src/steps/upgrade/twopointone/dependencies';

const php = new PhpSubsystemProvider(path.resolve(__dirname, '../../../../php-subsystem/index.php'));

/** A step, with the PHP subsystem it would get when run. */
function make<T>(Step: new (...args: any[]) => T): T {
  const step = new Step({} as any, '/extension', 1, 1, false);
  (step as any).php = php;

  return step;
}

/** The file as a step writes it back. */
async function apply(step: any, file: string, code: string): Promise<string> {
  const result = await step.applyReplacements(file, code, step.advancedContent(file, code));

  return result.updated as string;
}

const deprecations = (code: string, file = 'src/Listener.php'): string => php.run('upgrade.2-1.deprecations', { file, code }).code;

describe('the 2.1 dependencies step', () => {
  const upgrade = async (composer: Record<string, any>) => {
    const step = make(Dependencies);
    const updated = JSON.parse(await apply(step, 'composer.json', JSON.stringify(composer, null, 4)));

    return { composer: updated, todos: (step as any).followUps, notes: step.pauseMessage() };
  };

  it('requires Flarum 2.1, and the testing and PHPStan packages for it', async () => {
    const { composer } = await upgrade({
      require: { 'flarum/core': '^2.0', 'flarum/tags': '*' },
      'require-dev': { 'flarum/testing': '^2.0', 'flarum/phpstan': '^2.0.0' },
    });

    expect(composer.require).toEqual({ 'flarum/core': '^2.1', 'flarum/tags': '*' });
    expect(composer['require-dev']).toEqual({ 'flarum/testing': '^2.1', 'flarum/phpstan': '^2.1' });
  });

  it('replaces a 2.0 prerelease constraint', async () => {
    const { composer } = await upgrade({ require: { 'flarum/core': '^2.0.0-beta.3' } });

    expect(composer.require['flarum/core']).toBe('^2.1');
  });

  it('keeps a constraint that already asks for a later release, and says so', async () => {
    const { composer, notes } = await upgrade({ require: { 'flarum/core': '^2.2' } });

    expect(composer.require['flarum/core']).toBe('^2.2');
    expect(notes).toContain('newer versions than Flarum 2.1 needs: flarum/core ^2.2');
  });

  it('adds nothing the extension did not require', async () => {
    const { composer } = await upgrade({ require: { 'flarum/core': '^2.0' } });

    expect(composer).toEqual({ require: { 'flarum/core': '^2.1' } });
  });

  it('points out a fof/pwa older than Flarum 2.1 allows', async () => {
    const { todos } = await upgrade({ require: { 'flarum/core': '^2.0', 'fof/pwa': '^2.0' } });

    expect(todos).toHaveLength(1);
    expect(todos[0].text).toContain('fof/pwa');
  });

  it('brings the frontend tooling up to what Flarum 2.1 builds with', async () => {
    const step = make(Dependencies);
    jest.spyOn(step as any, 'hasTsConfig').mockReturnValue(true);
    jest.spyOn(step as any, 'packageManager').mockReturnValue('yarn');

    const pkg = JSON.parse(
      await apply(
        step,
        'js/package.json',
        JSON.stringify({
          devDependencies: { 'flarum-webpack-config': '^3.0.0', prettier: '^2.8.0', typescript: '^5.9.3', 'typescript-coverage-report': '^0.6.1' },
        })
      )
    );

    expect(pkg.devDependencies).toMatchObject({
      'flarum-webpack-config': '^3.1.0',
      prettier: '^3.9.10',
      typescript: '^5.9.3',
      'typescript-coverage-report': '^2.1.2',
    });
  });
});

describe('the 2.1 deprecations step', () => {
  const listener = (uses: string, body: string) => `<?php

namespace Acme\\Thing;

${uses}

class Listener
{
    public function handle(): void
    {
${body}
    }
}
`;

  it('reads a remember token lifetime with lifetime()', () => {
    const code = deprecations(
      listener('use Flarum\\Http\\RememberAccessToken;', '        $lifetime = RememberAccessToken::rememberCookieLifeTime();')
    );

    expect(code).toContain('$lifetime = RememberAccessToken::lifetime();');
  });

  it('marks the assets dirty rather than flushing them', () => {
    const code = deprecations(listener('use Flarum\\Frontend\\AssetManager;', '        $this->assets->flushJs();'));

    expect(code).toContain('$this->assets->markDirty();');
  });

  it('marks them dirty once where it flushed both CSS and JS', () => {
    const code = deprecations(listener('', '        $this->flushCss();\n        $this->flushJs();\n        $this->other();'));

    expect(code.match(/markDirty/g)).toHaveLength(1);
    expect(code).toContain('$this->markDirty();\n        $this->other();');
  });

  it('adds no second markDirty() right after one the code already makes', () => {
    const code = deprecations(listener('', '        $this->markDirty();\n        $this->flushJs();'));

    expect(code.match(/markDirty/g)).toHaveLength(1);
  });

  it('leaves a flush that takes arguments, which is not the deprecated one', () => {
    const body = '        $this->cache->flushJs($key);';

    expect(deprecations(listener('', body))).toContain(body);
  });

  it('computes the dark body background with DarkBodyBackground, importing it in place of FrontendServiceProvider', () => {
    const code = deprecations(
      listener(
        'use Flarum\\Foundation\\Config;\nuse Flarum\\Frontend\\FrontendServiceProvider;',
        "        $bg = FrontendServiceProvider::computeDarkBodyBg('#fff');"
      )
    );

    expect(code).toContain("$bg = DarkBodyBackground::cssColor('#fff');");
    expect(code).toContain('use Flarum\\Foundation\\Config;\nuse Flarum\\Frontend\\DarkBodyBackground;\n');
    expect(code).not.toContain('FrontendServiceProvider');
  });

  it('keeps the FrontendServiceProvider import while something else uses it', () => {
    const code = deprecations(
      listener(
        'use Flarum\\Frontend\\FrontendServiceProvider;',
        "        $bg = FrontendServiceProvider::computeDarkBodyBg('#fff');\n        $this->app->register(FrontendServiceProvider::class);"
      )
    );

    expect(code).toContain('use Flarum\\Frontend\\FrontendServiceProvider;');
    expect(code).toContain('use Flarum\\Frontend\\DarkBodyBackground;');
  });

  it('keeps a fully qualified name fully qualified', () => {
    const code = deprecations(listener('', "        $bg = \\Flarum\\Frontend\\FrontendServiceProvider::computeDarkBodyBg('#fff');"));

    expect(code).toContain("$bg = \\Flarum\\Frontend\\DarkBodyBackground::cssColor('#fff');");
    expect(code).not.toContain('use Flarum\\Frontend\\DarkBodyBackground;');
  });

  it('leaves a computeDarkBodyBg() of another class alone', () => {
    const body = "        $bg = Colors::computeDarkBodyBg('#fff');";

    expect(deprecations(listener('use Acme\\Thing\\Colors;', body))).toContain(body);
  });

  it('leaves code without deprecated calls exactly as it was', () => {
    const code = listener('use Flarum\\Http\\RememberAccessToken;', '        $lifetime   =  RememberAccessToken::lifetime();');

    expect(deprecations(code)).toBe(code);
  });
});

describe('the 2.1 access tokens step', () => {
  const provider = (register: string, uses = 'use Acme\\Thing\\Tokens\\DeveloperToken;\nuse Flarum\\Http\\AccessToken;') => `<?php

namespace Acme\\Thing;

${uses}
use Flarum\\Foundation\\AbstractServiceProvider;

class ThingServiceProvider extends AbstractServiceProvider
{
    public function register()
    {
${register}
    }
}
`;

  const extendPhp = `<?php

namespace Acme\\Thing;

use Flarum\\Extend;

return [
    (new Extend\\Frontend('forum'))
        ->js(__DIR__.'/js/dist/forum.js'),
];
`;

  it('takes out the setModel() call and the imports only it used', () => {
    const result = php.run('upgrade.2-1.access-tokens', {
      file: 'src/ThingServiceProvider.php',
      code: provider("        AccessToken::setModel('developer', DeveloperToken::class);"),
    });

    expect(result.tokens).toEqual(['Acme\\Thing\\Tokens\\DeveloperToken']);
    expect(result.code).not.toContain('setModel');
    expect(result.code).not.toContain('use Acme\\Thing\\Tokens\\DeveloperToken;');
    expect(result.code).not.toContain('use Flarum\\Http\\AccessToken;');
  });

  it('leaves Post::setModel(), and a token model it cannot name', () => {
    const register = "        Post::setModel('thing', ThingPost::class);\n        AccessToken::setModel('dynamic', $class);";
    const result = php.run('upgrade.2-1.access-tokens', {
      file: 'src/ThingServiceProvider.php',
      code: provider(register, 'use Flarum\\Http\\AccessToken;\nuse Flarum\\Post\\Post;'),
    });

    expect(result.tokens).toBeUndefined();
    expect(result.code).toContain(register);
  });

  it('registers the tokens with the AccessToken extender in extend.php', async () => {
    const step = make(AccessTokens);

    await apply(step, 'src/ThingServiceProvider.php', provider("        AccessToken::setModel('developer', DeveloperToken::class);"));
    const updated = await apply(step, 'extend.php', extendPhp);

    expect(updated).toContain(`return [
    (new Extend\\Frontend('forum'))
        ->js(__DIR__.'/js/dist/forum.js'),
    (new Extend\\AccessToken())
        ->type(Tokens\\DeveloperToken::class),
];`);
  });

  it('leaves extend.php alone when no token was registered', async () => {
    const step = make(AccessTokens);

    expect(await apply(step, 'extend.php', extendPhp)).toBe(extendPhp);
  });
});

describe('the 2.1 requiredOnUpdate step', () => {
  const resource = (fields: string) => `<?php

namespace Acme\\Thing\\Api;

class ThingResource
{
    public function fields(): array
    {
        return [
${fields}
        ];
    }
}
`;

  it("keeps 2.0's behaviour with requiredOnCreate(), and leaves a @TODO above the call", async () => {
    const code = await apply(
      make(RequiredOnUpdate),
      'src/Api/ThingResource.php',
      resource("            Schema\\Str::make('title')\n                ->writable()\n                ->requiredOnUpdate(),")
    );

    expect(code).toContain(`            Schema\\Str::make('title')
                ->writable()
                // @TODO: ${REQUIRED_TODO}
                ->requiredOnCreate(),`);
  });

  it('marks a field written on one line above that line', async () => {
    const code = await apply(
      make(RequiredOnUpdate),
      'src/Api/ThingResource.php',
      resource("            Schema\\Str::make('title')->requiredOnUpdate(),")
    );

    expect(code).toContain(`            // @TODO: ${REQUIRED_TODO}\n            Schema\\Str::make('title')->requiredOnCreate(),`);
  });

  it('leaves requiredOnUpdateWith(), which always applied on update', async () => {
    const original = resource("            Schema\\Str::make('title')->requiredOnUpdateWith(['body']),");

    expect(await apply(make(RequiredOnUpdate), 'src/Api/ThingResource.php', original)).toBe(original);
  });

  it('finds the calls in every file it reads', async () => {
    const step = make(RequiredOnUpdate);
    const original = resource("            Schema\\Str::make('title')->requiredOnUpdate(),");

    await apply(step, 'src/Api/OneResource.php', original);

    expect(await apply(step, 'src/Api/TwoResource.php', original)).toContain('requiredOnCreate()');
  });
});

describe('the 2.1 Stratigility step', () => {
  it('uses the Laminas classes in place of the Zend aliases, and the NotFoundHandler handler', async () => {
    const code = await apply(
      make(Stratigility),
      'src/Middleware.php',
      `<?php

use Zend\\Stratigility\\MiddlewarePipe;
use Zend\\Stratigility\\Middleware\\NotFoundHandler;
use function Zend\\Stratigility\\path;
`
    );

    expect(code).toBe(`<?php

use Laminas\\Stratigility\\MiddlewarePipe;
use Laminas\\Stratigility\\Handler\\NotFoundHandler;
use function Laminas\\Stratigility\\path;
`);
  });

  it('marks a handler constructed with a callable, which now takes a response factory', async () => {
    const code = await apply(
      make(Stratigility),
      'src/Middleware.php',
      `<?php

use Laminas\\Stratigility\\Middleware\\ErrorHandler;

$handler = new ErrorHandler(fn () => new Response());
`
    );

    expect(code).toMatch(
      /\/\/ @TODO: Stratigility 4 constructs this with a Psr\\Http\\Message\\ResponseFactoryInterface.*\n\$handler = new ErrorHandler/
    );
  });

  it("leaves a class of another library that's called ErrorHandler", async () => {
    const original = `<?php

use Flarum\\Foundation\\ErrorHandling\\ErrorHandler;

$handler = new ErrorHandler();
`;

    expect(await apply(make(Stratigility), 'src/Middleware.php', original)).toBe(original);
  });

  it('points out a direct requirement on Stratigility 3', async () => {
    const step = make(Stratigility);

    await apply(step, 'composer.json', JSON.stringify({ require: { 'laminas/laminas-stratigility': '^3.0' } }));

    expect((step as any).followUps[0].text).toContain('laminas/laminas-stratigility ^4');
  });
});
