import { parse } from '@babel/parser';
import Review, { review, ReviewRule, RULES, todoText } from '../../../../src/steps/upgrade/twopointone/review';
import { withTodos } from '../../../../src/steps/upgrade/twopointone/todo-comments';

/** The rule whose TODO starts with the given text. */
const rule = (start: string): ReviewRule => {
  const found = RULES.find((rule) => rule.todo.startsWith(start));

  if (!found) throw new Error(`No rule starts with "${start}"`);

  return found;
};

/** The rules that find work in a file. */
const findings = (file: string, code: string): ReviewRule[] => {
  const texts = new Set(review(file, code).map((todo) => todo.text));

  return RULES.filter((rule) => texts.has(todoText(rule)));
};

/**
 * For each rule, code it must mark and code it must leave, as file, code and
 * the rule, so a rule added without examples fails the check below.
 */
const EXAMPLES: [string, string, string, string][] = [
  // [rule, file, code it marks, code it leaves]
  ['findByEmail()', 'src/Thing.php', '$user = $this->users->findByEmail($email);', '$users = $this->users->findAllByEmail($email);'],
  [
    'EmailBounced and EmailComplained',
    'src/Listener/Bounced.php',
    'use Flarum\\Mail\\Event\\EmailBounced;\n$event->user->flag();',
    'use Flarum\\Mail\\Event\\EmailSendFailed;\n$event->user->flag();',
  ],
  ['onePerUser()', 'src/Thing.php', '$this->syncer->onePerUser(function () {});', 'NotificationScope::run(function () {});'],
  [
    'Use $post->formatContentFor',
    'views/email/html.blade.php',
    '{!! $blueprint->post->formatContent() !!}',
    '{!! $blueprint->post->formatContentFor($user) !!}',
  ],
  ['XsltPolyfill::publicUrl()', 'src/Thing.php', '$url = XsltPolyfill::publicUrl($factory);', '$url = XsltPolyfill::url($config);'],
  ['Register the token class', 'src/Provider.php', "AccessToken::setModel('dynamic', $class);", "Post::setModel('thing', ThingPost::class);"],
  ['Mark all as read', 'extend.php', '->listen(UserRead::class, Listener\\Read::class)', 'use Flarum\\Discussion\\Event\\UserRead;'],
  [
    'Realtime now skips',
    'src/Thing.php',
    '$realtime->broadcastModelEvent(Thing::class, $getActor);',
    '$realtime->broadcastToUsers($users, $payload);',
  ],
  [
    'Flarum 2.1 filters discussions',
    'src/Filter/GroupFilter.php',
    "class GroupFilter implements FilterInterface\n{\n    public function getFilterKey(): string\n    {\n        return 'group';\n    }\n}",
    "class GroupFilter implements FilterInterface\n{\n    public function getFilterKey(): string\n    {\n        return 'team';\n    }\n}",
  ],
  [
    'Flarum 2.1 serves /sw',
    'extend.php',
    "(new Extend\\Routes('forum'))\n    ->get('/sw', 'acme.sw', Sw::class),",
    "(new Extend\\Routes('forum'))\n    ->get('/swap', 'acme.swap', Swap::class),",
  ],
  [
    'Flarum 2.1 adds a third filesystem disk',
    'src/Storage.php',
    "$disks = ['flarum-assets' => $a, 'flarum-avatars' => $b];",
    "$disks = ['flarum-assets' => $a, 'flarum-avatars' => $b, 'flarum-icons' => $c];",
  ],
  [
    'The rewritten Extension Manager',
    'extend.php',
    'use Flarum\\ExtensionManager\\Event\\FlarumUpdated;',
    'use Flarum\\ExtensionManager\\Exception\\ComposerCommandFailedException;',
  ],
  [
    'Ask with app.confirm()',
    'js/src/forum/index.js',
    "if (!confirm(app.translator.trans('acme.sure'))) return;",
    'if (!(await app.confirm({ message }))) return;',
  ],
  [
    'ComposerState.preventExit()',
    'js/src/forum/index.ts',
    "extend(ComposerState.prototype, 'preventExit', function () {});",
    "extend(ComposerState.prototype, 'confirmExit', function () {});",
  ],
  [
    'deleteAction() and hideAction() now wait for app.confirm() and return a promise even when the user cancels: check',
    'js/src/forum/index.js',
    'PostControls.deleteAction.call(post).then(() => m.redraw());',
    'onclick: PostControls.deleteAction.bind(post),',
  ],
  [
    'deleteAction() and hideAction() now wait for app.confirm() and return a promise even when the user cancels.',
    'js/src/forum/index.js',
    "override(PostControls, 'deleteAction', function (original) {});",
    "extend(PostControls, 'moderationControls', function (items) {});",
  ],
  [
    'Flarum 2.1 no longer has or calls this DialogSection method',
    'js/src/forum/index.js',
    "extend(DialogSection.prototype, 'actionItems', function (items) {});",
    "extend(MessagesPageHero.prototype, 'actionItems', function (items) {});",
  ],
  ['DialogSection.HEADER_AVATARS', 'js/src/forum/index.js', 'DialogSection.HEADER_AVATARS = 5;', 'MessagesPageHero.AVATARS = 5;'],
  [
    'MessagesPage.hero()',
    'js/src/forum/index.js',
    "override(MessagesPage.prototype, 'hero', function () {});",
    "override(MessagesPage.prototype, 'sidebar', function () {});",
  ],
  [
    'The refresh and markAllAsRead action items',
    'js/src/forum/index.js',
    "extend(IndexPage.prototype, 'actionItems', function (items) {\n  items.get('refresh').attrs.icon = 'fas fa-sync';\n});",
    "extend(IndexPage.prototype, 'actionItems', function (items) {\n  items.setPriority('refresh', 5);\n});",
  ],
  [
    'If this is a HeaderDropdown',
    'js/src/forum/index.js',
    "extend(NotificationsDropdown.prototype, 'view', function (vdom) {\n  vdom.children[0].attrs.title = 'x';\n});",
    "extend(Dropdown.prototype, 'view', function (vdom) {\n  vdom.children[0].attrs.title = 'x';\n});",
  ],
  [
    'Extend Footer.items()',
    'js/src/forum/index.js',
    "override(Footer.prototype, 'view', function () {});",
    "extend(Footer.prototype, 'items', function (items) {});",
  ],
  [
    "To change a post's HTML",
    'js/src/forum/index.js',
    "override(Comment.prototype, 'view', function (original) {});",
    "override(CommentPost.prototype, 'view', function (original) {});",
  ],
  [
    'Assigning SearchManager.MIN_SEARCH_LEN',
    'js/src/forum/index.js',
    'SearchManager.MIN_SEARCH_LEN = 2;',
    'if (SearchManager.MIN_SEARCH_LEN === 2) {}',
  ],
  [
    'If key() returns a translated keyword',
    'js/src/common/gambits/ColorGambit.ts',
    "export default class ColorGambit extends KeyValueGambit {\n  key() {\n    return app.translator.trans('acme.lib.gambits.color.key');\n  }\n}",
    "export default class ColorGambit extends KeyValueGambit {\n  key() {\n    return app.translator.trans('acme.lib.gambits.color.key');\n  }\n\n  canonicalKey() {\n    return 'color';\n  }\n}",
  ],
  [
    'An ExtensionPage that overrides content()',
    'js/src/admin/components/ThingPage.js',
    'export default class ThingPage extends ExtensionPage {\n  content() {\n    return <div />;\n  }\n}',
    'export default class ThingPage extends Page {\n  content() {\n    return <div />;\n  }\n}',
  ],
  ["Core's service worker", 'js/src/forum/index.js', "navigator.serviceWorker.register('/my-sw.js');", "app.serviceWorker = '/sw';"],
  [
    "The Extension Manager's ConfirmModal",
    'js/src/admin/index.js',
    "import ConfirmModal from 'ext:flarum/extension-manager/admin/components/ConfirmModal';",
    "import Modal from 'flarum/common/components/Modal';",
  ],
  [
    'If this is a Group or Tag',
    'js/src/forum/index.js',
    "const icons = group.icon().split(' ');",
    "const icons = group.attribute('icon').split(' ');",
  ],
  ["The post author's name", 'less/forum.less', 'h3.PostUser-name { color: red; }', 'h2.PostUser-name { color: red; }'],
  ['The Nicknames modal class', 'less/forum.less', '.NickameModal { width: 100%; }', '.NicknameModal { width: 100%; }'],
  ['Core no longer sets --yiq-threshold', 'less/forum.less', ':root { --yiq-threshold: 140; }', ':root { --text-on-dark: #fff; }'],
  ['FormSection now renders', 'less/admin.less', '.FormSection label { font-weight: bold; }', '.SettingsSection-title { font-weight: bold; }'],
];

