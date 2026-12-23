import MiscFrontendChanges from '../../../src/steps/upgrade/twopointoh/frontend/misc';

/** The file as the step writes it back. */
async function upgrade(code: string, file = 'js/src/forum/index.js'): Promise<string> {
  const step = new MiscFrontendChanges({} as any, '/extension', 1, 1, false);
  const result = await step.applyReplacements(file, code, step.advancedContent(file, code));

  return result.updated as string;
}

describe('the misc frontend step, on app.search', () => {
  it('moves every use of 1.x search state under app.search.state, not only the first', async () => {
    const code = await upgrade('const params = app.search.params();\napp.search.clear();\n');

    expect(code).toBe('const params = app.search.state.params();\napp.search.state.clear();\n');
  });

  it("leaves 2.0's app.search.state and app.search.gambits as they are", async () => {
    // A file that is already on 2.0 is run through the upgrade again.
    const source = "const params = app.search.state.params();\nconst query = app.search.gambits.apply('discussions', q);\n";

    expect(await upgrade(source)).toBe(source);
  });
});
