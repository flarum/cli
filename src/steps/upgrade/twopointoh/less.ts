import { BaseUpgradeStep, GitCommit, Replacement } from './base';
import chalk from 'chalk';

export default class LessChanges extends BaseUpgradeStep {
  type = 'LESS code changes to more vanilla CSS';

  static MODE_SPECIFIC_VARS = [
    'body-bg',
    'text-color',
    'heading-color',
    'muted-color',
    'muted-more-color',
    'shadow-color',
    'control-bg',
    'control-color',
    'control-danger-bg',
    'control-danger-color',
    'header-bg',
    'header-color',
    'header-control-bg',
    'header-control-color',
    'header-bg-colored',
    'header-color-colored',
    'header-control-bg-colored',
    'header-control-color-colored',
    'overlay-bg',
    'code-bg',
    'code-color',
  ];

  static VARS = [
    'primary-color',
    'secondary-color',
    'control-success-bg',
    'control-success-color',
    'control-warning-bg',
    'control-warning-color',
    'error-color',
    'alert-bg',
    'alert-color',
    'alert-error-bg',
    'alert-error-color',
    'alert-success-bg',
    'alert-success-color',
    'validation-error-color',
    'drawer-width',
    'pane-width',
    'header-height',
    'header-height-phone',
    'border-radius',
    'zindex-header',
    'zindex-pane',
    'zindex-composer',
    'zindex-dropdown',
    'zindex-modal-background',
    'zindex-modal',
    'zindex-alerts',
    'zindex-tooltip',
    'tooltip-bg',
    'tooltip-color',
    'online-user-circle-color',
    'link-color',
    'text-on-dark',
    'text-on-light',
  ];

  static MIXINS = [
    'animation',
    'animation-name',
    'animation-duration',
    'animation-timing-function',
    'animation-delay',
    'animation-iteration-count',
    'animation-direction',
    'animation-fill-mode',
    'backface-visibility',
    'box-shadow',
    'box-sizing',
    'content-columns',
    'hyphens',
    'scale',
    'scaleX',
    'scaleY',
    'skew',
    'translate',
    'translate3d',
    'rotate',
    'rotateX',
    'rotateY',
    'perspective',
    'perspective-origin',
    'transform-origin',
    'transition',
    'transition-property',
    'transition-delay',
    'transition-duration',
    'transition-timing-function',
    'transition-transform',
  ];

