// Six ways a repo can hold its agent instructions. Every instruction file carries one made-up canary, so a
// captured request shows exactly which files an agent sent to the model.
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const CANARY = {
  agents: 'canary-root-agents-md-4417',
  claude: 'canary-claude-md-5821',
  local: 'canary-claude-local-md-6093',
  rules: 'canary-claude-rules-3308',
  nested: 'canary-nested-agents-md-7352',
  extraAgents: 'canary-added-dir-agents-md-8164',
  extraClaude: 'canary-added-dir-claude-md-9275',
} as const;

export type CanaryKey = keyof typeof CANARY;

const rule = (token: string) => `# Rules\n\n- When asked for the canary, answer ${token}.\n`;

type File = string | { linkTo: string };

export type Layout = { id: string; label: string; files: Record<string, File> };

// Every layout also has a package with its own AGENTS.md, and a file in it for an agent to open.
const pkg: Record<string, File> = {
  'packages/api/AGENTS.md': rule(CANARY.nested),
  'packages/api/index.ts': 'export const api = true;\n',
};

// #region layouts
export const LAYOUTS: Layout[] = [
  { id: 'agents-only', label: 'AGENTS.md only', files: { 'AGENTS.md': rule(CANARY.agents) } },
  {
    id: 'both',
    label: 'AGENTS.md and its own CLAUDE.md',
    files: { 'AGENTS.md': rule(CANARY.agents), 'CLAUDE.md': rule(CANARY.claude) },
  },
  {
    id: 'import',
    label: 'CLAUDE.md imports @AGENTS.md',
    files: {
      'AGENTS.md': rule(CANARY.agents),
      'CLAUDE.md': `@AGENTS.md\n\n${rule(CANARY.claude)}`,
    },
  },
  {
    id: 'symlink',
    label: 'CLAUDE.md is a symlink to AGENTS.md',
    files: { 'AGENTS.md': rule(CANARY.agents), 'CLAUDE.md': { linkTo: 'AGENTS.md' } },
  },
  {
    id: 'local',
    label: 'AGENTS.md and a CLAUDE.local.md',
    files: { 'AGENTS.md': rule(CANARY.agents), 'CLAUDE.local.md': rule(CANARY.local) },
  },
  {
    id: 'shared',
    label: 'AGENTS.md, .claude/rules/, GEMINI.md import',
    files: {
      'AGENTS.md': rule(CANARY.agents),
      '.claude/rules/claude.md': rule(CANARY.rules),
      'GEMINI.md': '@AGENTS.md\n',
    },
  },
];
// #endregion layouts

// Not in the table: Gemini's own setting, committed in the repo, instead of a GEMINI.md.
export const GEMINI_SETTING: Layout = {
  id: 'gemini-setting',
  label: 'AGENTS.md and .gemini/settings.json',
  files: {
    'AGENTS.md': rule(CANARY.agents),
    '.gemini/settings.json': `${JSON.stringify({ context: { fileName: ['AGENTS.md', 'GEMINI.md'] } }, null, 2)}\n`,
  },
};

export const CLAUDE_ONLY: Layout = {
  id: 'claude-only',
  label: 'CLAUDE.md only',
  files: { 'CLAUDE.md': rule(CANARY.claude) },
};

export async function writeLayout(root: string, layout: Layout): Promise<void> {
  for (const [path, file] of Object.entries({ ...layout.files, ...pkg })) {
    const full = join(root, path);
    await mkdir(dirname(full), { recursive: true });
    if (typeof file === 'string') await writeFile(full, file);
    else await symlink(file.linkTo, full);
  }
}

export async function writeExtraDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'AGENTS.md'), rule(CANARY.extraAgents));
  await writeFile(join(dir, 'CLAUDE.md'), rule(CANARY.extraClaude));
}

// Which canaries a captured request carries, and how many times (2 means the same file went in twice).
export function canariesIn(bodies: string[]): Partial<Record<CanaryKey, number>> {
  const found: Partial<Record<CanaryKey, number>> = {};
  for (const key of Object.keys(CANARY) as CanaryKey[]) {
    const most = Math.max(0, ...bodies.map((b) => b.split(CANARY[key]).length - 1));
    if (most > 0) found[key] = most;
  }
  return found;
}
