import path from 'path';
import { PhpSubsystemProvider } from '../../../src/providers/php-provider';

const php = new PhpSubsystemProvider(path.resolve(__dirname, '../../../php-subsystem/index.php'));

const upgrade = (file: string, code: string): string => php.run('upgrade.2-0.misc', { file, code }).code;

describe('the misc backend step', () => {
  describe('notification types', () => {
    const extendPhp = (types: string) => `<?php

namespace Acme\\Thing;

use Flarum\\Extend;

return [
    (new Extend\\Notification())
${types},
];
`;

    it("drops 1.x's serializer argument", () => {
      const code = upgrade(
        'extend.php',
        extendPhp(`        ->type(Notifications\\LaunchBlueprint::class, Api\\LaunchSerializer::class, ['alert', 'email'])`)
      );

      expect(code).toContain("->type(Notifications\\LaunchBlueprint::class, ['alert', 'email'])");
    });

    it("keeps 2.x's drivers enabled by default", () => {
      // As fof/follow-users' 2.x extend.php has it.
      const code = upgrade(
        'extend.php',
        extendPhp(`        ->type(Notifications\\NewFollowerBlueprint::class, ['alert'])
        ->type(Notifications\\NewDiscussionBlueprint::class, ['alert', 'email'])`)
      );

      expect(code).toContain("->type(Notifications\\NewFollowerBlueprint::class, ['alert'])");
      expect(code).toContain("->type(Notifications\\NewDiscussionBlueprint::class, ['alert', 'email'])");
    });
  });

  describe('notification blueprints', () => {
    const blueprint = (uses: string, implementsList: string) => `<?php

namespace Acme\\Thing\\Notifications;

${uses}
class LaunchBlueprint implements ${implementsList}
{
}
`;

    it('implement AlertableInterface, imported in order', () => {
      const code = upgrade(
        'src/Notifications/LaunchBlueprint.php',
        blueprint('use Flarum\\Notification\\Blueprint\\BlueprintInterface;\nuse Flarum\\User\\User;\n', 'BlueprintInterface')
      );

      expect(code).toContain(`use Flarum\\Notification\\AlertableInterface;
use Flarum\\Notification\\Blueprint\\BlueprintInterface;
use Flarum\\User\\User;`);
      expect(code).toContain('class LaunchBlueprint implements BlueprintInterface, AlertableInterface');
    });

    it('that already do are left as they were', () => {
      // As fof/follow-users' 2.x blueprints have it.
      const code = blueprint(
        'use Flarum\\Notification\\AlertableInterface;\nuse Flarum\\Notification\\Blueprint\\BlueprintInterface;\nuse Flarum\\Notification\\MailableInterface;\n',
        'BlueprintInterface, MailableInterface, AlertableInterface'
      );
      const upgraded = upgrade('src/Notifications/LaunchBlueprint.php', code);

      expect(upgraded.match(/AlertableInterface/g)).toHaveLength(2);
    });

    it('get the import even when they have no other', () => {
      const code = upgrade('src/Notifications/LaunchBlueprint.php', blueprint('', '\\Flarum\\Notification\\Blueprint\\BlueprintInterface'));

      expect(code).toContain('use Flarum\\Notification\\AlertableInterface;');
      expect(code).toContain('implements \\Flarum\\Notification\\Blueprint\\BlueprintInterface, AlertableInterface');
    });
  });

  describe("a promoted property's @param in the constructor's docblock", () => {
    const listener = (docblock: string, body = '        $this->events = $events;') => `<?php

namespace Acme\\Thing;

use Illuminate\\Contracts\\Events\\Dispatcher;

class Listener
{
    /** @var Dispatcher */
    protected $events;

${docblock}
    public function __construct(Dispatcher $events)
    {
${body}
    }
}
`;

    it('goes, and the docblock stays closed', () => {
      const code = upgrade(
        'src/Listener.php',
        listener(`    /**
     * Create the listener.
     *
     * @param Dispatcher $events
     */`)
      );

      expect(code).toContain(`    /**
     * Create the listener.
     */
    public function __construct(protected Dispatcher $events)
    {
    }`);
    });

    it('takes the docblock with it when nothing else is left, whatever type it gives', () => {
      const code = upgrade(
        'src/Listener.php',
        listener(`    /**
     * @param \\Illuminate\\Contracts\\Events\\Dispatcher $events the events
     */`)
      );

      expect(code).toContain(`class Listener
{
    public function __construct(protected Dispatcher $events)`);
      expect(code).not.toContain('/**');
    });

    it('leaves the other lines, and the @param of a parameter whose name only starts the same', () => {
      const code = upgrade(
        'src/Listener.php',
        listener(`    /**
     * Create the listener.
     *
     * @param Dispatcher $events
     * @param array $eventsToSkip which events to skip
     * @throws \\RuntimeException
     */`).replace('__construct(Dispatcher $events)', '__construct(Dispatcher $events, array $eventsToSkip = [])')
      );

      expect(code).toContain(`    /**
     * Create the listener.
     *
     * @param array $eventsToSkip which events to skip
     * @throws \\RuntimeException
     */`);
    });

    it('stays when the property is not promoted, as the constructor does more than assign it', () => {
      const docblock = `    /**
     * @param Dispatcher $events
     */`;
      const code = upgrade('src/Listener.php', listener(docblock, "        $this->events = $events->withPrefix('acme');"));

      expect(code).toContain(docblock);
      expect(code).toContain('public function __construct(Dispatcher $events)');
    });
  });
});
