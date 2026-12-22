import fs from 'fs';
import os from 'os';
import path from 'path';
import { PhpSubsystemProvider } from '../../../src/providers/php-provider';
import Search, { implementsGambitInterface, matchesToValue, withoutGambitInterface } from '../../../src/steps/upgrade/twopointoh/backend/search';

const php = new PhpSubsystemProvider(path.resolve(__dirname, '../../../php-subsystem/index.php'));

const upgrade = (file: string, code: string, data: Record<string, unknown> = {}): string => php.run('upgrade.2-0.search', { file, code, data }).code;

/** A 1.x filter, as the step has it once the gambit parts are gone. */
const filter = (constrain: string, uses = 'use Illuminate\\Database\\Query\\Builder;\n') => `<?php

namespace Acme\\Thing\\Search;

use Flarum\\Filter\\FilterInterface;
use Flarum\\Filter\\FilterState;
${uses}
class LanguageFilter implements FilterInterface
{
    public function getFilterKey(): string
    {
        return 'language';
    }

    public function filter(FilterState $filterState, string $filterValue, bool $negate): void
    {
        $codes = explode(',', trim($filterValue, '"'));

        $this->constrain($filterState->getQuery(), $negate, $codes);
    }
${constrain}
}
`;

describe('the search step, on a filter', () => {
  it('gives filter() the 2.0 signature, and its body the new parameter names', () => {
    const code = upgrade('src/Search/LanguageFilter.php', filter(''));

    expect(code).toContain(`use Flarum\\Search\\Filter\\FilterInterface;
use Flarum\\Search\\SearchState;`);
    expect(code).toContain(`    public function filter(SearchState $state, array|string $value, bool $negate): void
    {
        $codes = explode(',', trim($value, '"'));

        $this->constrain($state->getQuery(), $negate, $codes);
    }`);
  });

  it("changes only the query builder's type in its own constrain() helper", () => {
    // As fof/discussion-language's 1.x LanguageFilterGambit has it. The query a
    // filter is given is an Eloquent builder in 2.0; the rest is the extension's.
    const code = upgrade(
      'src/Search/LanguageFilter.php',
      filter(`
    protected function constrain(Builder $query, bool $negate, array $codes): void
    {
        $codes = array_filter($codes, fn ($c) => $c !== 'any');

        if ($negate) {
            $query->whereNotIn('discussions.language_id', $codes);
        } else {
            $query->whereIn('discussions.language_id', $codes);
        }
    }`)
    );

    expect(code).toContain(`
    protected function constrain(\\Illuminate\\Database\\Eloquent\\Builder $query, bool $negate, array $codes): void
    {
        $codes = array_filter($codes, fn ($c) => $c !== 'any');

        if ($negate) {
            $query->whereNotIn('discussions.language_id', $codes);
        } else {
            $query->whereIn('discussions.language_id', $codes);
        }
    }`);
  });

  it("changes the query builder's type in a constrain() shaped as core's are", () => {
    // As core 1.x's UnreadFilterGambit has it.
    const code = upgrade(
      'src/Search/LanguageFilter.php',
      filter(
        `
    protected function constrain(Builder $query, User $actor, bool $negate): void
    {
    }`,
        'use Flarum\\User\\User;\nuse Illuminate\\Database\\Query\\Builder;\n'
      )
    );

    expect(code).toContain('protected function constrain(\\Illuminate\\Database\\Eloquent\\Builder $query, User $actor, bool $negate): void');
  });

  it("changes the query builder's type wherever constrain() takes it, and whatever it returns", () => {
    const code = upgrade(
      'src/Search/LanguageFilter.php',
      filter(`
    protected function constrain(array $codes, ?Builder $query = null)
    {
        return $query;
    }`)
    );

    expect(code).toContain('protected function constrain(array $codes, ?\\Illuminate\\Database\\Eloquent\\Builder $query = null)\n');
  });

  it('leaves a constrain() that already takes an Eloquent builder as it was', () => {
    const constrain = `
    protected function constrain(Builder $query, bool $negate, array $codes): void
    {
    }`;

    const code = upgrade('src/Search/LanguageFilter.php', filter(constrain, 'use Illuminate\\Database\\Eloquent\\Builder;\n'));

    expect(code).toContain(constrain);
  });
});