describe('the 2.1 review rules', () => {
  it.each(EXAMPLES)('"%s" marks %s', (start, file, marked) => {
    expect(findings(file, marked)).toContain(rule(start));
  });

  it.each(EXAMPLES)('"%s" leaves what does not need it in %s', (start, file, _marked, left) => {
    expect(findings(file, left)).not.toContain(rule(start));
  });

  it('each have an example', () => {
    const covered = new Set(EXAMPLES.map(([start]) => rule(start)));

    expect(RULES.filter((rule) => !covered.has(rule)).map((rule) => rule.todo)).toEqual([]);
  });

  it('link each TODO to the update guide', () => {
    for (const rule of RULES) {
      expect(todoText(rule)).toMatch(/ https:\/\/docs\.flarum\.org\/extend\/update-2_x\/(#[\da-z-]+)?$/);
    }
  });

  it.each([
    ['a method named confirm', 'js/src/forum/Thing.js', 'class Thing {\n  confirm(message) {\n    return true;\n  }\n}'],
    ['a typed function named confirm', 'js/src/forum/Thing.ts', 'function confirm(message: string): boolean {\n  return true;\n}'],
    ["another object's confirm()", 'js/src/forum/Thing.js', 'this.confirm(message);'],
    ['a comment', 'js/src/forum/Thing.js', '// if (!confirm(message)) return;'],
  ])('do not take %s for the browser confirm()', (_what, file, code) => {
    expect(findings(file, code)).not.toContain(rule('Ask with app.confirm()'));
  });

  it("don't take a LESS id selector for a comment", () => {
    expect(findings('less/forum.less', '#app .FormSection { color: red; }')).toContain(rule('FormSection now renders'));
  });

  it("don't take a PHP attribute for a comment", () => {
    expect(findings('src/Thing.php', '#[Deprecated] $user = $this->users->findByEmail($email);')).toContain(rule('findByEmail()'));
  });
});

describe('the 2.1 TODO comments', () => {
  const todo = (line: number, text = 'Look at this.') => [{ line, text }];

  it('go above the line in PHP, indented as it is', () => {
    expect(withTodos('src/Thing.php', '<?php\n\nfunction a()\n{\n    b();\n}\n', todo(4))).toBe(
      '<?php\n\nfunction a()\n{\n    // @TODO: Look at this.\n    b();\n}\n'
    );
  });

  it('are Blade comments in a view', () => {
    expect(withTodos('views/email/html.blade.php', '<p>\n  {!! $content !!}\n</p>', todo(1))).toBe(
      '<p>\n  {{-- @TODO: Look at this. --}}\n  {!! $content !!}\n</p>'
    );
  });

  it('go above the statement in JS, out of JSX text', () => {
    const code = `export default function view() {
  return (
    <div>
      {items.map((item) => (
        <Button onclick={() => confirm('x')}>{item}</Button>
      ))}
    </div>
  );
}
`;
    const updated = withTodos('js/src/forum/view.js', code, todo(4));

    expect(updated).toBe(`export default function view() {
  // @TODO: Look at this.
  return (
    <div>
      {items.map((item) => (
        <Button onclick={() => confirm('x')}>{item}</Button>
      ))}
    </div>
  );
}
`);
    expect(() => parse(updated, { sourceType: 'module', plugins: ['jsx'] })).not.toThrow();
  });

  it('go above the JSX attribute that starts its line', () => {
    const code = `const button = (
  <Button
    className="Button"
    onclick={() => confirm('x')}
  >
    Go
  </Button>
);
`;

    expect(withTodos('js/src/forum/view.js', code, todo(3))).toContain(`    className="Button"
    // @TODO: Look at this.
    onclick={() => confirm('x')}`);
  });

  it('stay out of a template literal', () => {
    const code = "const text = `\n  ${confirm('x')}\n`;\n";

    expect(withTodos('js/src/forum/text.js', code, todo(1))).toBe("// @TODO: Look at this.\nconst text = `\n  ${confirm('x')}\n`;\n");
  });

  it('read TypeScript', () => {
    const code = 'export function sure(message: string): boolean {\n  return confirm(message) as boolean;\n}\n';

    expect(withTodos('js/src/forum/sure.ts', code, todo(1))).toContain('  // @TODO: Look at this.\n  return confirm(message) as boolean;');
  });

  it('go above the doc block of what they mark, keeping the two together', () => {
    const code = 'class Page {\n  /**\n   * The page.\n   */\n  content() {\n    return null;\n  }\n}\n';

    expect(withTodos('js/src/admin/Page.js', code, todo(4))).toBe(
      'class Page {\n  // @TODO: Look at this.\n  /**\n   * The page.\n   */\n  content() {\n    return null;\n  }\n}\n'
    );
  });

  it('are not added again above a doc block that has them', () => {
    const once = withTodos('src/Thing.php', '<?php\n\n/**\n * Thing.\n */\nfunction a() {}\n', todo(5));

    expect(withTodos('src/Thing.php', once, todo(6))).toBe(once);
  });

  it('are not added again above a line that has them', () => {
    const once = withTodos('src/Thing.php', '<?php\n\nb();\n', todo(2));

    expect(withTodos('src/Thing.php', once, todo(3))).toBe(once);
  });

  it('keep Windows line endings', () => {
    expect(withTodos('src/Thing.php', '<?php\r\n\r\nb();\r\n', todo(2))).toBe('<?php\r\n\r\n// @TODO: Look at this.\r\nb();\r\n');
  });

  it("go in the step's notes for a file that can't be parsed", async () => {
    const step = new Review({} as any, '/extension', 1, 1, false);
    const code = 'if (!confirm("x")) return;\nconst = ;\n';
    const result = await step.applyReplacements('js/src/forum/broken.js', code, step.advancedContent('js/src/forum/broken.js', code));

    expect(result.updated).toBe(code);
    expect((step as any).followUps[0].text).toMatch(/^Line 1: Ask with app\.confirm\(\)/);
  });

  it('leave the rest of a JS file as it was, rather than reformatting it', async () => {
    const step = new Review({} as any, '/extension', 1, 1, false);
    const code = "const  a = {b:1}\nif (!confirm('x'))   go();\n";
    const result = await step.applyReplacements('js/src/forum/index.js', code, step.advancedContent('js/src/forum/index.js', code));

    expect(result.updated).toBe(`const  a = {b:1}\n// @TODO: ${todoText(rule('Ask with app.confirm()'))}\nif (!confirm('x'))   go();\n`);
  });
});
