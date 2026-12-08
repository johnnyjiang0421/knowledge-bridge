import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const installRoot = dirname(fileURLToPath(import.meta.url));
const inbox = resolve(process.env.KNOWLEDGE_INBOX || join(installRoot, '../example-vault/inbox'));
const peer = 'chief-obsidian';
const resourceRoot = 'viking://~/resources/obsidian-ai-reference';
const memoryRoot = `viking://~/peers/${peer}/memories`;
const limit = 256 * 1024;
const hash = value => createHash('sha256').update(value).digest('hex');

export function isChiefDraft(entry) {
  return entry?.isDir === false && typeof entry.uri === 'string'
    && /^viking:\/\/user\/[^/]+\/peers\/chief-obsidian\/memories\/(?:events|cases|experiences)\//.test(entry.uri)
    && entry.uri.endsWith('.md') && !entry.uri.split('/').some(part => part.startsWith('.'));
}

export function draftName(uri, text) {
  const title = text.match(/^#\s+(.+)$/m)?.[1]?.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 45);
  return `Chief - ${title || '蒸馏草稿'} - ${hash(uri + '\n' + text).slice(0, 12)}.md`;
}

async function readMarkdown(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > limit) return null;
    const result = await file.readFile({ encoding: 'utf8' });
    return Buffer.byteLength(result) <= limit ? result : null;
  } finally {
    await file.close();
  }
}

async function main() {
  const config = JSON.parse(await readFile(process.env.OPENVIKING_CONFIG || join(homedir(), '.openviking/ovcli.conf'), 'utf8'));
  if (!/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(config.url) || !config.api_key) throw new Error('Local OpenViking credentials are not configured');
  const input = join(inbox, 'references');
  const output = join(inbox, 'drafts');
  for (const folder of [input, output]) {
    if (!(await lstat(folder)).isDirectory() || await realpath(folder) !== folder) {
      throw new Error('Vault integration folders must be real, local directories');
    }
  }
  const statePath = resolve(process.env.KNOWLEDGE_SYNC_STATE || join(installRoot, 'vault-sync-state.json'));
  const state = await readFile(statePath, 'utf8').then(JSON.parse, error => {
    if (error.code !== 'ENOENT') throw error;
    return { imported: {}, published: {} };
  });

  async function api(route, { query, body, method, missing = false } = {}) {
    const url = new URL('/api/v1/' + route, config.url);
    if (query) url.search = new URLSearchParams(query);
    const response = await fetch(url, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { 'x-api-key': config.api_key, 'content-type': 'application/json', 'X-OpenViking-Actor-Peer': peer },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(45_000),
    });
    const payload = await response.json();
    if (missing && response.status === 404) return null;
    if (!response.ok || payload.status === 'error') {
      throw new Error(`OpenViking ${route}: HTTP ${response.status} ${payload.error?.code || ''}`);
    }
    return payload.result;
  }

  let imported = 0;
  let published = 0;
  const present = new Set();
  for (const file of await readdir(input, { withFileTypes: true })) {
    if (!file.isFile() || file.name.startsWith('.') || !file.name.endsWith('.md')) continue;
    const uri = `${resourceRoot}/note-${hash(file.name)}.md`;
    present.add(uri);
    const content = await readMarkdown(join(input, file.name));
    if (content === null) continue;
    const digest = hash(content);
    if (state.imported[uri] === digest) continue;
    const existing = await api('fs/stat', { query: { uri }, missing: true });
    await api('content/write', { body: { uri, content, mode: existing ? 'replace' : 'create', processing_mode: 'vectors_only' } });
    state.imported[uri] = digest;
    imported++;
  }
  for (const uri of Object.keys(state.imported)) {
    if (present.has(uri) || !uri.startsWith(resourceRoot + '/') || !/\/note-[a-f0-9]{64}\.md$/.test(uri)) continue;
    await api('fs', { query: { uri, recursive: 'false' }, method: 'DELETE', missing: true });
    delete state.imported[uri];
  }

  const drafts = [];
  for (let offset = 0; ; offset += 256) {
    const result = await api('fs/tree', {
      query: { uri: memoryRoot, level_limit: '12', output: 'original', include_abstract: 'false', limit: '256', offset: String(offset) },
      missing: true,
    });
    const entries = Array.isArray(result) ? result : result?.entries || [];
    drafts.push(...entries.filter(isChiefDraft));
    if (entries.length < 256) break;
  }
  for (const entry of drafts) {
    if (entry.size > limit) continue;
    const revision = String(entry.modTime || '');
    if (revision && state.published[entry.uri]?.revision === revision) continue;
    const result = await api('content/read', { query: { uri: entry.uri }, missing: true });
    const raw = typeof result === 'string' ? result : result?.content;
    if (typeof raw !== 'string' || !raw.trim() || Buffer.byteLength(raw) > limit) continue;
    const digest = hash(raw);
    if (state.published[entry.uri]?.digest !== digest) {
      const body = raw.replace(/<!--[^]*?-->/g, '').replace(/!\[/g, '[').replace(/</g, '&lt;').trim();
      if (!body) continue;
      const note = `---\nstatus: draft\nsource: ${JSON.stringify(entry.uri)}\nupdated: ${new Intl.DateTimeFormat('sv-SE', { timeZone: 'UTC' }).format(new Date())}\n---\n\n${body}\n`;
      try {
        await writeFile(join(output, draftName(entry.uri, body)), note, { flag: 'wx', mode: 0o600 });
        published++;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    state.published[entry.uri] = { revision, digest };
  }
  await writeFile(statePath + '.tmp', JSON.stringify(state), { mode: 0o600 });
  await rename(statePath + '.tmp', statePath);
  console.log(`Vault sync: ${imported} indexed, ${published} new drafts`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
