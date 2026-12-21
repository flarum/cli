import chalk from 'chalk';
import { ExpressionType } from '../../../../providers/php-provider';
import { BaseUpgradeStep, GitCommit, Replacement } from '../../twopointoh/base';
import { guide } from '../todo-comments';

/**
 * Registers access token types with the AccessToken extender, rather than by
 * calling AccessToken::setModel(), so admins can see and change how long they
 * last.
 */
export default class AccessTokens extends BaseUpgradeStep {
  type = 'Register access token types with the AccessToken extender.';

  /** The token classes setModel() registered, in the order it did. */
  protected tokens: string[] = [];

  replacements(file: string): Replacement[] {
    if (!file.endsWith('.php')) return [];

    const replacements: Replacement[] = [this.takeOutSetModel()];

    if (file === 'extend.php') {
      replacements.push(this.registerTokens());
    }

    return replacements;
  }

  /** extend.php comes last, so it gets the tokens every other file registered. */
  targets(): string[] {
    return ['src/**/*.php', 'extend.php'];
  }

  takeOutSetModel(): Replacement {
    return (file, code) => {
      const result = this.php!.run('upgrade.2-1.access-tokens', { file, code });

      if (!result.tokens?.length) return null;

      for (const token of result.tokens as string[]) {
        if (!this.tokens.includes(token)) this.tokens.push(token);
      }

      return { updated: result.code };
    };
  }

  registerTokens(): Replacement {
    return (_file, code) => {
      if (this.tokens.length === 0) return null;

      for (const token of this.tokens) {
        code = this.php!.withExtender(code, {
          extender: { className: '\\Flarum\\Extend\\AccessToken' },
          methodCalls: [{ methodName: 'type', args: [{ type: ExpressionType.CLASS_CONST, value: `\\${token}`, auxiliaryValue: 'class' }] }],
        });
      }

      // The printer puts a new extender on the line of the one before it.
      return { updated: code.replace(/,[\t ]+(\(new [\w\\]*AccessToken\(\)\))/, ',\n    $1') };
    };
  }

  gitCommit(): GitCommit {
    return {
      message: 'chore(2.1): register access token types with the AccessToken extender',
      description: 'Register access token types with the AccessToken extender rather than AccessToken::setModel().',
    };
  }

  pauseMessage(): string {
    const readMore = chalk.dim(`Read more: ${guide('access-tokens')}`);

    return `Access token types are now registered with the AccessToken extender in extend.php, which lists them under Admin > Advanced > Sessions.
                     How long a token lasts is now read with lifetime(): $lifetime is only the default for when the site configured nothing.
                     A token meant to outlive a session, such as one given to a script, should set $configurableLifetime to false.
                     ${readMore}`;
  }
}
