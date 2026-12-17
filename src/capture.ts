// A fake model API. Each agent CLI is pointed at it with a dummy key, so whatever the CLI would have sent to
// Anthropic, OpenAI or Google lands here instead, instruction files included. No model, no real key.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type Captured = { path: string; body: string };

export type Capture = {
  url: string;
  requests: Captured[];
  close: () => Promise<void>;
};

// Optional scripted turn: answer the first real request with a tool call that reads `readPath`, so the
// next request shows what the CLI loaded after touching that file.
export type Script = { readPath: string };

// #region capture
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
// #endregion capture

// The request that carries the user's prompt and the tool list, not a title or routing side call.
function isMainTurn(path: string, body: string): boolean {
  if (path.startsWith('/v1/messages')) return body.includes('"name":"Read"');
  if (path.includes(':streamGenerateContent')) return body.includes('"read_file"');
  return false;
}

function replyWithRead(path: string, file: string, res: http.ServerResponse): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  if (path.startsWith('/v1/messages')) {
    const events: [string, unknown][] = [
      [
        'message_start',
        {
          type: 'message_start',
          message: {
            id: 'msg_capture',
            type: 'message',
            role: 'assistant',
            model: 'capture',
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          },
        },
      ],
      [
        'content_block_start',
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'tool_use', id: 'toolu_capture', name: 'Read', input: {} },
        },
      ],
      [
        'content_block_delta',
        {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'input_json_delta', partial_json: JSON.stringify({ file_path: file }) },
        },
      ],
      ['content_block_stop', { type: 'content_block_stop', index: 0 }],
      [
        'message_delta',
        {
          type: 'message_delta',
          delta: { stop_reason: 'tool_use', stop_sequence: null },
          usage: { output_tokens: 1 },
        },
      ],
      ['message_stop', { type: 'message_stop' }],
    ];
    for (const [event, data] of events)
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } else {
    const chunk = {
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ functionCall: { name: 'read_file', args: { file_path: file } } }],
          },
          finishReason: 'STOP',
          index: 0,
        },
      ],
      usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
    };
    res.write(`data: ${JSON.stringify(chunk)}\r\n\r\n`);
  }
  res.end();
}
