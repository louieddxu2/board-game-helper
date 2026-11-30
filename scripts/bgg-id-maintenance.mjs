import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { normalizeName } from '../src/shared/nameNormalization.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const queueDirectory = path.join(root, '.wrangler', 'bgg-id-maintenance');
const initialLookback = 7 * 24 * 60 * 60 * 1000;
const scanOverlap = 5 * 60 * 1000;
const scanPageSize = 100;
const reviewBatchSize = 5;

// Wrangler's command input is SQL. Quote text as SQLite literals without passing through a shell.
const literal = (value) => value === null ? 'NULL' : `'${value.replaceAll("'", "''")}'`;
const integer = (value) => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Expected a non-negative safe integer');
  return value;
};

const aliasesSql = `(
  SELECT json_group_array(alias) FROM (
    SELECT alias FROM game_aliases WHERE game_id = g.id ORDER BY normalized_alias
  )
)`;

const missingBggSql = `g.bgg_id IS NULL AND g.merged_into_game_id IS NULL
  AND g.visibility = 'public' AND g.entity_kind = 'base'
  AND NOT EXISTS (
    SELECT 1 FROM game_external_ids e WHERE e.game_id = g.id AND e.source = 'bgg'
  )`;

export const scanSql = ({ since, from, until, cursor }) => `
  SELECT g.id, g.slug, g.display_name, g.english_name, g.updated_at, ${aliasesSql} AS aliases
  FROM games g INDEXED BY idx_games_updated_at
  WHERE g.updated_at >= ${integer(from)} AND g.updated_at < ${integer(until)}
    AND g.created_at >= ${integer(since)} AND ${missingBggSql}
    ${cursor ? `AND (g.updated_at, g.id) > (${integer(cursor.updated_at)}, ${literal(cursor.id)})` : ''}
  ORDER BY g.updated_at, g.id
  LIMIT ${scanPageSize}
`;

const ownerSql = (id) => `
  SELECT owner.id FROM games owner WHERE owner.bgg_id = ${id}
  UNION ALL
  SELECT e.game_id FROM game_external_ids e WHERE e.source = 'bgg' AND e.external_id = '${id}'
`;

const nameToFill = (game, verifiedName) => {
  if (game.english_name?.trim() || verifiedName == null) return undefined;
  const name = verifiedName.trim();
  return normalizeName(game.display_name) !== normalizeName(name) ? name : undefined;
};

export const fillSql = (game, value, englishName, now = Date.now()) => {
  const id = integer(value);
  if (!id) throw new Error('Expected a positive BGG ID');
  const name = nameToFill(game, englishName);
  const nameUpdate = name ? `, english_name = ${literal(name)}, updated_at = MAX(updated_at, ${integer(now)})` : '';
  return `
    UPDATE games AS g SET bgg_id = ${id}${nameUpdate}
    WHERE g.id = ${literal(game.id)} AND ${missingBggSql}
      AND g.slug = ${literal(game.slug)}
      AND g.display_name = ${literal(game.display_name)} AND g.english_name IS ${literal(game.english_name)}
      AND ${aliasesSql} = ${literal(game.aliases)}
      AND NOT EXISTS (${ownerSql(id)})
    RETURNING id, english_name
  `;
};

const checkSkippedSql = (game, id) => `
  SELECT g.bgg_id, g.english_name, (${ownerSql(id)} LIMIT 1) AS owner
  FROM games g WHERE g.id = ${literal(game.id)}
`;

export const initialState = (now) => {
  const since = Math.max(0, now - initialLookback);
  return { since, through: since, queue: {} };
};

const identity = (game) => JSON.stringify([game.slug, game.display_name, game.english_name, game.aliases]);
const check = (game) => createHash('sha256').update(identity(game)).digest('hex');

export const scan = (state, until, query) => {
  if (until < state.through) throw new Error('Scan time precedes the last completed scan');
  const from = Math.max(state.since, state.through - scanOverlap);
  state.queue = Object.assign(Object.create(null), state.queue);
  let cursor;
  let found = 0;
  while (true) {
    const rows = query(scanSql({ since: state.since, from, until, cursor }));
    for (const game of rows) {
      const prior = state.queue[game.id];
      const sameGameNames = prior && identity(prior.game) === identity(game);
      if (!sameGameNames) found += 1;
      state.queue[game.id] = { game, outcome: sameGameNames ? prior.outcome : undefined };
    }
    if (rows.length < scanPageSize) break;
    cursor = rows.at(-1);
  }
  state.through = until;
  const pending = Object.values(state.queue).filter(({ outcome }) => !outcome);
  return {
    found,
    waiting: pending.length,
    games: pending.slice(0, reviewBatchSize).map(({ game }) => ({ ...game, aliases: JSON.parse(game.aliases), check: check(game) })),
  };
};

