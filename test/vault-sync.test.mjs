import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

test('syncs fictional references and drafts without writing a second time', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'knowledge-bridge-test-')));
  const script = fileURLToPath(new URL('../scripts/vault-sync.mjs', import.meta.url));
  const uri = 'viking://user/demo/peers/chief-obsidian/memories/events/pear.md';
  const writes = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let result;
    if (url.pathname.endsWith('/fs/stat')) {
      res.statusCode = 404;
    } else if (url.pathname.endsWith('/content/write')) {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      writes.push(JSON.parse(raw));
      result = {};
    } else if (url.pathname.endsWith('/fs/tree')) {
      result = [{ uri, isDir: false, size: 48, modTime: '1' }];
    } else if (url.pathname.endsWith('/content/read')) {
      result = { content: '# Fictional draft\nCheck the north plot.' };
    } else {
      res.statusCode = 500;
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({result}));
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const reference = join(root, 'references');
    const drafts = join(root, 'drafts');
    await Promise.all([mkdir(reference), mkdir(drafts)]);
    await writeFile(join(reference, 'fiction.md'), '# Fictional notes');
    const config = join(root, 'config.json');
    await writeFile(config, JSON.stringify({url: 'http://127.0.0.1:' + server.address().port, api_key: 'fixture-only'}));
    const run = () => promisify(execFile)(process.execPath, [script], {
      env: {...process.env, OPENVIKING_CONFIG: config, KNOWLEDGE_INBOX: root, KNOWLEDGE_SYNC_STATE: join(root, 'state.json')},
    });
    assert.match((await run()).stdout, /1 indexed, 1 new drafts/);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].content, '# Fictional notes');
    const files = await readdir(drafts);
    assert.equal(files.length, 1);
    assert.match(await readFile(join(drafts, files[0]), 'utf8'), /status: draft[\s\S]*Fictional draft/);
    assert.match((await run()).stdout, /0 indexed, 0 new drafts/);
    assert.equal(writes.length, 1);
    assert.deepEqual(await readdir(drafts), files);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, {recursive:true, force:true});
  }
});
