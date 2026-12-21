import chalk from 'chalk';
import { AdvancedContent, BaseUpgradeStep, GitCommit, Replacement } from '../twopointoh/base';
import { guide, isCommentLine, LineTodo, UPDATE_GUIDE, withTodos } from './todo-comments';

type Kind = 'php' | 'blade' | 'js' | 'less';

/**
 * A change in Flarum 2.1 that only the author can act on, and the code that
 * shows an extension is affected.
 */
export type ReviewRule = {
  /** The kinds of file it applies to. */
  kinds: Kind[];
  /** A line that needs the work. */
  line: RegExp;
  /** The file must also match each of these. */
  when?: RegExp[];
  /** The file must match none of these. */
  unless?: RegExp[];
  /** What changed and what to do, without the link. */
  todo: string;
  /** The section of the update guide about it. */
  anchor: string | null;
};

const CONTROLS = '(?:PostControls|DiscussionControls|UserControls|MessageControls)';

export const RULES: ReviewRule[] = [
  // Unique email addresses
  {
    kinds: ['php'],
    line: /->\s*findByEmail\s*\(/,
    todo: "findByEmail() is deprecated, as email addresses won't be unique from Flarum 3.0: use findAllByEmail(), and decide what to do when several accounts share the address.",
    anchor: 'unique-email-addresses-are-deprecated',
  },
  {
    kinds: ['php'],
    line: /\$event->user\b/,
    when: [/\b(EmailBounced|EmailComplained)\b/],
    todo: 'EmailBounced and EmailComplained carry $recipients, every account that uses the address, instead of a single user.',
    anchor: 'unique-email-addresses-are-deprecated',
  },

  // Notifications and mail
  {
    kinds: ['php'],
    line: /->\s*onePerUser\s*\(/,
    todo: "onePerUser() is deprecated: use NotificationScope::run(). Unlike onePerUser(), run() opens a scope of its own even inside an action that has one, such as a Posted listener, where the callback should run in the action's scope.",
    anchor: 'notifications',
  },
  {
    kinds: ['blade'],
    line: /->\s*formatContent\s*\(\s*\)/,
    todo: 'Use $post->formatContentFor($user), so the recipient sees the mentions and discussion titles they may see, and no others.',
    anchor: 'other-backend-changes',
  },

  // Other backend changes
  {
    kinds: ['php'],
    line: /XsltPolyfill::publicUrl\s*\(/,
    todo: 'XsltPolyfill::publicUrl() is deprecated, and the polyfill is no longer published to the assets disk: use XsltPolyfill::url($config).',
    anchor: null,
  },
  {
    kinds: ['php'],
    line: /\bAccessToken::setModel\s*\(/,
    todo: 'Register the token class with (new Extend\\AccessToken())->type(...) in extend.php instead, so admins can change how long it lasts.',
    anchor: 'access-tokens',
  },
  {
    kinds: ['php'],
    line: /^(?!\s*use\s).*\bUserRead::class/,
    todo: "Mark all as read now marks a filtered list's discussions read in bulk, without raising UserRead: this listener won't hear about them.",
    anchor: 'discussions',
  },
  {
    kinds: ['php'],
    line: /->\s*broadcastModelEvent\s*\(/,
    todo: 'Realtime now skips only the browser tab that made the request, not every connection of the actor: the frontend handlers must cope with an update the user caused in another tab, or through the API or MCP.',
    anchor: 'other-backend-changes',
  },
  {
    kinds: ['php'],
    line: /return\s+["']group["']\s*;/,
    when: [/implements\s[^{]*\bFilterInterface\b/],
    todo: "Flarum 2.1 filters discussions by their authors' groups with the group filter key: a group filter of your own on discussions clashes with core's.",
    anchor: 'other-backend-changes',
  },
  {
    kinds: ['php'],
    line: /["']\/(sw|offline|manifest|opensearch)(\/[^"']*)?["']/,
    when: [/Extend\\Routes|->\s*(get|post|put|patch|delete|remove)\s*\(/],
    todo: "Flarum 2.1 serves /sw, /offline, /manifest and /opensearch itself: a route of your own at one of these paths clashes with core's.",
    anchor: 'opening-as-an-app',
  },
  {
    kinds: ['php'],
    line: /["']flarum-avatars["']/,
    when: [/["']flarum-assets["']/],
    unless: [/flarum-icons/],
    todo: 'Flarum 2.1 adds a third filesystem disk, flarum-icons (public/assets/icons): configure it alongside the others.',
    anchor: 'group-and-tag-icon-images',
  },
  {
    kinds: ['php'],
    line: /Flarum\\ExtensionManager\\(Event\\FlarumUpdated|Extension\\Event\\(Installed|Removed|Updated))\b/,
    todo: 'The rewritten Extension Manager no longer has this event: remove the listener.',
    anchor: 'extension-manager',
  },

  // Frontend
  {
    kinds: ['js'],
    // Not a method or function named confirm() being declared.
    line: /(^|[^\w$.]|\bwindow\.)confirm\s*\((?![^)]*\)\s*(:[^={]*)?{)/,
    todo: 'Ask with app.confirm(), a themed dialog that returns a promise of the answer: if (!(await app.confirm({ message, confirmText, danger: true }))) return;',
    anchor: 'frontend',
  },
  {
    kinds: ['js'],
    line: /\bpreventExit\b/,
    todo: 'ComposerState.preventExit() is deprecated, and close() and load() no longer call it: override confirmExit(), or hasUnsavedChanges(), needsExitConfirmation() or exitConfirmationMessage(), instead.',
    anchor: 'frontend',
  },
  {
    kinds: ['js'],
    line: new RegExp(`(\\bawait\\b.*${CONTROLS}\\.(deleteAction|hideAction)|${CONTROLS}\\.(deleteAction|hideAction)\\b.*\\.then\\s*\\()`),
    todo: 'deleteAction() and hideAction() now wait for app.confirm() and return a promise even when the user cancels: check the outcome rather than assuming the action happened.',
    anchor: 'frontend',
  },
  {
    kinds: ['js'],
    line: new RegExp(`\\b(extend|override)\\s*\\(\\s*${CONTROLS}\\s*,\\s*['"](deleteAction|hideAction)['"]`),
    todo: 'deleteAction() and hideAction() now wait for app.confirm() and return a promise even when the user cancels.',
    anchor: 'frontend',
  },
  {
    kinds: ['js'],
    line: /\bDialogSection(\.prototype)?\s*,\s*["'](actionItems|controlItems|headerAvatar|headerInfo|recipientCannotReply|membersChanged|leave|requestParams)["']/,
    todo: 'Flarum 2.1 no longer has or calls this DialogSection method, so this does nothing: extend MessagesPageHero instead, or MessagesPage.messageRequestParams() in place of requestParams().',
    anchor: 'messages',
  },
  {
    kinds: ['js'],
    line: /\bDialogSection\.HEADER_AVATARS\b/,
    todo: 'DialogSection.HEADER_AVATARS is gone: use MessagesPageHero.AVATARS.',
    anchor: 'messages',
  },
  {
    kinds: ['js'],
    line: /\bMessagesPage(\.prototype)?\s*,\s*["']hero["']/,
    todo: "MessagesPage.hero() now also renders the open conversation's title and controls: to change only the banner, extend MessagesPageHero.",
    anchor: 'messages',
  },
  {
    kinds: ['js'],
    line: /\.(get|setContent|replace)\s*\(\s*["'](refresh|markAllAsRead)["']/,
    when: [/actionItems/],
    todo: 'The refresh and markAllAsRead action items are now Tooltip vnodes: change their single child instead.',
    anchor: 'frontend',
  },
  {
    kinds: ['js'],
    line: /\.children\s*\[\s*0\s*]/,
    when: [/\b(HeaderDropdown|NotificationsDropdown|SessionDropdown|FlagsDropdown|MessagesDropdown)\b/],
    todo: 'If this is a HeaderDropdown, its view().children[0] can now be a Tooltip vnode: use getButton() to change the toggle.',
    anchor: 'frontend',
  },
  {
    kinds: ['js'],
    line: /\bFooter(\.prototype)?\s*,\s*["']view["']/,
    todo: 'Extend Footer.items() to add to the forum footer: the last extension to override view() replaces the others.',
    anchor: 'frontend',
  },
  {
    kinds: ['js'],
    line: /\bComment(\.prototype)?\s*,\s*["']view["']/,
    todo: "To change a post's HTML in the browser, override Comment.contentHtml() instead.",
    anchor: 'frontend',
  },
  {
    kinds: ['js'],
    line: /\bSearchManager\.MIN_SEARCH_LEN\s*=(?!=)/,
    todo: "Assigning SearchManager.MIN_SEARCH_LEN no longer changes the forum's minimum search length: it's the search_min_length setting now.",
    anchor: 'search',
  },
  {
    kinds: ['js'],
    line: /^\s*(public\s+)?key\s*\(\s*\)/,
    when: [/extends\s+(KeyValueGambit|BooleanGambit)\b/, /translator\.trans\s*\(/],
    unless: [/\bcanonicalKey\b/],
    todo: 'If key() returns a translated keyword, override canonicalKey() to return the English one, so the gambit also matches it whatever the forum language.',
    anchor: 'frontend',
  },
  {
    kinds: ['js'],
    line: /^\s*(public\s+|protected\s+)?content\s*\(/,
    when: [/extends\s+ExtensionPage\b/],
    todo: 'An ExtensionPage that overrides content() keeps the old stacked layout: override pageTabItems() and pageTabContent() to use tabs.',
    anchor: 'admin-settings-sections-and-tabs',
  },
  {
    kinds: ['js'],
    line: /\bnavigator\.serviceWorker\.register\s*\(/,
    todo: "Core's service worker at /sw replaces a worker of your own at the forum's scope: add your script with the Extend\\ServiceWorker extender instead.",
    anchor: 'opening-as-an-app',
  },
  {
    kinds: ['js'],
    line: /extension-manager\/.*\b(ConfirmModal|confirmAction)\b/,
    todo: "The Extension Manager's ConfirmModal and confirmAction() are gone: use app.confirm().",
    anchor: 'frontend',
  },
  {
    kinds: ['js'],
    line: /\.icon\(\)\s*\.(split|includes|indexOf|replace|match|startsWith|endsWith)\s*\(/,
    todo: "If this is a Group or Tag, icon() now includes IconImage classes when an image was uploaded: read attribute('icon') for the stored classes.",
    anchor: 'group-and-tag-icon-images',
  },

  // Markup and styles
  {
    kinds: ['js', 'less', 'php'],
    line: /\bh3\.PostUser-name\b/,
    todo: "The post author's name is now an h2.",
    anchor: 'frontend',
  },
  {
    kinds: ['js', 'less', 'php'],
    line: /\bNickameModal\b/,
    todo: 'The Nicknames modal class is now spelled NicknameModal.',
    anchor: 'frontend',
  },
  {
    kinds: ['less'],
    line: /--yiq-threshold/,
    todo: 'Core no longer sets --yiq-threshold, and the override goes in Flarum 3.0: set --text-on-dark and --text-on-light instead.',
    anchor: 'frontend',
  },
  {
    kinds: ['less'],
    line: /\.FormSection\b/,
    todo: 'FormSection now renders as a SettingsSection: its heading is an h3.SettingsSection-title, and FormSectionGroup stacks its sections.',
    anchor: 'admin-settings-sections-and-tabs',
  },
];

/** The kind of file, for the rules that apply to it. */
export function kindOf(file: string): Kind | null {
  if (file.endsWith('.blade.php')) return 'blade';
  if (file.endsWith('.php')) return 'php';
  if (/\.(js|jsx|ts|tsx)$/.test(file)) return 'js';
  if (file.endsWith('.less')) return 'less';

  return null;
}

/** The text of a rule's TODO, with its link. */
export const todoText = (rule: ReviewRule): string => `${rule.todo} ${rule.anchor ? guide(rule.anchor) : UPDATE_GUIDE}`;

/** The work the rules find in a file, by line. */
export function review(file: string, code: string, rules: ReviewRule[] = RULES): LineTodo[] {
  const kind = kindOf(file);

  if (!kind) return [];

  const applying = rules.filter(
    (rule) =>
      rule.kinds.includes(kind) &&
      (rule.when ?? []).every((pattern) => pattern.test(code)) &&
      !(rule.unless ?? []).some((pattern) => pattern.test(code))
  );

  const todos: LineTodo[] = [];

  code.split(/\r?\n/).forEach((row, line) => {
    if (isCommentLine(file, row)) return;

    for (const rule of applying) {
      if (rule.line.test(row)) todos.push({ line, text: todoText(rule) });
    }
  });

  return todos;
}

/**
 * Marks the code that a change in Flarum 2.1 may affect, where only the author
 * can decide what to do, with a @TODO linking to the update guide.
 */
export default class Review extends BaseUpgradeStep {
  type = 'Mark the code Flarum 2.1 changes may affect.';

  replacements(_file: string): Replacement[] {
    return [
      (file, code) => {
        const todos = review(file, code);

        if (todos.length === 0) return null;

        try {
          return { updated: withTodos(file, code, todos) };
        } catch {
          // A file the parser can't read gets its TODOs in the step's notes,
          // rather than a comment that could land somewhere it changes the code.
          for (const todo of todos) {
            this.leaveTodo(file, `Line ${todo.line + 1}: ${todo.text}`);
          }

          return null;
        }
      },
    ];
  }

  /** The comments are all this step changes: the rest of the file stays as it was. */
  advancedContent(_file: string, _code: string): AdvancedContent {
    return null;
  }

  async updateCode(_file: string, _code: string, updated: string | AdvancedContent): Promise<string> {
    return updated as string;
  }

  targets(): string[] {
    return [
      'extend.php',
      'src/**/*.php',
      'views/**/*.php',
      'tests/**/*.php',
      'js/src/**/*.{js,jsx,ts,tsx}',
      'js/tests/**/*.{js,jsx,ts,tsx}',
      'less/**/*.less',
    ];
  }

  gitCommit(): GitCommit {
    return {
      message: 'chore(2.1): mark code Flarum 2.1 changes may affect',
      description: 'Mark code that changes in Flarum 2.1 may affect with @TODO comments linking to the update guide.',
    };
  }

  pauseMessage(): string {
    const readMore = chalk.dim(`Read more: ${UPDATE_GUIDE}`);

    return `Code that changes in Flarum 2.1 may affect was marked with @TODO comments. Each says what changed and links to the update guide.
                     Some only need checking: remove the comment once you have.
                     ${readMore}`;
  }
}
