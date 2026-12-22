import { masked, toLogical } from '../../../../src/steps/upgrade/twopointone/frontend/logical-properties';
import { withTodos } from '../../../../src/steps/upgrade/twopointone/todo-comments';

/** What the step makes of a Less file: the rewritten code, with its TODOs. */
const convert = (code: string) => {
  const result = toLogical(code);

  return result ? withTodos('less/forum.less', result.code, result.todos) : code;
};

describe('Less logical properties', () => {
  it.each([
    ['margin-left: 10px;', 'margin-inline-start: 10px;'],
    ['margin-right: auto;', 'margin-inline-end: auto;'],
    ['padding-left: @padding;', 'padding-inline-start: @padding;'],
    ['padding-right: calc(~"0px - var(--gap)");', 'padding-inline-end: calc(~"0px - var(--gap)");'],
    ['border-left: 1px solid var(--control-bg);', 'border-inline-start: 1px solid var(--control-bg);'],
    ['border-right-color: transparent;', 'border-inline-end-color: transparent;'],
    ['border-left-width: 0;', 'border-inline-start-width: 0;'],
    ['left: 0;', 'inset-inline-start: 0;'],
    ['right: -10px !important;', 'inset-inline-end: -10px !important;'],
    ['float: left;', 'float: inline-start;'],
    ['float: right !important;', 'float: inline-end !important;'],
    ['clear: right;', 'clear: inline-end;'],
    ['text-align: left;', 'text-align: start;'],
    ['text-align: right;', 'text-align: end;'],
  ])('rewrites %s', (from, to) => {
    expect(convert(`.Rocket {\n  ${from}\n}\n`)).toBe(`.Rocket {\n  ${to}\n}\n`);
  });

  it.each([
    'margin: 0 10px 0 5px;',
    'float: none;',
    'text-align: center;',
    'clear: both;',
    'border-top-left-radius: 4px;',
    'top: 0;',
    'transition: left 0.2s;',
    '@margin-left: 10px;',
    'background-position: left top;',
  ])('leaves %s alone', (declaration) => {
    expect(toLogical(`.Rocket {\n  ${declaration}\n}\n`)).toBeNull();
  });

  it('rewrites several declarations on one line, and keeps the rest of the file as it was', () => {
    const code = '.Rocket{margin-left:0;padding-right:4px}\r\n.Rocket-name { float: left; color: red; }\r\n';

    expect(convert(code)).toBe('.Rocket{margin-inline-start:0;padding-inline-end:4px}\r\n.Rocket-name { float: inline-start; color: red; }\r\n');
  });

  it('leaves selectors, comments and strings alone', () => {
    const code = `// margin-left: 10px;
/* left: 0;
   text-align: left; */
.left:hover, .Rocket-right {
  content: "; left: 0";
  background: url(http://example.com/left.png);
  margin-left: 5px;
}
`;

    expect(convert(code)).toBe(code.replace('margin-left: 5px', 'margin-inline-start: 5px'));
  });

  it('keeps left and right in a rule that also translates, with a TODO', () => {
    const code = `.Rocket-badge {
  position: absolute;
  left: 50%;
  margin-left: -10px;
  transform: translateX(-50%);
}
.Rocket-tail {
  left: 0;
}
`;

    expect(convert(code)).toBe(`.Rocket-badge {
  position: absolute;
  // @TODO: Left as left/right: this rule also translates, and a translate does not mirror in right-to-left languages as inset-inline-start/end would. https://docs.flarum.org/extend/update-2_x/#theme-and-less
  left: 50%;
  margin-inline-start: -10px;
  transform: translateX(-50%);
}
.Rocket-tail {
  inset-inline-start: 0;
}
`);
  });

  it('checks for a translate in the rule the declaration is in, nested rules included', () => {
    const code = `.Rocket {
  right: 0;

  &:hover {
    transform: translate(2px, 0);
  }
}
.Rocket-tail {
  right: 0;
  .Rocket-flame { color: red; }
}
`;
    const result = toLogical(code)!;

    expect(result.todos.map((todo) => todo.line)).toEqual([1]);
    expect(convert(code)).toContain('.Rocket-tail {\n  inset-inline-end: 0;');
  });

  it('does not add the TODO again on a second run', () => {
    const once = convert('.Rocket {\n  left: 50%;\n  transform: translateX(-50%);\n}\n');

    expect(convert(once)).toBe(once);
  });

  it('blanks out comments and strings without moving anything', () => {
    const code = 'a { /* x */ content: "y"; } // z\nb { c: url(http://d); }';

    expect(masked(code)).toHaveLength(code.length);
    expect(masked(code)).toBe('a {         content:    ; }     \nb { c: url(http://d); }');
  });
});
