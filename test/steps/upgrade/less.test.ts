import LessChanges from '../../../src/steps/upgrade/twopointoh/less';

/** The Less file as the step writes it back. */
async function upgrade(code: string): Promise<string> {
  const step = new LessChanges({} as any, '/extension', 1, 1, false);
  const result = await step.applyReplacements('less/forum.less', code, step.advancedContent('less/forum.less', code));

  return result.updated as string;
}

describe('the Less step', () => {
  describe('light/dark mode and colored header guards', () => {
    it('converts every guard in a file, not only the first', async () => {
      const code = await upgrade(
        [
          '.A {',
          '  color: red;',
          '  & when (@config-dark-mode = true) {',
          '    color: blue;',
          '  }',
          '}',
          '.B {',
          '  & when (@config-dark-mode = true) {',
          '    color: green;',
          '  }',
          '}',
        ].join('\n')
      );

      expect(code).toBe(
        [
          '.A {',
          '  color: red;',
          '  [data-theme^=dark] & {',
          '    color: blue;',
          '  }',
          '}',
          '.B {',
          '  [data-theme^=dark] & {',
          '    color: green;',
          '  }',
          '}',
        ].join('\n')
      );
    });

    it.each([
      ['@config-dark-mode', '[data-theme^=dark]'],
      ['@config-dark-mode = true', '[data-theme^=dark]'],
      ['@config-dark-mode = false', '[data-theme^=light]'],
      ['@config-colored-header', '[data-colored-header=true]'],
      ['@config-colored-header = true', '[data-colored-header=true]'],
      ['@config-colored-header = false', '[data-colored-header=false]'],
    ])('converts each "%s" guard on its own line, keeping its indentation', async (guard, selector) => {
      const code = await upgrade(`.A {\n  & when (${guard}) {\n    color: blue;\n  }\n  & when (${guard}) {\n    color: green;\n  }\n}`);

      expect(code).toBe(`.A {\n  ${selector} & {\n    color: blue;\n  }\n  ${selector} & {\n    color: green;\n  }\n}`);
      expect(code).not.toContain('@TODO');
    });

    it('still leaves a @TODO on a use it cannot convert', async () => {
      const code = await upgrade('.mixin() when (@config-dark-mode) {\n  color: blue;\n}');

      expect(code).toContain('/* @TODO: use [data-theme^=dark] and [data-theme^=light] instead */');
    });
  });

  describe('calculations', () => {
    it('wraps a calculation with a CSS variable in calc()', async () => {
      const code = await upgrade('.Foo {\n  margin-top: @header-height / 2;\n}');

      expect(code).toBe('.Foo {\n  margin-top: calc(~"var(--header-height) / 2");\n}');
    });

    it('keeps !important outside calc(), where the browser accepts it', async () => {
      const code = await upgrade('.Foo {\n  margin-top: @header-height / 2 !important;\n  width: @drawer-width - 10px ! important;\n}');

      expect(code).toBe(
        '.Foo {\n  margin-top: calc(~"var(--header-height) / 2") !important;\n  width: calc(~"var(--drawer-width) - 10px") ! important;\n}'
      );
    });

    it('negates a variable in a way calc() accepts, which needs spaces around a minus', async () => {
      const code = await upgrade('.Foo {\n  margin-top: -@header-height / 2;\n  margin-left: - @drawer-width + 10px !important;\n}');

      expect(code).toBe(
        '.Foo {\n  margin-top: calc(~"-1 * var(--header-height) / 2");\n  margin-left: calc(~"-1 * var(--drawer-width) + 10px") !important;\n}'
      );
    });
  });

  describe('colour functions of light/dark variables', () => {
    it('declares a call for each mode, under a name from the variable, function and amount', async () => {
      const code = await upgrade('.Foo {\n  color: darken(@control-bg, 5%);\n}');

      expect(code).toBe(
        [
          '.Foo {',
          '  color: var(--control-bg-darken-5);',
          '}',
          '',
          '[data-theme^=light] {',
          '  --control-bg-darken-5: darken(@control-bg-light, 5%);',
          '}',
          '[data-theme^=dark] {',
          '  --control-bg-darken-5: darken(@control-bg-dark, 5%);',
          '}',
        ].join('\n')
      );
    });

    it('replaces and declares a nested call whole', async () => {
      const code = await upgrade('.Foo {\n  border-color: lighten(fadein(@control-bg, 5%), 2%);\n}');

      expect(code).toContain('  border-color: var(--control-bg-lighten-fadein-5-2);\n');
      expect(code).toContain('  --control-bg-lighten-fadein-5-2: lighten(fadein(@control-bg-light, 5%), 2%);\n');
      expect(code).toContain('  --control-bg-lighten-fadein-5-2: lighten(fadein(@control-bg-dark, 5%), 2%);\n');
    });

    it('gives nested calls that differ only in the outer amount their own variables', async () => {
      const code = await upgrade('.Foo {\n  color: lighten(fadein(@control-bg, 5%), 2%);\n  background: lighten(fadein(@control-bg, 5%), 8%);\n}');

      expect(code).toContain('  color: var(--control-bg-lighten-fadein-5-2);\n');
      expect(code).toContain('  background: var(--control-bg-lighten-fadein-5-8);\n');
    });

    it('replaces every use of the same call, and declares it once', async () => {
      const code = await upgrade('.Foo {\n  color: darken(@control-bg, 5%);\n}\n.Bar {\n  color: darken(@control-bg, 5%);\n}');

      expect(code.match(/color: var\(--control-bg-darken-5\);/g)).toHaveLength(2);
      expect(code.match(/--control-bg-darken-5: darken\(@control-bg-light, 5%\);/g)).toHaveLength(1);
    });

    it('uses the light and dark version of every variable in the call', async () => {
      const code = await upgrade('.Foo {\n  color: mix(@body-bg, @text-color, 50%);\n}');

      expect(code).toContain('  --body-bg-mix-50: mix(@body-bg-light, @text-color-light, 50%);\n');
      expect(code).toContain('  --body-bg-mix-50: mix(@body-bg-dark, @text-color-dark, 50%);\n');
    });

    it('names the declaration after the first light/dark variable the call uses', async () => {
      const code = await upgrade('.Foo {\n  color: mix(@text-color, @body-bg, 50%);\n}');

      expect(code).toContain('  color: var(--text-color-mix-50);\n');
    });

    it('tells apart variables whose names start the same', async () => {
      const code = await upgrade('.Foo {\n  color: darken(@header-bg-colored, 5%);\n}');

      expect(code).toContain('  --header-bg-colored-darken-5: darken(@header-bg-colored-light, 5%);\n');
    });

    it('gives different calls that would share a name a variable each', async () => {
      const code = await upgrade('.Foo {\n  color: mix(@body-bg, #fff, 50%);\n  background: mix(@body-bg, #000, 50%);\n}');

      expect(code).toContain('  color: var(--body-bg-mix-50);\n');
      expect(code).toContain('  background: var(--body-bg-mix-50-2);\n');
      expect(code).toContain('  --body-bg-mix-50-2: mix(@body-bg-light, #000, 50%);\n');
    });

    it('names a decimal amount without a dot, which a custom property name cannot contain', async () => {
      const code = await upgrade('.Foo {\n  color: fade(@text-color, 0.5);\n}');

      expect(code).toContain('  color: var(--text-color-fade-0_5);\n');
    });

    it('leaves colour functions of other values alone', async () => {
      const code = await upgrade('.Foo {\n  color: darken(#fff, 5%);\n  filter: contrast(1.2);\n}');

      expect(code).toBe('.Foo {\n  color: darken(#fff, 5%);\n  filter: contrast(1.2);\n}');
    });
  });
});
