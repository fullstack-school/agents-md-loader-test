# agents-md-loader-test

[![ci](https://github.com/fullstack-school/agents-md-loader-test/actions/workflows/ci.yml/badge.svg)](https://github.com/fullstack-school/agents-md-loader-test/actions/workflows/ci.yml) [![Node 24.7+](https://img.shields.io/badge/node-24.7%2B-2f6f4f)](https://nodejs.org) [![Article](https://img.shields.io/badge/article-fullstack.school-2f6f4f)](https://fullstack.school/agents-md-vs-claude-md/) [![Open in Codespaces](https://img.shields.io/badge/open_in-Codespaces-24292f?logo=github&logoColor=white)](https://codespaces.new/fullstack-school/agents-md-loader-test)

Runs Claude Code, Codex and Gemini CLI headless against a local fake model API and reports which instruction files (AGENTS.md, CLAUDE.md, CLAUDE.local.md, GEMINI.md, `.claude/rules/`) each one sent, in six repo layouts.

```console
$ npm run matrix

Claude Code 2.1.352, Codex 0.178.0, Gemini CLI 0.74.1

Started in the repo root:
Layout                                       Claude Code                          Codex      Gemini CLI
AGENTS.md only                               AGENTS.md                            AGENTS.md  nothing
AGENTS.md and its own CLAUDE.md              CLAUDE.md                            AGENTS.md  nothing
CLAUDE.md imports @AGENTS.md                 AGENTS.md + CLAUDE.md                AGENTS.md  nothing
CLAUDE.md is a symlink to AGENTS.md          AGENTS.md                            AGENTS.md  nothing
AGENTS.md and a CLAUDE.local.md              CLAUDE.local.md                      AGENTS.md  nothing
AGENTS.md, .claude/rules/, GEMINI.md import  AGENTS.md + .claude/rules/claude.md  AGENTS.md  AGENTS.md

Started in packages/api:
Layout                                       Claude Code                                                   Codex                               Gemini CLI
AGENTS.md only                               AGENTS.md + packages/api/AGENTS.md                            AGENTS.md + packages/api/AGENTS.md  nothing
AGENTS.md and its own CLAUDE.md              CLAUDE.md                                                     AGENTS.md + packages/api/AGENTS.md  nothing
CLAUDE.md imports @AGENTS.md                 CLAUDE.md                                                     AGENTS.md + packages/api/AGENTS.md  nothing
CLAUDE.md is a symlink to AGENTS.md          AGENTS.md                                                     AGENTS.md + packages/api/AGENTS.md  nothing
AGENTS.md and a CLAUDE.local.md              CLAUDE.local.md                                               AGENTS.md + packages/api/AGENTS.md  nothing
AGENTS.md, .claude/rules/, GEMINI.md import  AGENTS.md + .claude/rules/claude.md + packages/api/AGENTS.md  AGENTS.md + packages/api/AGENTS.md  AGENTS.md

Probes:
read-in-package/claude: AGENTS.md + .claude/rules/claude.md + packages/api/AGENTS.md
read-in-package/gemini: AGENTS.md
import-approved/claude: AGENTS.md + CLAUDE.md
setting-both/claude/root: AGENTS.md + CLAUDE.md
setting-both/claude/packages/api: AGENTS.md + CLAUDE.md + packages/api/AGENTS.md
add-dir/claude: AGENTS.md + --add-dir CLAUDE.md
gemini-setting/repo/root: AGENTS.md
gemini-setting/user/root: AGENTS.md
gemini-setting/repo/packages/api: nothing
gemini-setting/user/packages/api: AGENTS.md + packages/api/AGENTS.md
codex-fallback/claude-only: CLAUDE.md
codex-fallback/both: AGENTS.md
```

## What it shows

Captured on 17 December 2026 with Claude Code 2.1.352, Codex 0.178.0 and Gemini CLI 0.74.1 on Node 24.23.0 (Linux x64, AMD EPYC 7B13). Each instruction file holds a made-up canary; a file counts as loaded when its canary is in the request the CLI sent.

- Claude Code sends AGENTS.md only while no CLAUDE.md or CLAUDE.local.md exists in the start folder or above it. A personal CLAUDE.local.md is enough to switch it off.
- A CLAUDE.md that imports `@AGENTS.md` works from the repo root, but a headless session started in `packages/api` sent the `@AGENTS.md` line as text and not the file: the import points outside the start folder, and nobody approved external imports.
- Codex sent AGENTS.md in every layout and CLAUDE.md in none. Gemini CLI sent neither until a GEMINI.md imported AGENTS.md or `context.fileName` named it.

The article is [Claude Code ignores your AGENTS.md once a CLAUDE.md exists](https://fullstack.school/agents-md-vs-claude-md/).

## Run it

Needs Node 24.7 or later and git. No API keys: every CLI talks to a server on 127.0.0.1 that records the request and answers 400.

```bash
git clone https://github.com/fullstack-school/agents-md-loader-test.git && cd agents-md-loader-test
npm install
npm test                          # 20 tests, about 15 seconds
npm run matrix                    # the tables above, and results.json
```

## Use it in your project

Point `loaded` at your own repo, from the root or from the folder you start agents in. It exits 1 when an agent didn't send a file you require:

<!-- run -->
```console
$ node src/loaded.ts . --from src
File       Claude Code  Codex  Gemini CLI
AGENTS.md  yes          yes    yes
GEMINI.md  import       import  import
```

This repo keeps its rules the way the article recommends: AGENTS.md, a one-line GEMINI.md holding `@AGENTS.md`, and no CLAUDE.md. To fail a pull request when that drifts, add a job that checks this repo out next to yours and runs the same command:

```yaml
  agent-instructions:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/checkout@v4
        with:
          repository: fullstack-school/agents-md-loader-test
          ref: v1.0.0
          path: .loader
      - uses: actions/setup-node@v4
        with:
          node-version: 24
      - run: npm ci --prefix .loader
      - run: node .loader/src/loaded.ts . --require AGENTS.md
      - run: node .loader/src/loaded.ts . --from packages/api --require AGENTS.md
```

## How it works

The capture server answers every request with a 400, so each CLI gives up after its first call and the server keeps the body. For the "reads a file in the package" probes it answers the first real request with a tool call that opens `packages/api/index.ts` instead.

<!-- include: src/capture.ts#capture -->
```ts
export async function startCapture(script?: Script): Promise<Capture> {
  const requests: Captured[] = [];
  let scripted = false;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      requests.push({ path: req.url ?? '', body });
      if (script && !scripted && isMainTurn(req.url ?? '', body)) {
        scripted = true;
        return replyWithRead(req.url ?? '', script.readPath, res);
      }
      // Refuse everything else: the CLI gives up and exits, and we keep what it sent.
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end('{"type":"error","error":{"type":"invalid_request_error","message":"captured"}}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
```

| File | What it does |
|---|---|
| [`src/capture.ts`](src/capture.ts) | The fake model API: records each request body, answers 400 or with one scripted file read |
| [`src/agents.ts`](src/agents.ts) | Runs each CLI in a clean home folder with a dummy key and its base URL pointed at the capture server |
| [`src/layouts.ts`](src/layouts.ts) | The six layouts and the canaries, written into a fresh git repo under the OS temp folder |
| [`src/matrix.ts`](src/matrix.ts) | Every layout times every agent from the root and from `packages/api`, plus the probes; prints the tables |
| [`src/loaded.ts`](src/loaded.ts) | The same check on any repo, matching each instruction file's longest line in the request |

The layouts live under the OS temp folder on purpose: Claude Code also loads every CLAUDE.md above the start folder, so a fixture inside another project would pick up that project's files.

## What the tests prove

- Claude Code sends AGENTS.md when it's the only file, and drops it for a CLAUDE.md or a CLAUDE.local.md.
- An `@AGENTS.md` import loads from the root and not from `packages/api`, until external imports are approved.
- A CLAUDE.md symlink sends AGENTS.md once from anywhere; `.claude/rules/` loads beside AGENTS.md without switching it off.
- A package's AGENTS.md reaches Claude Code after it reads a file in that package.
- `--add-dir` sends the added folder's CLAUDE.md and not its AGENTS.md.
- Codex sends AGENTS.md in every layout and never CLAUDE.md, unless `project_doc_fallback_filenames` names it and there is no AGENTS.md.
- Gemini CLI sends neither file by default; a repo's `.gemini/settings.json` only counts when started at the root.
- In the shared layout every agent sends AGENTS.md exactly once, from the root and from a package.

## Limits

- It shows what each CLI sends, not what a model does with it. A loaded rule can still be ignored.
- Headless runs only. An interactive Claude Code session asks once whether to allow external imports; the approved probe stands in for a yes.
- Three CLIs at pinned versions. Loaders change between releases, so bump the versions in `package.json` and run the tests again.
- `loaded` matches a file's longest line. A file whose longest line also appears in another file can show as sent when it wasn't.

MIT licence. Questions and corrections: [open an issue](https://github.com/fullstack-school/agents-md-loader-test/issues).
