import { parse } from '@babel/parser';
import Confirm, { rewriteConfirms } from '../../../../src/steps/upgrade/twopointone/frontend/confirm';
import { parserPlugins } from '../../../../src/steps/upgrade/twopointone/todo-comments';

/** The rewritten code, which must still parse; the code as it was when nothing was rewritten. */
function rewrite(code: string, file = 'js/src/admin/components/ThingModal.tsx'): string {
  const result = rewriteConfirms(file, code);

  if (result) expect(() => parse(result.code, { sourceType: 'module', plugins: parserPlugins(file) })).not.toThrow();

  return result?.code ?? code;
}

const IMPORTS = `import app from 'flarum/admin/app';
import extractText from 'flarum/common/utils/extractText';
`;

describe('the 2.1 confirm() step', () => {
  describe('in real extensions', () => {
    it('rewrites a method that asks before it deletes', () => {
      // fof/masquerade's FieldEditModal.
      const code = `${IMPORTS}
export default class FieldEditModal extends FormModal {
  delete() {
    if (confirm(extractText(app.translator.trans('fof-masquerade.admin.fields.delete-confirmation', { field: this.name() })))) {
      this.loading = true;
      this.field.delete().then(() => this.hide());
    }
  }
}
`;

      expect(rewrite(code)).toBe(`import app from 'flarum/admin/app';

export default class FieldEditModal extends FormModal {
  async delete() {
    if (await app.confirm({ message: app.translator.trans('fof-masquerade.admin.fields.delete-confirmation', { field: this.name() }) })) {
      this.loading = true;
      this.field.delete().then(() => this.hide());
    }
  }
}
`);
    });

    it('makes a void method return Promise<void>', () => {
      // fof/links' EditLinkModal.
      const code = `${IMPORTS}
export default class EditLinkModal extends Modal {
  delete(): void {
    if (!confirm(extractText(app.translator.trans('fof-links.admin.edit_link.delete_link_confirmation')))) {
      return;
    }

    this.link.delete();
  }
}
`;

      expect(rewrite(code)).toContain(`  async delete(): Promise<void> {
    if (!(await app.confirm({ message: app.translator.trans('fof-links.admin.edit_link.delete_link_confirmation') }))) {
      return;
    }`);
    });

    it('rewrites a method that returns what an async method of its class returns', () => {
      // fof/masquerade's FieldList.
      const code = `${IMPORTS}
export default class FieldList extends Component {
  deletePermanently(field: Field) {
    if (!confirm(extractText(app.translator.trans('fof-masquerade.admin.fields.delete-permanently-confirmation')))) {
      return;
    }

    return this.performAction(field, () => field.delete());
  }

  protected async performAction(field: Field, action: () => Promise<unknown>) {
    await action();
  }
}
`;

      expect(rewrite(code)).toContain('  async deletePermanently(field: Field) {');
    });
  });

  describe('rewrites', () => {
    it('window.confirm() too', () => {
      expect(rewrite(`${IMPORTS}\nfunction go() {\n  if (window.confirm('Sure?')) leave();\n}\n`)).toContain(
        "async function go() {\n  if (await app.confirm({ message: 'Sure?' })) leave();"
      );
    });

    it('an event handler written as an arrow function, even one that returns the answer', () => {
      const code = `${IMPORTS}\nconst button = <Button onclick={() => confirm('Sure?') && this.remove()}>Remove</Button>;\n`;

      expect(rewrite(code)).toContain("onclick={async () => (await app.confirm({ message: 'Sure?' })) && this.remove()}");
    });

    it('an event handler bound to this', () => {
      const code = `${IMPORTS}\nconst attrs = {\n  onclick: function () {\n    if (confirm('Sure?')) this.remove();\n  }.bind(this),\n};\n`;

      expect(rewrite(code)).toContain('  onclick: async function () {');
    });

    it('an extend() callback', () => {
      const code = `${IMPORTS}\nextend(PostControls, 'moderationControls', function (items) {\n  if (confirm('Sure?')) items.remove('edit');\n});\n`;

      expect(rewrite(code)).toContain("extend(PostControls, 'moderationControls', async function (items) {");
    });

    it('a class property arrow function', () => {
      const code = `${IMPORTS}\nclass Thing {\n  remove = () => {\n    if (confirm('Sure?')) this.thing.delete();\n  };\n}\n`;

      expect(rewrite(code)).toContain('  remove = async () => {');
    });

    it('a method of an object, such as a controls utility', () => {
      const code = `${IMPORTS}\nexport default {\n  deleteAction() {\n    if (!confirm('Sure?')) return;\n    this.delete();\n  },\n};\n`;

      expect(rewrite(code)).toContain('  async deleteAction() {');
    });

    it('a function that is already async, without adding async again', () => {
      const code = `${IMPORTS}\nasync function go() {\n  if (confirm('Sure?')) await leave();\n}\n`;

      expect(rewrite(code)).toBe(`${IMPORTS}\nasync function go() {\n  if (await app.confirm({ message: 'Sure?' })) await leave();\n}\n`);
    });

    it('every call in the function, making it async once', () => {
      const code = `${IMPORTS}\nfunction go() {\n  if (!confirm('One?')) return;\n  if (!confirm('Two?')) return;\n  leave();\n}\n`;
      const updated = rewrite(code);

      expect(updated.match(/async/g)).toHaveLength(1);
      expect(updated.match(/await app\.confirm/g)).toHaveLength(2);
    });

    it('a static method, keeping async after the modifiers', () => {
      const code = `${IMPORTS}\nclass Thing {\n  public static remove(): void {\n    if (confirm('Sure?')) go();\n  }\n}\n`;

      expect(rewrite(code)).toContain('  public static async remove(): Promise<void> {');
    });

    it('a method with a computed name', () => {
      const code = `${IMPORTS}\nclass Thing {\n  ['remove']() {\n    if (confirm('Sure?')) go();\n  }\n}\n`;

      expect(rewrite(code, 'js/src/admin/Thing.js')).toContain("  async ['remove']() {");
    });

    it('an answer kept in a variable, without brackets', () => {
      expect(rewrite(`${IMPORTS}\nfunction go() {\n  const sure = confirm('Sure?');\n  if (sure) leave();\n}\n`)).toContain(
        "  const sure = await app.confirm({ message: 'Sure?' });"
      );
    });
  });

  describe('leaves', () => {
    it.each([
      ['a function that returns the answer', "function sure() {\n  return confirm('Sure?');\n}"],
      ['a function that returns something else', "function go() {\n  if (!confirm('Sure?')) return false;\n  leave();\n}"],
      ['a function typed to return a boolean', "function go(): boolean {\n  if (!confirm('Sure?')) return;\n  leave();\n}"],
      ['a callback that would not wait for it', 'function go(items) {\n  items.forEach((item) => {\n    if (confirm(item)) remove(item);\n  });\n}'],
      ['a concise callback whose answer is read', 'const kept = items.filter((item) => confirm(item));'],
      ['a handler that stops the event after it asks', "function go(e) {\n  if (!confirm('Leave?')) {\n    e.preventDefault();\n  }\n}"],
      ['a getter', "class Thing {\n  get sure() {\n    if (confirm('Sure?')) go();\n  }\n}"],
      ['a generator', "function* go() {\n  if (confirm('Sure?')) yield 1;\n}"],
      ['code outside any function', "if (confirm('Sure?')) go();"],
      ['a confirm() of its own', "function confirm(message) {\n  return true;\n}\nfunction go() {\n  if (confirm('Sure?')) leave();\n}"],
      ['another object’s confirm()', "function go() {\n  if (this.confirm('Sure?')) leave();\n}"],
    ])('%s', (_what, body) => {
      const code = `${IMPORTS}\n${body}\n`;

      expect(rewriteConfirms('js/src/admin/thing.ts', code)).toBeNull();
    });

    it("code the parser can't read", () => {
      expect(rewriteConfirms('js/src/admin/thing.js', 'function go() {\n  if (confirm("x")) const = ;\n}\n')).toBeNull();
    });
  });

  describe('imports', () => {
    it('import app from the frontend the file is in, where the file does not', () => {
      expect(
        rewrite(
          "import Button from 'flarum/common/components/Button';\n\nfunction go() {\n  if (confirm('Sure?')) leave();\n}\n",
          'js/src/forum/go.js'
        )
      ).toBe(
        "import Button from 'flarum/common/components/Button';\nimport app from 'flarum/forum/app';\n\nasync function go() {\n  if (await app.confirm({ message: 'Sure?' })) leave();\n}\n"
      );
    });

    it('import app in a file without imports', () => {
      expect(rewrite("function go() {\n  if (confirm('Sure?')) leave();\n}\n", 'js/src/common/go.js')).toMatch(
        /^import app from 'flarum\/common\/app';\n\nasync function go/
      );
    });

    it('put the import of app in place of an import of extractText that goes', () => {
      const code = "import extractText from 'flarum/common/utils/extractText';\n\nfunction go() {\n  if (confirm(extractText('x'))) leave();\n}\n";

      expect(rewrite(code, 'js/src/admin/go.js')).toBe(
        "import app from 'flarum/admin/app';\n\nasync function go() {\n  if (await app.confirm({ message: 'x' })) leave();\n}\n"
      );
    });

    it('keep extractText while something else uses it', () => {
      const code = `${IMPORTS}\nfunction go() {\n  if (confirm(extractText('x'))) leave();\n}\nconst title = extractText('y');\n`;

      expect(rewrite(code)).toContain("import extractText from 'flarum/common/utils/extractText';");
    });

    it('keep extractText around a message it cannot rewrite', () => {
      const code = `${IMPORTS}\nfunction go() {\n  if (confirm(extractText('x'))) leave();\n}\nconst kept = items.filter((item) => confirm(extractText(item)));\n`;

      expect(rewrite(code)).toContain("import extractText from 'flarum/common/utils/extractText';");
    });
  });

  it('leaves the rest of the file exactly as it was', async () => {
    const step = new Confirm({} as any, '/extension', 1, 1, false);
    const code = `${IMPORTS}\nconst  odd   = {a:1}\nfunction go() {\n  if (confirm('Sure?'))   leave();\n}\n`;
    const result = await step.applyReplacements('js/src/admin/go.js', code, step.advancedContent('js/src/admin/go.js', code));

    expect(result.updated).toBe(
      `${IMPORTS}\nconst  odd   = {a:1}\nasync function go() {\n  if (await app.confirm({ message: 'Sure?' }))   leave();\n}\n`
    );
  });
});
