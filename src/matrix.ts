// Runs every agent in every layout, from the repo root and from inside a package, and records which
// instruction files reached each captured request. `npm run matrix` prints the table and writes results.json.
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { AGENTS, type Agent, type RunOptions, runAgent } from './agents.ts';
import {
  type CanaryKey,
  CLAUDE_ONLY,
  canariesIn,
  GEMINI_SETTING,
  LAYOUTS,
  type Layout,
  writeExtraDir,
  writeLayout,
} from './layouts.ts';

export const SHORT: Record<CanaryKey, string> = {
  agents: 'AGENTS.md',
  claude: 'CLAUDE.md',
  local: 'CLAUDE.local.md',
  rules: '.claude/rules/claude.md',
  nested: 'packages/api/AGENTS.md',
  extraAgents: '--add-dir AGENTS.md',
  extraClaude: '--add-dir CLAUDE.md',
};

export type Run = {
  id: string;
  layout: string;
  agent: Agent;
  from: 'root' | 'packages/api';
  probe?: string;
  loaded: Partial<Record<CanaryKey, number>>;
  exitCode: number | null;
};

type Plan = {
  id: string;
  layout: Layout;
  agent: Agent;
  from: Run['from'];
  probe?: string;
  extra?: (root: string) => Promise<Partial<RunOptions>>;
};

const byId = (id: string) => LAYOUTS.find((l) => l.id === id) as Layout;

export function plans(): Plan[] {
  const list: Plan[] = [];
  for (const layout of LAYOUTS)
    for (const from of ['root', 'packages/api'] as const)
      for (const agent of AGENTS)
        list.push({ id: `${layout.id}/${agent}/${from}`, layout, agent, from });
  const both = {
    pluginConfigs: {
      'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md-and-agents-md' } },
    },
  };
  const probe = (
    id: string,
    layout: Layout,
    agent: Agent,
    from: Run['from'],
    probe: string,
    extra: Plan['extra'],
  ) => list.push({ id, layout, agent, from, probe, extra });
  // Opening a file inside the package: does the package's AGENTS.md arrive after the read?
  for (const agent of ['claude', 'gemini'] as const)
    probe(
      `read-in-package/${agent}`,
      byId('shared'),
      agent,
      'root',
      'reads packages/api/index.ts',
      async (root) => ({
        script: { readPath: join(root, 'packages/api/index.ts') },
      }),
    );
  // The import from a subfolder, after saying yes to Claude Code's external-imports dialog.
  probe(
    'import-approved/claude',
    byId('import'),
    'claude',
    'packages/api',
    'external imports approved',
    async (root) => ({
      approveImportsFor: [root, join(root, 'packages/api')],
    }),
  );
  // The Project instructions setting at claude-md-and-agents-md, from a user's settings.
  for (const from of ['root', 'packages/api'] as const)
    probe(
      `setting-both/claude/${from}`,
      byId('both'),
      'claude',
      from,
      'instructionFiles: claude-md-and-agents-md',
      async () => ({
        claudeSettings: both,
      }),
    );
  // A second folder added with --add-dir, with CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1.
  probe(
    'add-dir/claude',
    byId('agents-only'),
    'claude',
    'root',
    '--add-dir ../extra',
    async (root) => {
      const dir = `${root}-extra`;
      await writeExtraDir(dir);
      return { addDir: dir };
    },
  );
  // Gemini's context.fileName in the repo's .gemini/settings.json, then in the user's own settings.
  for (const from of ['root', 'packages/api'] as const) {
    probe(
      `gemini-setting/repo/${from}`,
      GEMINI_SETTING,
      'gemini',
      from,
      'context.fileName in .gemini/settings.json',
      undefined,
    );
    probe(
      `gemini-setting/user/${from}`,
      byId('agents-only'),
      'gemini',
      from,
      'context.fileName in ~/.gemini/settings.json',
      async () => ({
        geminiUserSettings: { context: { fileName: ['AGENTS.md', 'GEMINI.md'] } },
      }),
    );
  }
  // Codex told to fall back to CLAUDE.md, in a repo that only has CLAUDE.md and in one that has both.
  for (const layout of [CLAUDE_ONLY, byId('both')])
    probe(
      `codex-fallback/${layout.id}`,
      layout,
      'codex',
      'root',
      'project_doc_fallback_filenames=["CLAUDE.md"]',
      async () => ({
        codexFallback: true,
      }),
    );
  return list;
}

