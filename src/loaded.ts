// Which of your repo's instruction files does each agent send to the model?
//   node src/loaded.ts <repo> [--from <subfolder>] [--require AGENTS.md]
// Exits 1 when an agent didn't send a required file, so it can run in CI.
import { glob, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { AGENTS, type Agent, runAgent } from './agents.ts';

const PATTERNS = [
  '**/AGENTS.md',
  '**/CLAUDE.md',
  '**/CLAUDE.local.md',
  '**/GEMINI.md',
  '.claude/rules/**/*.md',
];

export async function instructionFiles(repo: string): Promise<string[]> {
  const found = new Set<string>();
  for (const pattern of PATTERNS)
    for await (const file of glob(pattern, {
      cwd: repo,
      exclude: (f) => /(^|\/)(node_modules|\.git)$/.test(String(f)),
    }))
      found.add(String(file));
  return [...found].sort();
}

// #region sent
// A file counts as sent when its longest line reaches the request body (JSON-escaped, as the CLI sends it).
// A file that only imports others (GEMINI.md holding `@AGENTS.md`) has nothing of its own to find: null.
export function sent(content: string, bodies: string[]): boolean | null {
  const lines = content.split('\n').map((l) => l.trim());
  const line = lines.filter((l) => !l.startsWith('@')).sort((a, b) => b.length - a.length)[0];
  if (!line) return null;
  const escaped = JSON.stringify(line).slice(1, -1);
  return bodies.some((b) => b.includes(escaped));
}
// #endregion sent

export async function loaded(
  repo: string,
  from = '.',
): Promise<Record<string, Record<Agent, boolean | null>>> {
  const files = await instructionFiles(repo);
  const contents = await Promise.all(files.map((f) => readFile(join(repo, f), 'utf8')));
  const table: Record<string, Record<Agent, boolean | null>> = {};
  for (const f of files) table[f] = { claude: false, codex: false, gemini: false };
  await Promise.all(
    AGENTS.map(async (agent) => {
      const { bodies } = await runAgent(agent, { cwd: join(repo, from) });
      files.forEach((f, i) => {
        table[f][agent] = sent(contents[i], bodies);
      });
    }),
  );
  return table;
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: 'string', default: '.' },
      require: { type: 'string', multiple: true, default: ['AGENTS.md'] },
    },
  });
  const repo = resolve(positionals[0] ?? '.');
  const table = await loaded(repo, values.from);
  const mark = (ok: boolean | null) => (ok === null ? 'import' : ok ? 'yes' : 'NO');
  const width = Math.max(4, ...Object.keys(table).map((f) => f.length));
  console.log(`${'File'.padEnd(width)}  Claude Code  Codex  Gemini CLI`);
  for (const [file, by] of Object.entries(table))
    console.log(
      `${file.padEnd(width)}  ${mark(by.claude).padEnd(11)}  ${mark(by.codex).padEnd(5)}  ${mark(by.gemini)}`,
    );
  let failed = false;
  for (const file of values.require)
    for (const agent of AGENTS)
      if (!table[file]?.[agent]) {
        console.error(`${agent} did not send ${file} (started in ${values.from})`);
        failed = true;
      }
  process.exitCode = failed ? 1 : 0;
}