describe('the search step, in extend.php', () => {
  const extend = (registrations: string, uses = '') => `<?php

namespace Acme\\Thing;

use Flarum\\Discussion\\Filter\\DiscussionFilterer;
use Flarum\\Discussion\\Search\\DiscussionSearcher;
use Flarum\\Extend;
${uses}
return [
${registrations}
];
`;

  const replacements = { replacements: [{ from: 'Acme\\Thing\\Search\\LanguageFilterGambit', to: 'Acme\\Thing\\Search\\LanguageFilter' }] };

  it('registers a filter once, when 1.x registered it as both a gambit and a filter', () => {
    // As fof/discussion-language's 1.x extend.php has it.
    const code = upgrade(
      'extend.php',
      extend(`    (new Extend\\SimpleFlarumSearch(DiscussionSearcher::class))
        ->addGambit(Search\\LanguageFilterGambit::class),

    (new Extend\\Filter(DiscussionFilterer::class))
        ->addFilter(Search\\LanguageFilterGambit::class),`),
      replacements
    );

    expect(code).toContain(`return [
    (new Extend\\SearchDriver(\\Flarum\\Search\\Database\\DatabaseSearchDriver::class))
        ->addFilter(DiscussionSearcher::class, Search\\LanguageFilter::class),
];`);
  });

  it('registers it once however each registration names the class', () => {
    // Imported, fully qualified, or as a string: each is 1.x code in the wild.
    const code = upgrade(
      'extend.php',
      extend(
        `    (new Extend\\SimpleFlarumSearch(DiscussionSearcher::class))
        ->addGambit(LanguageFilterGambit::class)
        ->addGambit('Acme\\\\Thing\\\\Search\\\\LanguageFilterGambit'),

    (new Extend\\Filter(DiscussionFilterer::class))
        ->addFilter(\\Acme\\Thing\\Search\\LanguageFilterGambit::class),`,
        'use Acme\\Thing\\Search\\LanguageFilterGambit;\n'
      ),
      replacements
    );

    expect(code.match(/->addFilter\(/g)).toHaveLength(1);
  });

  it('reports the filters it found by the names they are registered with', () => {
    // The step reads them to tell which searcher a gambit's filter belongs to.
    const { extendData } = php.run('upgrade.2-0.search', {
      file: 'extend.php',
      code: extend(`    (new Extend\\Filter(DiscussionFilterer::class))
        ->addFilter(\\Acme\\Thing\\Search\\LanguageFilterGambit::class)
        ->addFilter('Acme\\\\Thing\\\\Search\\\\CountryFilterGambit')
        ->addFilter(Search\\RegionFilterGambit::class),`),
      data: replacements,
    });

    expect(extendData.searchers['Flarum\\Discussion\\Search\\DiscussionSearcher'].filters).toStrictEqual([
      { class: { name: 'Acme\\Thing\\Search\\LanguageFilter' } },
      { class: { name: 'Acme\\Thing\\Search\\CountryFilter' } },
      { class: { name: 'Search\\RegionFilter' } },
    ]);
  });

  it('keeps each of several filters and mutators, once each', () => {
    const code = upgrade(
      'extend.php',
      extend(`    (new Extend\\SimpleFlarumSearch(DiscussionSearcher::class))
        ->addGambit(Search\\LanguageFilterGambit::class)
        ->addGambit(Search\\CountryFilterGambit::class),

    (new Extend\\Filter(DiscussionFilterer::class))
        ->addFilter(Search\\LanguageFilterGambit::class)
        ->addFilter(Search\\CountryFilterGambit::class)
        ->addFilterMutator(Search\\HideOthers::class)
        ->addFilterMutator(Search\\HideOthers::class),`),
      replacements
    );

    expect(code).toContain(`    (new Extend\\SearchDriver(\\Flarum\\Search\\Database\\DatabaseSearchDriver::class))
        ->addFilter(DiscussionSearcher::class, Search\\LanguageFilter::class)
        ->addFilter(DiscussionSearcher::class, Search\\CountryFilter::class)
        ->addMutator(DiscussionSearcher::class, Search\\HideOthers::class),`);
  });
});

describe('the search step, on the gambits it moves to the frontend', () => {
  const step = () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'search-gambits-'));

    fs.mkdirSync(path.join(root, 'resources/locale'), { recursive: true });
    fs.writeFileSync(path.join(root, 'resources/locale/en.yml'), 'acme-thing: {}\n');

    return new Search({} as any, root, 1, 1, false);
  };

  it("translates a key-value gambit's key and the hint its stub shows, and leaves the hint to write", () => {
    // As fof/discussion-language's 1.x LanguageFilterGambit has it.
    const search = step();

    expect(
      search.gambitTranslations({
        name: 'LanguageGambit',
        pattern: 'language:(.+)',
        filterKey: 'language',
        file: 'src/Search/LanguageFilterGambit.php',
        filterFile: 'src/Search/LanguageFilter.php',
      })
    ).toStrictEqual([
      { key: 'lib.gambits.language.key', value: 'language' },
      { key: 'lib.gambits.language.hint', value: 'language' },
    ]);

    expect((search as any).followUps).toEqual([
      { file: 'resources/locale/en.yml', line: null, text: expect.stringContaining('lib.gambits.language.hint') },
    ]);
  });

  it("translates a boolean gambit's key, as its stub has no hint", () => {
    const search = step();

    expect(
      search.gambitTranslations({
        name: 'PrivateGambit',
        pattern: 'is:private',
        filterKey: 'private',
        file: 'src/Search/PrivateGambit.php',
        filterFile: 'src/Search/PrivateFilter.php',
      })
    ).toStrictEqual([{ key: 'lib.gambits.private.key', value: 'private' }]);

    expect((search as any).followUps).toEqual([]);
  });
});