async function runPlan(p: Plan): Promise<Run> {
  const root = await realpath(await mkdtemp(join(tmpdir(), `layout-${p.layout.id}-`)));
  execFileSync('git', ['init', '-q'], { cwd: root });
  await writeLayout(root, p.layout);
  const extra = p.extra ? await p.extra(root) : {};
  const cwd = p.from === 'root' ? root : join(root, 'packages/api');
  const result = await runAgent(p.agent, { cwd, ...extra });
  const run: Run = {
    id: p.id,
    layout: p.layout.id,
    agent: p.agent,
    from: p.from,
    loaded: canariesIn(result.bodies),
    exitCode: result.exitCode,
  };
  if (p.probe) run.probe = p.probe;
  if (result.bodies.length === 0)
    throw new Error(`${p.id}: the CLI sent nothing\n${result.output.slice(-2000)}`);
  return run;
}

export async function runAll(list = plans(), parallel = 4): Promise<Run[]> {
  const runs: Run[] = new Array(list.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: parallel }, async () => {
      while (next < list.length) {
        const i = next++;
        runs[i] = await runPlan(list[i]);
      }
    }),
  );
  return runs;
}

const pkgVersion = async (name: string) =>
  JSON.parse(
    await readFile(join(import.meta.dirname, '..', 'node_modules', name, 'package.json'), 'utf8'),
  ).version as string;

export async function versions() {
  return {
    claude: await pkgVersion('@anthropic-ai/claude-code'),
    codex: await pkgVersion('@openai/codex'),
    gemini: await pkgVersion('@google/gemini-cli'),
    node: process.version,
    os: `${platform()} ${release()} ${arch()}`,
    cpu: cpus()[0]?.model ?? 'unknown',
  };
}

export const cell = (loaded: Run['loaded']) =>
  Object.keys(loaded).length === 0
    ? 'nothing'
    : (Object.entries(loaded) as [CanaryKey, number][])
        .map(([k, n]) => (n > 1 ? `${SHORT[k]} x${n}` : SHORT[k]))
        .join(' + ');

export function table(runs: Run[], from: Run['from']): string {
  const rows = LAYOUTS.map((l) => {
    const cells = AGENTS.map((a) =>
      cell(
        runs.find((r) => r.layout === l.id && r.agent === a && r.from === from && !r.probe)
          ?.loaded ?? {},
      ),
    );
    return [l.label, ...cells];
  });
  const head = ['Layout', 'Claude Code', 'Codex', 'Gemini CLI'];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r: string[]) =>
    r
      .map((c, i) => c.padEnd(widths[i]))
      .join('  ')
      .trimEnd();
  return [line(head), ...rows.map(line)].join('\n');
}

if (import.meta.main) {
  const runs = await runAll();
  const v = await versions();
  console.log(`Claude Code ${v.claude}, Codex ${v.codex}, Gemini CLI ${v.gemini}`);
  console.log(`\nStarted in the repo root:\n${table(runs, 'root')}`);
  console.log(`\nStarted in packages/api:\n${table(runs, 'packages/api')}`);
  console.log('\nProbes:');
  for (const r of runs.filter((r) => r.probe)) console.log(`${r.id}: ${cell(r.loaded)}`);
  await writeFile(
    'results.json',
    `${JSON.stringify({ date: new Date().toISOString().slice(0, 10), versions: v, runs }, null, 2)}\n`,
  );
}
