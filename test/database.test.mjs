import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { findPostgres, needsPostgres, notSetUp, readSettings, settingsPrompt, startPostgres } from '../database.mjs'
import { onlyLooks } from '../files.mjs'

const folder = (files) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'standout-needs-')))
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text) }
  return dir
}

test('Postgres is only started for a project that uses it, and seems to miss it', () => {
  const uses = folder({ 'APP/config.py': 'url = "postgresql+psycopg://"', '.env': 'SECRET=1' }), other = folder({ 'a.js': 'connect("mysql://")' })
  const refused = 'connection to server at "127.0.0.1", port 5432 failed: Operation not permitted', missing = 'ValidationError: DATABASE_HOSTNAME Field required'
  assert.deepEqual([needsPostgres(uses, refused), needsPostgres(uses, missing), needsPostgres(uses, 'AssertionError: 1 != 2')], [true, true, false])
  assert.deepEqual([needsPostgres(uses, refused, true), needsPostgres(uses, 'Connected to the database', true)], [true, false]) // while it's running
  assert.equal(needsPostgres(other, refused), false)
  const prompt = settingsPrompt(uses, missing)
  assert.match(prompt, /DATABASE_HOSTNAME Field required/); assert.match(prompt, /APP\/config\.py/); assert.doesNotMatch(prompt, /SECRET=1/)
  assert.ok(notSetUp('relation "posts" does not exist')); assert.ok(!notSetUp('expected 200, got 404'))
})

test('only sensible settings are used', () => {
  assert.deepEqual(readSettings({ settings: [{ name: 'DB_URL', value: ' x ' }, { name: 'PATH', value: '/x' }, { name: 'LD_PRELOAD', value: 'x' }, { name: 'a b', value: 'x' }, { name: 'X', value: 'a\nb' }], databases: ['{database}_test', 'x"; drop'], prepare: 'sudo x' }),
    { settings: [['DB_URL', 'x']], databases: ['standout_test'], prepare: '' })
  assert.deepEqual(readSettings(null), { settings: [], databases: [], prepare: '' })
})

test('a throwaway Postgres works, can’t get out, and leaves nothing behind', { skip: !findPostgres() && 'Postgres isn’t installed' }, async () => {
  const escape = path.join(os.homedir(), `.standout-escape-${process.pid}`)
  const db = await startPostgres({ settings: [['SHOP_DB', 'postgresql://{user}:{password}@{host}:{port}/{database}']], databases: ['shop'] })
  const ask = (sql, database = 'standout') => spawnSync(path.join(findPostgres(), 'psql'), ['-Atc', sql], { env: { ...process.env, ...db.env, PGDATABASE: database }, encoding: 'utf8' })
  try {
    assert.equal(db.env.SHOP_DB, `postgresql://standout:standout@localhost:${db.port}/standout`)
    for (const name of ['standout', 'standout_test', 'shop']) assert.equal(ask('select count(*) from pg_tables where schemaname = current_schema()', name).stdout.trim(), '0')
    assert.notEqual(ask(`copy (select 1) to program 'cat > ${escape}'`).status, 0)
    assert.equal(fs.existsSync(escape), false)
  } finally { await db.close(); fs.rmSync(escape, { force: true }) }
  assert.deepEqual(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith(`standout-db-${process.pid}-`)), [])
  assert.notEqual(ask('select 1').status, 0)
})

test('styles, pictures and documents can’t break tests, but anything else can', () => {
  assert.ok(onlyLooks(['app/style.css', 'logo.svg', 'README.md']))
  for (const f of ['page.html', 'app.jsx', 'requirements.txt', 'theme.json']) assert.ok(!onlyLooks(['style.css', f]), f)
  assert.ok(!onlyLooks([]))
})
