// The Gemini API fallback in agy.mjs: used only where agy is not installed (a cloud session) and a key is set.
import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { askFirstAvailable, askModel, buildPrompt, lightModels, parseReply } from '../lib/agy.mjs';
import type { ApiReply } from '../lib/gemini-api.mjs';
import {
  API,
  API_NOTE,
  CONTEXT,
  CUT_LINE,
  NO_API,
  apiFor,
  apiPrompt,
  geminiApi,
  parseApiReply,
  postApi,
} from '../lib/gemini-api.mjs';

// Sample ids, as agy names them. Only the fast Gemini ones are ever asked (agy.mjs, LIGHT); the rest show how the
// API treats any other id.
const HYDROGEN = 'gemini-4-hydrogen-high';
const FLASH = 'gemini-3.8-flash-high';
const ARGON = 'gemini-4-argon-high';
const OPUS = 'claude-opus-5-5-high';
const SONNET = 'claude-sonnet-5-5-high';
const NOW = Date.parse('2026-11-07T12:00:00Z');
const memory = () => ({ outUntil: () => null, markOut: () => {} });
const missing = () => ({ error: { code: 'ENOENT' } });
const ok = (answer: string, finishReason = 'STOP'): ApiReply => ({
  status: 200,
  text: JSON.stringify({
    candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text: answer }] }, finishReason }],
  }),
});
const failed = (status: number, message: string): ApiReply => ({
  status,
  text: JSON.stringify({ error: { code: status, message } }),
});

type Post = (url: string, body: unknown, key: string) => ApiReply;
interface Sent {
  url: string;
  body: { contents: { parts: { text: string }[] }[]; generationConfig: { thinkingConfig: unknown } };
  key: string;
}
// A fake post that records each request and answers from a list.
function posts(...replies: ApiReply[]) {
  const sent: Sent[] = [];
  const post: Post = (url, body, key) => {
    sent.push({ url, body: body as Sent['body'], key });
    return replies[sent.length - 1];
  };
  return { post, sent };
}

const material = 'C:/tmp/second-look-x/material.md';
const DIFF = 'diff --git a/x b/x\n+one line';
// Reads the material, and any rules file as a stand-in that names the findings format.
const reader =
  (text = DIFF) =>
  (file: string) =>
    file === material ? text : `Start each finding with [blocker] or [note]. (${path.basename(file)})`;
const read = reader();
const viaApi = (post: Post, prompt: string) => (model: string) =>
  askModel(missing, prompt, model, [], geminiApi('k', post, read, []));

