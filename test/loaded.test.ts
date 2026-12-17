import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LAYOUTS, writeLayout } from '../src/layouts.ts';
import { loaded, sent } from '../src/loaded.ts';

async function repoWith(id: string): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), `loaded-${id}-`)));
  execFileSync('git', ['init', '-q'], { cwd: root });
  await writeLayout(root, LAYOUTS.find((l) => l.id === id) ?? LAYOUTS[0]);
  return root;
}

test('sent() finds a file by its longest line, JSON-escaped', () => {
  assert.equal(
    sent('# Rules\n\n- Use "pnpm", not npm.\n', ['{"text":"- Use \\"pnpm\\", not npm."}']),
    true,
  );
  assert.equal(sent('# Rules\n\n- Use pnpm.\n', ['{"text":"nothing here"}']), false);
  assert.equal(sent('@AGENTS.md\n', ['anything']), null);
});

test('loaded() reports Claude Code missing AGENTS.md beside a CLAUDE.md', {
  timeout: 180_000,
}, async () => {
  const table = await loaded(await repoWith('both'));
  assert.deepEqual(table['AGENTS.md'], { claude: false, codex: true, gemini: false });
  assert.deepEqual(table['CLAUDE.md'], { claude: true, codex: false, gemini: false });
});

test('loaded() reports all three agents sending AGENTS.md in the shared layout', {
  timeout: 180_000,
}, async () => {
  const table = await loaded(await repoWith('shared'), 'packages/api');
  assert.deepEqual(table['AGENTS.md'], { claude: true, codex: true, gemini: true });
});