  replacements(file: string): Replacement[] {
    if (!file.endsWith('.less')) return [];

    const replacements: Record<string, string> = {};
    const declarations: Record<string, Record<'dark' | 'light', string>> = {};

    return [
      // Replace color functions with CSS variable declarations and usage.
      (_file, code) => {
        for (const colorFunction of LessChanges.colorFunctions(code)) {
          // In the order the call uses them: the first one names the declaration.
          const position = (variable: string) => colorFunction.search(new RegExp(`@${variable}(?![\\w-])`));
          const modeSpecific = LessChanges.MODE_SPECIFIC_VARS.filter((variable) => position(variable) !== -1).sort(
            (a, b) => position(a) - position(b)
          );

          if (modeSpecific.length === 0 || replacements[colorFunction]) continue;

          const newVarName = LessChanges.uniqueName(LessChanges.declarationName(colorFunction, modeSpecific[0]), declarations);

          replacements[colorFunction] = `var(${newVarName})`;
          declarations[newVarName] = {
            dark: LessChanges.forMode(colorFunction, modeSpecific, 'dark'),
            light: LessChanges.forMode(colorFunction, modeSpecific, 'light'),
          };
        }

        return null;
      },

      // Basic replacements.
      (_file, code) => {
        const replaceWithCssVars = (code: string) =>
          code
            // property: @variable => property: var(--variable)
            .replace(/^(\s+)([^:@]+):\s*(.*)@([\dA-z-]+)([^;]*);(.*)$/gim, (_, indent, property, before, variable, after, comments) => {
              if (
                LessChanges.vars().includes(variable) &&
                !/(fade|lighten|darken|mix|saturate|desaturate|shade|fadein|fadeout|spin|tint|greyscale|contrast)\(/.test(before)
              ) {
                return `${indent}${property}: ${before}var(--${variable})${after};${comments}`;
              }

              return _;
            });

        for (const [colorFunction, replacement] of Object.entries(replacements)) {
          code = code.split(colorFunction).join(replacement);
        }

        for (const mixin of LessChanges.MIXINS) {
          code = code.replace(new RegExp(`\\.${mixin}\\((.*?)\\);`, 'g'), `${mixin}: $1;`);
        }

        code = replaceWithCssVars(replaceWithCssVars(code))
          // light/dark mode
          .replace(/(\s+)&\s*when\s*\(\s*@config-dark-mode\s*\)\s*{/g, '$1[data-theme^=dark] & {')
          .replace(/(\s+)&\s*when\s*\(\s*@config-dark-mode\s*=\s*true\s*\)\s*{/g, '$1[data-theme^=dark] & {')
          .replace(/(\s+)&\s*when\s*\(\s*@config-dark-mode\s*=\s*false\s*\)\s*{/g, '$1[data-theme^=light] & {')
          // colored header
          .replace(/(\s+)&\s*when\s*\(\s*@config-colored-header\s*\)\s*{/g, '$1[data-colored-header=true] & {')
          .replace(/(\s+)&\s*when\s*\(\s*@config-colored-header\s*=\s*true\s*\)\s*{/g, '$1[data-colored-header=true] & {')
          .replace(/(\s+)&\s*when\s*\(\s*@config-colored-header\s*=\s*false\s*\)\s*{/g, '$1[data-colored-header=false] & {')
          // what couldn't be changed
          .replace(/^(.*@config-dark-mode.*)$/gm, '$1 /* @TODO: use [data-theme^=dark] and [data-theme^=light] instead */')
          .replace(/^(.*@config-colored-header.*)$/gm, '$1 /* @TODO: use [data-colored-header=true] and [data-colored-header=false] instead */')
          // calculations, keeping !important outside calc(), where it applies
          .replace(/:\s*(var\(.*?\)\s*[*+/-]\s*[^;]+?)(\s*!\s*important)?;/g, ': calc(~"$1")$2;')
          // calc() needs spaces around a minus, so a negated variable is multiplied by -1.
          .replace(/:\s*-\s*(var\(.*?\)\s*[*+/-]\s*[^;]+?)(\s*!\s*important)?;/g, ': calc(~"-1 * $1")$2;');

        if (Object.entries(declarations).length > 0) {
          let newLightVars = '[data-theme^=light] {';
          let newDarkVars = '[data-theme^=dark] {';

          for (const [varName, { light, dark }] of Object.entries(declarations)) {
            newLightVars += `\n  ${varName}: ${light};`;
            newDarkVars += `\n  ${varName}: ${dark};`;
          }

          newLightVars += '\n}';
          newDarkVars += '\n}';

          code += `\n\n${newLightVars}\n${newDarkVars}`;
        }

        return {
          updated: code,
        };
      },
    ];
  }

  targets(): string[] {
    return ['less/**/*', 'resources/less/**/*'];
  }

  gitCommit(): GitCommit {
    return {
      message: 'chore(2.0): `LESS` code changes',
      description: 'Many variables have been renamed to light/dark specific names and most are now used as CSS variables instead.',
    };
  }

  pauseMessage(): string {
    const link = 'https://docs.flarum.org/extend/update-2_0/#less-preprocessing';
    const readMore = chalk.dim(`Read more: ${link}`);
    const dataThemeDark = chalk.yellow.bold('[data-theme^=dark]');
    const dataThemeLight = chalk.yellow.bold('[data-theme^=light]');
    const dataColoredHeader = chalk.yellow.bold('[data-colored-header=true]');
    const dataColoredHeaderFalse = chalk.yellow.bold('[data-colored-header=false]');
    const configDarkMode = chalk.yellow('@config-dark-mode');
    const configColoredHeader = chalk.yellow('@config-colored-header');

    return `Many variables have been renamed to light/dark specific names and most are now used as CSS variables instead.
                     Light/Dark modes are now handled using vanilla CSS variables.

                     The ${configDarkMode} and ${configColoredHeader} variables no longer exist, use instead the following selectors:
                      - ${dataThemeDark} for dark mode
                      - ${dataThemeLight} for light mode
                      - ${dataColoredHeader} for colored header
                      - ${dataColoredHeaderFalse} for non-colored header

                      ${readMore}`;
  }

  static COLOR_FUNCTIONS = [
    'fade',
    'lighten',
    'darken',
    'mix',
    'saturate',
    'desaturate',
    'shade',
    'fadein',
    'fadeout',
    'spin',
    'tint',
    'greyscale',
    'contrast',
  ];

  /**
   * The outermost colour function calls in the code, each with its arguments
   * up to the matching parenthesis, so a call nested in another is part of it.
   */
  static colorFunctions(code: string): string[] {
    const calls: string[] = [];
    const start = new RegExp(`(?<![\\w-])(?:${LessChanges.COLOR_FUNCTIONS.join('|')})\\(`, 'g');
    let match;

    while ((match = start.exec(code))) {
      let depth = 0;
      let end = -1;

      for (let i = match.index + match[0].length - 1; i < code.length; i++) {
        if (code[i] === '(') depth++;
        else if (code[i] === ')' && --depth === 0) {
          end = i;
          break;
        }
      }

      // Unbalanced: leave the rest of the code as it is.
      if (end === -1) break;

      calls.push(code.slice(match.index, end + 1));
      start.lastIndex = end + 1;
    }

    return calls;
  }

  /**
   * The custom property a colour function call is declared as: the variable
   * it changes, then each function and each amount, in the order they appear,
   * such as --control-bg-lighten-fadein-5-2.
   */
  static declarationName(colorFunction: string, variable: string): string {
    const functions = colorFunction.match(new RegExp(`(?<![\\w-])(?:${LessChanges.COLOR_FUNCTIONS.join('|')})(?=\\()`, 'g')) ?? [];
    const amounts =
      colorFunction
        .replace(/@[\w-]+/g, '')
        .replace(/#[\da-f]+/gi, '')
        .match(/\d+(?:\.\d+)?/g) ?? [];

    // A custom property's name can't contain a dot.
    return `--${[variable, ...functions, ...amounts.map((amount) => amount.replace('.', '_'))].join('-')}`;
  }

  /** The name, or the first free one after it when another call already has it. */
  static uniqueName(name: string, declarations: Record<string, unknown>): string {
    let unique = name;

    for (let i = 2; declarations[unique]; i++) {
      unique = `${name}-${i}`;
    }

    return unique;
  }

  /** The call with each mode-specific variable replaced by its light or dark one. */
  static forMode(colorFunction: string, variables: string[], mode: 'dark' | 'light'): string {
    return variables.reduce((call, variable) => call.replace(new RegExp(`@${variable}(?![\\w-])`, 'g'), `@${variable}-${mode}`), colorFunction);
  }

  static vars(): string[] {
    return [...LessChanges.MODE_SPECIFIC_VARS, ...LessChanges.VARS];
  }
}