describe('the Gemini API fallback', () => {
  it("carries the repo's rules, the task and the material's text, and says nothing can be read", () => {
    const text = apiPrompt(buildPrompt('Review this change.', material), read, ['.agents/rules/project-rules.md']);
    expect(text).toMatch(/^# The repository's rules\n\n## \.agents\/rules\/project-rules\.md\n\nStart each finding/);
    expect(text).toMatch(/# The task\n\nYou are answering through the Gemini API: you cannot read files or run/);
    expect(text).not.toMatch(/You are running headless|each file read takes|The material is in/);
    expect(text).toMatch(/is never passed: report it, naming the file, as a blocking finding/);
    expect(text).toMatch(/Review this change\.\n\n# The material, in full\n\ndiff --git a\/x b\/x\n\+one line\n$/);
  });

  it('gives the API the rules agy reads by itself, and they exist', () => {
    expect(CONTEXT).toEqual(['ARCHITECTURE.md', '.agents/rules/']);
    for (const file of CONTEXT) expect(existsSync(path.join(import.meta.dirname, '..', '..', file))).toBe(true);
  });

  it('refuses an audit with no material, a truncated diff, and a whole-repo audit', () => {
    expect(() => apiPrompt(buildPrompt('Audit the repo.'), read, [])).toThrow(/cannot read the repository/);
    const cut = reader(`${DIFF}\n... (diff truncated; read the rest from disk)\n`);
    expect(() => apiPrompt(buildPrompt('Review this.', material), cut, [])).toThrow(/truncated diff/);
    const ask = (model: string) => askModel(missing, buildPrompt('Tour the code.', material), model, [], NO_API);
    expect(() => askFirstAvailable([ARGON, FLASH], ask, memory(), () => NOW)).toThrow(
      'Gemini 4 Argon (high): the Gemini API cannot read the repository, which this audit reads',
    );
  });

  it('answers with the same model where agy is not installed and a key is set, and says how', () => {
    const { post, sent } = posts(ok('No findings.\n'));
    const api = geminiApi('test-key', post, read, []);
    expect(askModel(missing, buildPrompt('Review this.', material), FLASH, ['--add-dir', 'C:/tmp'], api)).toBe(
      `No findings.\n\n${API_NOTE}`,
    );
    expect(sent[0].url).toBe(`${API}/gemini-3.8-flash:generateContent`);
    // The API's id is agy's without the effort, so a new model needs no table here.
    const next = posts(ok('No findings.'));
    askModel(missing, buildPrompt('Review this.', material), HYDROGEN, [], geminiApi('k', next.post, read, []));
    expect(next.sent[0].url).toBe(`${API}/gemini-4-hydrogen:generateContent`);
    expect(sent[0].key).toBe('test-key');
    expect(sent[0].body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'high' });
    expect(sent[0].body.contents[0].parts[0].text).toMatch(/\+one line\n$/);
  });

  it('is never asked while agy is installed, even with a key', () => {
    const run = () => ({ status: 0, stdout: JSON.stringify({ status: 'SUCCESS', response: 'From agy.' }), stderr: '' });
    expect(askModel(run, 'Review this.', FLASH, [], NO_API)).toBe('From agy.');
  });

  it('is absent without a key, and a missing agy then says how to use it', () => {
    expect(geminiApi('')).toBeNull();
    expect(() => askModel(missing, 'Review this.', FLASH, [], null)).toThrow(
      'agy is not installed, and GEMINI_API_KEY is not set for the Gemini API',
    );
    expect(() => parseReply({ error: { code: 'ENOENT' } })).toThrow('GEMINI_API_KEY is not set');
  });

  it("passes a busy model, and a 5xx, even as a page, on; a model that is not Gemini's costs no request", () => {
    const { post, sent } = posts(
      failed(429, 'Resource has been exhausted (e.g. check quota).'),
      { status: 503, text: '<html>Service Unavailable</html>' },
    );
    const ask = viaApi(post, buildPrompt('Review this spec.', material));
    expect(() => askFirstAvailable([ARGON, OPUS, FLASH, SONNET], ask, memory(), () => NOW)).toThrow(
      'no model answered: Gemini 4 Argon (high) was too busy; Claude Opus 5.5 (high) is not on the Gemini API; ' +
        'Gemini 3.8 Flash (high) was too busy; Claude Sonnet 5.5 (high) is not on the Gemini API',
    );
    expect(sent).toHaveLength(2);
    expect(() => parseApiReply(failed(503, 'The model is overloaded.'))).toThrow(/overloaded \(503\)/);
  });

  it("passes the review over a busy model, and one that is not Gemini's, to the next", () => {
    const { post } = posts(failed(429, 'Too many requests.'), ok('Deep findings.'));
    const ask = viaApi(post, buildPrompt('Review this spec.', material));
    const result = askFirstAvailable([ARGON, OPUS, FLASH, SONNET], ask, memory(), () => NOW);
    expect(result.model).toBe(FLASH);
    expect(result.response).toBe(`Deep findings.\n\n${API_NOTE}`);
    expect(result.passed.map((p) => [p.model, p.why])).toEqual([
      [ARGON, 'was too busy'],
      [OPUS, 'is not on the Gemini API'],
    ]);
  });

  it("stops the review on no credit, a bad key or a forbidden project, whatever Google's words say", () => {
    // The 402 is what the API answered on 2026-11-07, when the key's project had no prepaid credit.
    const replies: [ApiReply, RegExp][] = [
      [failed(402, 'Your prepayment credits are depleted. Please go to AI Studio.'), /no credit left/],
      [failed(400, 'API key not valid.'), /refused the request \(400\): API key not valid/],
      [failed(403, 'Quota project lacks capacity permission.'), /refused the request \(403\)/],
    ];
    for (const [reply, message] of replies) {
      const { post, sent } = posts(reply);
      const ask = viaApi(post, buildPrompt('Review this.', material));
      let thrown = '';
      try {
        askFirstAvailable([FLASH, ARGON], ask, memory(), () => NOW);
      } catch (err) {
        thrown = (err as Error).message;
      }
      expect(thrown).toMatch(/^Gemini 3\.8 Flash \(high\): /);
      expect(thrown).toMatch(message);
      expect(sent).toHaveLength(1);
    }
  });

  it('takes only a finished reply as an answer: a cut-off, blocked or empty one is reported', () => {
    for (const reason of ['SAFETY', 'RECITATION', 'OTHER', 'BLOCKLIST'])
      expect(() => parseApiReply(ok('[note] half a review', reason))).toThrow(
        `the model gave no finished answer (Gemini API reason ${reason})`,
      );
    expect(() => parseApiReply(ok('Half', 'MAX_TOKENS'))).toThrow(/ran out of room/);
    const blocked = { promptFeedback: { blockReason: 'SAFETY' } };
    expect(() => parseApiReply({ status: 200, text: JSON.stringify(blocked) })).toThrow(/reason SAFETY/);
    expect(() => parseApiReply(ok('  '))).toThrow(/gave no answer/);
    expect(parseApiReply(ok('Fine.'))).toBe('Fine.');
  });

  it('stops on an unreachable API, and passes on a request that ran out of time', () => {
    expect(() => parseApiReply({ status: 0, text: 'getaddrinfo ENOTFOUND' })).toThrow(
      'the Gemini API could not be reached (no answer): getaddrinfo ENOTFOUND',
    );
    let late: (Error & { stop?: boolean }) | undefined;
    try {
      parseApiReply({ status: 0, text: 'the model ran out of time before finishing its answer' });
    } catch (err) {
      late = err as Error & { stop?: boolean };
    }
    expect(late?.message).toMatch(/ran out of time/);
    expect(late?.stop).toBeUndefined();
  });

  it('hands the key to the child node in its environment, never on its command line', () => {
    let seen: { cmd: string; args: string[]; opts: { input: string; env: Record<string, string | undefined> } } | undefined;
    postApi(`${API}/x:generateContent`, { contents: [] }, 'secret-key', (cmd, args, opts) => {
      seen = { cmd, args, opts };
      return { stdout: JSON.stringify({ status: 200, text: '{}' }) };
    });
    expect(seen?.cmd).toBe(process.execPath);
    expect(JSON.stringify(seen?.args)).not.toContain('secret-key');
    expect(seen?.opts.input).not.toContain('secret-key');
    expect(seen?.opts.env.GEMINI_API_KEY).toBe('secret-key');
  });

  it('sends from a child node, and a refused connection comes back as a reason, not a crash', () => {
    const r = postApi('https://127.0.0.1:9/v1beta/models/x:generateContent', { contents: [] }, 'test-key');
    expect(r.status).toBe(0);
    expect(r.text).toMatch(/ECONNREFUSED/);
  });
});

describe('the rules context', () => {
  it('reads a rules folder as its .md files, in name order', () => {
    const list = (dir: string) => (dir === '.agents/rules/' ? ['b.md', 'notes.txt', 'a.md'] : []);
    const text = apiPrompt(buildPrompt('Review this.', material), read, ['ARCHITECTURE.md', '.agents/rules/'], list);
    expect([...text.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual([
      'ARCHITECTURE.md',
      '.agents/rules/a.md',
      '.agents/rules/b.md',
    ]);
  });
});

describe('the Gemini API fallback, round two', () => {
  it('counts the cut-off marker only on a line of its own, not quoted inside a diff line', () => {
    const quoted = reader(`${DIFF}\n+const TRUNCATED = '... (diff truncated; read the rest from disk)';\n`);
    expect(apiPrompt(buildPrompt('Review this.', material), quoted, [])).toMatch(/\+const TRUNCATED/);
  });

  it('refuses a diff cut with the exported CUT_LINE, which second-look.mjs imports, with Windows line ends too', () => {
    expect(CUT_LINE).toBe('... (diff truncated; read the rest from disk)');
    for (const end of ['\n', '\r\n']) {
      const cut = reader(`${DIFF}${end}${CUT_LINE}${end}`);
      expect(() => apiPrompt(buildPrompt('Review this.', material), cut, [])).toThrow(/truncated diff/);
    }
    const secondLook = readFileSync(path.join(import.meta.dirname, '..', 'second-look.mjs'), 'utf8');
    expect(secondLook).toMatch(/^import \{[^}]*\bCUT_LINE\b[^}]*\} from '\.\/lib\/gemini-api\.mjs';$/m);
    expect(secondLook).toContain('${CUT_LINE}');
    expect(secondLook).not.toContain('diff truncated');
  });

  it('passes on a 5xx page that is not JSON, and on a model the API no longer has (404)', () => {
    const caught = (f: () => unknown) => {
      try {
        f();
      } catch (err) {
        return err as Error & { stop?: boolean };
      }
      throw new Error('did not throw');
    };
    const page = caught(() => parseApiReply({ status: 503, text: '<html>Service Unavailable</html>' }));
    expect(page.message).toMatch(/overloaded \(503\)/);
    expect(page.stop).toBeUndefined();
    const wrong = caught(() => parseApiReply(failed(404, 'models/gemini-3.8-flash is not found')));
    expect(wrong.message).toMatch(/not on the Gemini API \(404\)/);
    expect(wrong.stop).toBeUndefined();
    // With no agy to list the models, a retired one is still asked: the review moves on to the next, and is never
    // answered by nobody.
    const retired = posts(failed(404, 'models/gemini-3.8-flash is not found'), ok('No findings.'));
    const result = askFirstAvailable([FLASH, HYDROGEN], viaApi(retired.post, buildPrompt('Review this.', material)), memory(), () => NOW);
    expect(result.model).toBe(HYDROGEN);
    expect(result.passed).toEqual([{ model: FLASH, why: 'is not on the Gemini API' }]);
    const allGone = posts(failed(404, 'not found'), failed(404, 'not found'), failed(404, 'not found'));
    expect(() =>
      askFirstAvailable(lightModels(null), viaApi(allGone.post, buildPrompt('Review this.', material)), memory(), () => NOW),
    ).toThrow(/no model answered: Gemini Helium \(high\) is not on the Gemini API; Gemini 4 Hydrogen \(high\) is not on the Gemini API; Gemini 3\.8 Flash \(high\) is not on the Gemini API$/);
    const timedOut = () => ({ error: Object.assign(new Error('t'), { code: 'ETIMEDOUT' }) });
    const late = caught(() => parseApiReply(postApi(`${API}/x:generateContent`, {}, 'k', timedOut)));
    expect(late.message).toMatch(/ran out of time/);
    expect(late.stop).toBeUndefined();
  });

  it('passes on to the next model when the TLS handshake through the proxy tunnel runs out of time', () => {
    const silent = { status: 0, text: "the API's TLS handshake did not finish in 30 seconds through the proxy tunnel" };
    const replies = posts(silent, ok('No findings.'));
    const result = askFirstAvailable([FLASH, HYDROGEN], viaApi(replies.post, buildPrompt('Review this.', material)), memory(), () => NOW);
    expect(result.model).toBe(HYDROGEN);
    expect(result.passed).toEqual([{ model: FLASH, why: 'could not be reached through the proxy tunnel in time' }]);
  });

  it('tunnels through HTTPS_PROXY, as cloud sessions require', async () => {
    // A proxy in its own process (postApi blocks this one) that refuses every tunnel and prints its port.
    const refusing =
      'const s = require("node:http").createServer();' +
      's.on("connect", (req, sock) => { sock.on("error", () => {}); sock.end("HTTP/1.1 407 Proxy Authentication Required\\r\\n\\r\\n"); });' +
      's.listen(0, () => console.log(s.address().port));';
    const proxy = spawn(process.execPath, ['-e', refusing], { stdio: ['ignore', 'pipe', 'inherit'] });
    const port = await new Promise<string>((resolve) => proxy.stdout.once('data', (d) => resolve(String(d).trim())));
    const before = process.env.HTTPS_PROXY;
    try {
      process.env.HTTPS_PROXY = `http://127.0.0.1:${port}`;
      expect(postApi(`${API}/x:generateContent`, {}, 'k')).toEqual({
        status: 0,
        text: 'the proxy refused the tunnel (407)',
      });
    } finally {
      if (before === undefined) delete process.env.HTTPS_PROXY;
      else process.env.HTTPS_PROXY = before;
      proxy.kill();
    }
  });

  it('uses the API by default exactly when GEMINI_API_KEY is set', () => {
    const before = process.env.GEMINI_API_KEY;
    try {
      delete process.env.GEMINI_API_KEY;
      expect(() => askModel(missing, buildPrompt('Audit the repo.'), FLASH)).toThrow(/agy is not installed/);
      process.env.GEMINI_API_KEY = 'test-key';
      // No material, so the API refuses before any request: proof the default reached it.
      expect(() => askModel(missing, buildPrompt('Audit the repo.'), FLASH)).toThrow(
        /Gemini API cannot read the repository/,
      );
    } finally {
      if (before === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = before;
    }
  });

  it('refuses whole-repo and spec audits on the API, and the audit script asks apiFor by kind', () => {
    expect(apiFor('repo')).toBe(NO_API);
    expect(apiFor('spec')).toBe(NO_API);
    expect(apiFor('change')).toBeUndefined();
    const script = readFileSync(path.join(import.meta.dirname, '..', 'gemini-audit.mjs'), 'utf8');
    expect(script).toMatch(/apiFor\(what\.kind\)/);
  });
});

describe('an error inside a 200 reply', () => {
  it('is sorted by its own code', () => {
    const busy = { status: 200, text: JSON.stringify({ error: { code: 503, message: 'The model is overloaded.' } }) };
    expect(() => parseApiReply(busy)).toThrow(/overloaded \(503\)/);
  });
});