describe('the search step, on a gambit that implements GambitInterface', () => {
  it.each([
    ['class FooGambit implements GambitInterface\n{', 'class FooGambit\n{'],
    ['class BarGambit implements FilterInterface, GambitInterface\n{', 'class BarGambit implements FilterInterface\n{'],
    ['class BazGambit implements A, B, GambitInterface, FilterInterface\n{', 'class BazGambit implements A, B, FilterInterface\n{'],
    ['class QuxGambit extends Base implements \\Flarum\\Search\\GambitInterface {', 'class QuxGambit extends Base {'],
    ['class QuuxGambit implements\n    A,\n    GambitInterface\n{', 'class QuuxGambit implements A\n{'],
  ])('takes GambitInterface out of %j, keeping the other interfaces', (declaration, expected) => {
    expect(implementsGambitInterface(declaration)).toBe(true);
    expect(withoutGambitInterface(declaration)).toBe(expected);
  });

  it('leaves a class that does not implement it alone', () => {
    const declaration = 'class LanguageFilter implements FilterInterface, MyGambitInterfaceLike\n{';

    expect(implementsGambitInterface(declaration)).toBe(false);
    expect(withoutGambitInterface(declaration)).toBe(declaration);
  });
});

describe("the search step, on a gambit's conditions()", () => {
  const conditions = (body: string) => `    protected function conditions(SearchState $search, array $matches, $negate)
    {
${body}
    }`;

  it('gives it the value where it used the one group the pattern matches', () => {
    const { code, leftToCheck } = matchesToValue(conditions("        $search->getQuery()->where('lang', $matches[1]);"), 'lang:(.+)');

    expect(code).toContain("where('lang', $matches);");
    expect(leftToCheck).toBe(false);
  });

  it('leaves the matches to check when the pattern has more than one group', () => {
    const body = "        $search->getQuery()->whereBetween('votes', [$matches[1], $matches[2]]);";
    const { code, leftToCheck } = matchesToValue(conditions(body), 'votes:(\\d+)-(\\d+)');

    expect(code).toContain(body);
    expect(leftToCheck).toBe(true);
  });

  it('does not count a group that captures nothing, or an escaped parenthesis', () => {
    const { code } = matchesToValue(conditions('        $this->constrain($matches[1]);'), 'author:(?:@)?\\((.+)\\)');

    expect(code).toContain('$this->constrain($matches);');
  });
});