const isBggPage = (url, id) => {
  if (typeof url !== 'string') return false;
  const match = /^https:\/\/(?:www\.)?boardgamegeek\.com\/boardgame\/([1-9][0-9]*)(?:\/[^?#\s]*)?$/u.exec(url);
  return match != null && Number(match[1]) === id;
};

const validateDecisions = (state, decisions) => {
  if (!Array.isArray(decisions) || decisions.length > reviewBatchSize) throw new Error('Expected a batch of up to five decisions');
  const games = new Set();
  const ids = new Set();
  for (const { gameId, check: expected, status, bggId, source, evidence, englishName } of decisions) {
    if (typeof gameId !== 'string' || !Object.hasOwn(state.queue, gameId) || state.queue[gameId].outcome || games.has(gameId)
      || expected !== check(state.queue[gameId].game)
      || typeof evidence !== 'string' || !evidence.trim()) throw new Error('Expected a pending game and nonempty evidence');
    games.add(gameId);
    if (status === 'review') continue;
    if (status !== 'match' || !Number.isSafeInteger(bggId) || bggId <= 0 || ids.has(bggId) || !isBggPage(source, bggId)) {
      throw new Error('Expected a unique positive BGG ID and its official base-game URL');
    }
    if (englishName !== undefined && (typeof englishName !== 'string' || englishName.trim().length > 120
      || !/\p{Script=Latin}/u.test(englishName) || /\p{C}/u.test(englishName))) {
      throw new Error('Expected a verified English title of up to 120 characters');
    }
    ids.add(bggId);
  }
};

export const resolve = (state, decisions, query) => {
  validateDecisions(state, decisions);
  return decisions.map(({ gameId, status, bggId, source, evidence, englishName }) => {
    const entry = state.queue[gameId];
    const game = entry.game;
    let outcome = { status, evidence };
    if (status === 'match') {
      const name = nameToFill(game, englishName);
      const [updated] = query(fillSql(game, bggId, name));
      if (updated) {
        outcome = { status: 'filled', bggId, source, evidence, ...(name && { englishName: name }) };
      } else {
        const [current] = query(checkSkippedSql(game, bggId));
        if (current?.bgg_id === bggId) {
          outcome = { status: 'already-filled', bggId, source, evidence,
            ...(name && { englishName: current.english_name, englishNamePending: !current.english_name?.trim() }) };
        } else if (current?.owner && current.owner !== gameId) {
          outcome = { status: 'conflict', bggId, source, evidence, currentOwner: current.owner };
        } else {
          // The scan may have raced a rename, merge, hiding or a separate manual fill.
          // Leave a changed title eligible for a new decision on the next scan.
          outcome = { status: 'stale', bggId, source, evidence };
        }
      }
    }
    entry.outcome = outcome;
    return { gameId, slug: game.slug, name: game.display_name, ...outcome };
  });
};

const wranglerQuery = (target, persist, metrics) => (sql) => {
  const remote = target === 'remote';
  const args = ['d1', 'execute', remote ? 'board-game-rules-prod' : 'board-game-rules-local',
    remote ? '--remote' : '--local', '--config', remote ? 'wrangler.production.jsonc' : 'wrangler.jsonc'];
  if (persist) args.push(`--persist-to=${persist}`);
  const output = execFileSync(process.execPath, [
    path.join(root, 'node_modules/wrangler/bin/wrangler.js'), ...args, '--json', '--command', sql,
  ], {
    cwd: root, env: { ...process.env, XDG_CONFIG_HOME: path.join(root, '.wrangler', 'xdg') },
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 60_000,
  });
  const [result] = JSON.parse(output);
  if (!result?.success || !Array.isArray(result.results)) throw new Error('Invalid Wrangler D1 query response');
  metrics.queries += 1;
  for (const [key, metaKey] of [['rowsRead', 'rows_read'], ['rowsWritten', 'rows_written']]) {
    const count = result.meta?.[metaKey];
    // Local Wrangler can omit physical row counts. Only a measured count is reported as a number.
    if (count == null && !remote) metrics[key] = null;
    else if (metrics[key] !== null) metrics[key] += integer(count);
  }
  return result.results;
};

const workWithState = (statePath, now, preview, run) => {
  if (preview && !existsSync(statePath)) return run(initialState(now));
  if (!preview) mkdirSync(path.dirname(statePath), { recursive: true });
  const db = new DatabaseSync(statePath, { readOnly: preview });
  try {
    if (!preview) {
      db.exec('PRAGMA busy_timeout=1000; CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, value TEXT NOT NULL); BEGIN IMMEDIATE');
    }
    const row = db.prepare('SELECT value FROM state WHERE id = 1').get();
    const state = row ? JSON.parse(row.value) : initialState(now);
    const result = run(state);
    if (!preview) {
      db.prepare('INSERT OR REPLACE INTO state VALUES (1, ?)').run(JSON.stringify(state));
      db.exec('COMMIT');
    }
    return result;
  } finally { db.close(); }
};

const main = () => {
  const [command, ...args] = process.argv.slice(2);
  const flags = new Set(args.filter(arg => arg.startsWith('--')));
  const files = args.filter(arg => !arg.startsWith('--'));
  const persistFlag = [...flags].find(arg => arg.startsWith('--persist-to='));
  const persist = persistFlag?.slice('--persist-to='.length);
  const preview = flags.has('--preview');
  const target = flags.has('--remote') ? 'remote' : 'local';
  const allowed = [...flags].every(arg => ['--remote', '--preview', persistFlag].includes(arg));
  if (!allowed || (command === 'scan' ? files.length !== 0 : command !== 'resolve' || files.length !== 1 || preview)
    || (persistFlag && (target === 'remote' || !persist))) {
    throw new Error('Usage: bgg-id-maintenance.mjs scan [--remote] [--preview] or resolve <decisions.json> [--remote]');
  }
  const plan = command === 'resolve' ? JSON.parse(readFileSync(files[0], 'utf8').replace(/^\uFEFF/u, '')) : undefined;
  const statePath = persist ? path.join(path.resolve(persist), 'bgg-maintenance.sqlite') : path.join(queueDirectory, `${target}.sqlite`);
  const now = Date.now();
  const metrics = { queries: 0, rowsRead: 0, rowsWritten: 0 };
  const query = wranglerQuery(target, persist, metrics);
  try {
    const result = workWithState(statePath, now, preview, state => command === 'scan'
      ? scan(state, now, query) : { decisions: resolve(state, plan, query) });
    console.log(JSON.stringify({ target, ...result, d1: metrics }, null, 2));
  } catch (error) {
    console.error('D1 counts received before failure:', JSON.stringify(metrics));
    throw error;
  }
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
