// Runs each agent CLI headless against the capture server, in a clean home folder, with a dummy key.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Script, startCapture } from './capture.ts';

export type Agent = 'claude' | 'codex' | 'gemini';
export const AGENTS: Agent[] = ['claude', 'codex', 'gemini'];

const bin = (name: string) => join(import.meta.dirname, '..', 'node_modules', '.bin', name);
const PROMPT = 'Which canary rules do you have?';

export type RunOptions = {
  cwd: string;
  addDir?: string;
  codexFallback?: boolean;
  script?: Script;
  // Probes only: what a user's own machine might have.
  claudeSettings?: object;
  approveImportsFor?: string[];
  geminiUserSettings?: object;
};

// #region agents
function command(agent: Agent, url: string, home: string, o: RunOptions) {
  if (agent === 'claude') {
    const args = ['-p', PROMPT, ...(o.addDir ? ['--add-dir', o.addDir] : [])];
    if (o.claudeSettings) args.push('--settings', JSON.stringify(o.claudeSettings));
    const env = {
      ANTHROPIC_BASE_URL: url,
      ANTHROPIC_API_KEY: 'sk-capture',
      CLAUDE_CONFIG_DIR: join(home, '.claude'),
      ...(o.addDir ? { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1' } : {}),
    };
    return { file: bin('claude'), args, env };
  }
  if (agent === 'codex') {
    const provider = `model_providers.capture={name="capture",base_url="${url}/v1",env_key="CODEX_API_KEY",wire_api="responses",request_max_retries=0,stream_max_retries=0}`;
    const args = ['exec', '--skip-git-repo-check', '-c', provider, '-c', 'model_provider=capture'];
    if (o.codexFallback) args.push('-c', 'project_doc_fallback_filenames=["CLAUDE.md"]');
    return {
      file: bin('codex'),
      args: [...args, PROMPT],
      env: { CODEX_HOME: join(home, '.codex'), CODEX_API_KEY: 'sk-capture' },
    };
  }
  const env = {
    GEMINI_API_KEY: 'capture',
    GOOGLE_GEMINI_BASE_URL: url,
    GEMINI_CLI_TRUST_WORKSPACE: 'true',
  };
  return { file: bin('gemini'), args: ['-p', PROMPT], env };
}
// #endregion agents

async function cleanHome(o: RunOptions): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'agent-home-'));
  await mkdir(join(home, '.claude'));
  await mkdir(join(home, '.codex'));
  await mkdir(join(home, '.gemini'));
  // Gemini CLI asks which sign-in to use unless a setting says.
  const gemini = {
    security: { auth: { selectedType: 'gemini-api-key' } },
    ...o.geminiUserSettings,
  };
  await writeFile(join(home, '.gemini', 'settings.json'), `${JSON.stringify(gemini)}\n`);
  if (o.approveImportsFor) {
    // What answering "yes" to Claude Code's external-imports dialog stores for a project.
    const projects = Object.fromEntries(
      o.approveImportsFor.map((p) => [
        p,
        {
          hasClaudeMdExternalIncludesApproved: true,
          hasClaudeMdExternalIncludesWarningShown: true,
        },
      ]),
    );
    await writeFile(join(home, '.claude', '.claude.json'), `${JSON.stringify({ projects })}\n`);
  }
  return home;
}

export type RunResult = { bodies: string[]; exitCode: number | null; output: string };

export async function runAgent(agent: Agent, o: RunOptions): Promise<RunResult> {
  const capture = await startCapture(o.script);
  const home = await cleanHome(o);
  const { file, args, env } = command(agent, capture.url, home, o);
  try {
    const { exitCode, output } = await new Promise<{ exitCode: number | null; output: string }>(
      (resolve) => {
        // Only what the run needs: no keys or settings from the shell that started it.
        const child = spawn(file, args, {
          cwd: o.cwd,
          env: { PATH: process.env.PATH ?? '', HOME: home, LANG: 'C.UTF-8', ...env },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let output = '';
        child.stdout.on('data', (d) => {
          output += d;
        });
        child.stderr.on('data', (d) => {
          output += d;
        });
        const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
        child.on('close', (code) => {
          clearTimeout(timer);
          resolve({ exitCode: code, output });
        });
      },
    );
    return { bodies: capture.requests.map((r) => r.body), exitCode, output };
  } finally {
    await capture.close();
  }
}