describe('the search step, on several gambits', () => {
  const gambit = (name: string, implementsList: string, key: string) => `<?php

namespace Acme\\Thing\\Search\\Gambit;

use Flarum\\Search\\GambitInterface;
use Flarum\\Search\\SearchState;

class ${name} implements ${implementsList}
{
    public function apply(SearchState $search, $bit)
    {
        return false;
    }

    public function getGambitPattern()
    {
        return '${key}:(.+)';
    }

    protected function conditions(SearchState $search, array $matches, $negate)
    {
        $search->getQuery()->where('${key}', $matches[1]);
    }
}
`;

  it('turns each into a filter with its own key, which takes the value', async () => {
    // The step reads one file after another, collecting their gambits: each
    // filter must get its own gambit's key, not the first one's.
    const step = new Search({} as any, '/extension', 1, 1, false);
    (step as any).php = php;

    const filters: string[] = [];

    for (const [name, implementsList, key] of [
      ['FooGambit', 'GambitInterface', 'foo'],
      ['BarGambit', 'Countable, GambitInterface', 'bar'],
      ['BazGambit', 'A, B, GambitInterface, Countable', 'baz'],
    ]) {
      const file = `src/Search/Gambit/${name}.php`;
      const code = gambit(name, implementsList, key);

      // eslint-disable-next-line no-await-in-loop
      const result = await step.applyReplacements(file, code, step.advancedContent(file, code));

      expect(result.newPath).toBe(`src/Search/Filter/${name.replace('Gambit', 'Filter')}.php`);
      filters.push(result.updated as string);
    }

    expect(filters[0]).toContain('class FooFilter implements FilterInterface\n');
    expect(filters[1]).toContain('class BarFilter implements Countable, FilterInterface\n');
    expect(filters[2]).toContain('class BazFilter implements A, B, Countable, FilterInterface\n');

    for (const [index, key] of ['foo', 'bar', 'baz'].entries()) {
      expect(filters[index]).toContain(`return '${key}';`);
      expect(filters[index]).toContain(`$state->getQuery()->where('${key}', $value);`);
    }

    expect((step as any).followUps).toEqual([]);
  });
});

