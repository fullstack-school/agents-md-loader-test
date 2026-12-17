// Each claim in the article, checked against what the CLIs actually sent to the capture server.
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { AGENTS } from '../src/agents.ts';
import { type Run, runAll } from '../src/matrix.ts';

let runs: Run[] = [];
const get = (id: string) => {
  const run = runs.find((r) => r.id === id);
  assert.ok(run, `no run ${id}`);
  return Object.keys(run.loaded).sort();
};

before(
  async () => {
    runs = await runAll();
  },
  { timeout: 600_000 },
);

describe('Claude Code', () => {
  test('reads AGENTS.md when it is the only instruction file', () => {
    assert.deepEqual(get('agents-only/claude/root'), ['agents']);
  });
  test('drops AGENTS.md as soon as a CLAUDE.md exists', () => {
    assert.deepEqual(get('both/claude/root'), ['claude']);
    assert.deepEqual(get('both/claude/packages/api'), ['claude']);
  });
  test('drops AGENTS.md for a CLAUDE.local.md too', () => {
    assert.deepEqual(get('local/claude/root'), ['local']);
  });
  test('an @AGENTS.md import works from the root but not from a subfolder', () => {
    assert.deepEqual(get('import/claude/root'), ['agents', 'claude']);
    assert.deepEqual(get('import/claude/packages/api'), ['claude']);
  });
  test('the subfolder import works once external imports are approved', () => {
    assert.deepEqual(get('import-approved/claude'), ['agents', 'claude']);
  });
  test('a CLAUDE.md symlink sends AGENTS.md once, from anywhere', () => {
    for (const from of ['root', 'packages/api']) {
      assert.deepEqual(get(`symlink/claude/${from}`), ['agents']);
      assert.equal(runs.find((r) => r.id === `symlink/claude/${from}`)?.loaded.agents, 1);
    }
  });
  test('.claude/rules/ loads beside AGENTS.md without switching it off', () => {
    assert.deepEqual(get('shared/claude/root'), ['agents', 'rules']);
  });
  test("a package's AGENTS.md arrives once Claude reads a file in it", () => {
    assert.deepEqual(get('shared/claude/root'), ['agents', 'rules']);
    assert.deepEqual(get('read-in-package/claude'), ['agents', 'nested', 'rules']);
  });
  test('claude-md-and-agents-md loads both files', () => {
    assert.deepEqual(get('setting-both/claude/root'), ['agents', 'claude']);
  });
  test('--add-dir loads the added folder’s CLAUDE.md but not its AGENTS.md', () => {
    assert.deepEqual(get('add-dir/claude'), ['agents', 'extraClaude']);
  });
});

describe('Codex', () => {
  test('sends AGENTS.md in every layout and never CLAUDE.md', () => {
    for (const r of runs.filter((r) => r.agent === 'codex' && !r.probe)) {
      assert.ok(r.loaded.agents, `${r.id} lacks AGENTS.md`);
      assert.ok(!r.loaded.claude && !r.loaded.local, `${r.id} sent a CLAUDE file`);
    }
  });
  test("adds the package's AGENTS.md when started inside it", () => {
    assert.deepEqual(get('agents-only/codex/packages/api'), ['agents', 'nested']);
  });
  test('a CLAUDE.md fallback name only counts where there is no AGENTS.md', () => {
    assert.deepEqual(get('codex-fallback/claude-only'), ['claude']);
    assert.deepEqual(get('codex-fallback/both'), ['agents']);
  });
});

describe('Gemini CLI', () => {
  test('sends neither AGENTS.md nor CLAUDE.md by default', () => {
    for (const layout of ['agents-only', 'both', 'import', 'symlink', 'local'])
      assert.deepEqual(get(`${layout}/gemini/root`), [], layout);
  });
  test("a repo's .gemini/settings.json only counts when started at the root", () => {
    assert.deepEqual(get('gemini-setting/repo/root'), ['agents']);
    assert.deepEqual(get('gemini-setting/repo/packages/api'), []);
  });
  test('the same setting in the user’s own settings works from a subfolder', () => {
    assert.deepEqual(get('gemini-setting/user/packages/api'), ['agents', 'nested']);
  });
});

describe('the shared layout', () => {
  test('every agent sends AGENTS.md exactly once, from the root and from a package', () => {
    for (const agent of AGENTS)
      for (const from of ['root', 'packages/api']) {
        const run = runs.find((r) => r.id === `shared/${agent}/${from}`);
        assert.equal(run?.loaded.agents, 1, `${agent} from ${from}`);
      }
  });
});