describe('the search step, on extenders inside another array', () => {
  const extend = (registrations: string) => `<?php

namespace Acme\\Thing;

use Flarum\\Discussion\\Filter\\DiscussionFilterer;
use Flarum\\Discussion\\Search\\DiscussionSearcher;
use Flarum\\Extend;

return [
${registrations}
];
`;

  it("replaces them in a Conditional's arrow function, so they still only apply there", () => {
    const code = upgrade(
      'extend.php',
      extend(`    (new Extend\\Conditional())
        ->whenExtensionEnabled('flarum-tags', fn () => [
            (new Extend\\Filter(DiscussionFilterer::class))
                ->addFilterMutator(Filter\\HideFromTag::class),
        ]),`)
    );

    expect(code).toContain(`return [
    (new Extend\\Conditional())
        ->whenExtensionEnabled('flarum-tags', fn () => [
            (new Extend\\SearchDriver(\\Flarum\\Search\\Database\\DatabaseSearchDriver::class))
                ->addMutator(DiscussionSearcher::class, Filter\\HideFromTag::class),
        ]),
];`);
  });

  it("replaces them in a Conditional's closure, and the rest in the array the file returns", () => {
    const code = upgrade(
      'extend.php',
      extend(`    (new Extend\\Filter(DiscussionFilterer::class))
        ->addFilter(Filter\\LanguageFilter::class),

    (new Extend\\Conditional())
        ->whenExtensionEnabled('flarum-tags', function () {
            return [
                (new Extend\\Filter(DiscussionFilterer::class))
                    ->addFilterMutator(Filter\\HideFromTag::class),

                (new Extend\\SimpleFlarumSearch(DiscussionSearcher::class))
                    ->addGambit(Filter\\TagGambit::class),
            ];
        }),`)
    );

    expect(code).toContain(`        ->whenExtensionEnabled('flarum-tags', function () {
            return [
                (new Extend\\SearchDriver(\\Flarum\\Search\\Database\\DatabaseSearchDriver::class))
                    ->addFilter(DiscussionSearcher::class, Filter\\TagFilter::class)
                    ->addMutator(DiscussionSearcher::class, Filter\\HideFromTag::class),
            ];
        }),`);
    expect(code).toContain(`    (new Extend\\SearchDriver(\\Flarum\\Search\\Database\\DatabaseSearchDriver::class))
        ->addFilter(DiscussionSearcher::class, Filter\\LanguageFilter::class),
];`);
    expect(code).not.toContain('Extend\\Filter(');
    expect(code).not.toContain('SimpleFlarumSearch');
  });

  it('reports a filter registered inside one, so its gambit is given the right model type', () => {
    const { extendData } = php.run('upgrade.2-0.search', {
      file: 'extend.php',
      code: extend(`    (new Extend\\Conditional())
        ->whenExtensionEnabled('flarum-tags', fn () => [
            (new Extend\\Filter(\\Acme\\Thing\\Filter\\ThingFilterer::class))
                ->addFilter(Filter\\TagFilterGambit::class),
        ]),`),
      data: {},
    });

    expect(extendData.searchers['Acme\\Thing\\Filter\\ThingSearcher'].filters).toStrictEqual([{ class: { name: 'Filter\\TagFilter' } }]);
  });
});

describe('the search step, on other 1.x registrations', () => {
  const extend = (registrations: string) => `<?php

namespace Acme\\Thing;

use Flarum\\Extend;

return [
${registrations}
];
`;

  it('registers a search mutator with the SearchDriver extender', () => {
    const code = upgrade(
      'extend.php',
      extend(`    (new Extend\\SimpleFlarumSearch(Search\\ThingSearcher::class))
        ->addSearchMutator(Search\\HidePrivate::class),`)
    );

    expect(code).toContain(`    (new Extend\\SearchDriver(\\Flarum\\Search\\Database\\DatabaseSearchDriver::class))
        ->addMutator(Search\\ThingSearcher::class, Search\\HidePrivate::class),`);
    expect(code).not.toContain('SimpleFlarumSearch');
  });

  it("keeps a filterer's filters when its searcher is also registered under the same class name", () => {
    // 1.x had a ThingFilterer and a ThingSearcher, in different namespaces:
    // 2.0 has the searcher alone, which gets both.
    const code = upgrade(
      'extend.php',
      extend(`    (new Extend\\Filter(Filter\\ThingFilterer::class))
        ->addFilter(Filter\\ColourFilter::class),

    (new Extend\\SimpleFlarumSearch(Search\\ThingSearcher::class))
        ->addGambit(Search\\SizeGambit::class),`)
    );

    expect(code).toContain('->addFilter(Search\\ThingSearcher::class, Filter\\ColourFilter::class)');
    expect(code).toContain('->addFilter(Search\\ThingSearcher::class, Search\\SizeFilter::class)');
  });

  it('leaves an extender it cannot place for its author', async () => {
    const step = new Search({} as any, '/extension', 1, 1, false);
    (step as any).php = php;

    const code = extend(`    $filters,`).replace(
      'return [',
      '$filters = (new Extend\\Filter(Filter\\ThingFilterer::class))\n    ->addFilter(Filter\\ColourFilter::class);\n\nreturn ['
    );

    await step.applyReplacements('extend.php', code, step.advancedContent('extend.php', code));

    expect((step as any).followUps).toEqual([{ file: 'extend.php', line: null, text: expect.stringContaining('Extend\\SearchDriver') }]);
  });
});
