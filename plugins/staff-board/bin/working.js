#!/usr/bin/env node
// Running work by hand (staff-board 0.11, Tarl 2026-12-14): work started outside Claude, such as a detached UE build, shows on
// the band and ClaudeDash as "⚙ running: UE build · 40m" while it runs.
//   node working.js start "UE build"            prints the entry's id
//   node working.js stop "UE build"             by what it says or by id
//   node working.js list
// Options: --staff <name> files it under a staff name (any live session with that name shows it, so it outlives the session
// that started it); --session <id>. With neither, CLAUDE_CODE_SESSION_ID (set in a Claude session's shell) is used, then
// CLAUDE_STAFF. The entries live in ~/.claude/staff-board/running/<session>.json or staff-<name>.json; the mod reads them
// every 10 s. An entry nobody stops is hidden after 12 hours and dropped at the next write.
const fs = require('fs'), path = require('path'), os = require('os')
const DIR = path.join(os.homedir(), '.claude', 'staff-board', 'running')
const MAX_MS = 12 * 3600_000
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')

const args = process.argv.slice(2)
const opt = k => { const i = args.indexOf('--' + k); if (i < 0) return ''; const v = args[i + 1] || ''; args.splice(i, 2); return v }
const staff = opt('staff'), session = opt('session')
const [cmd, ...rest] = args
const what = rest.join(' ').trim()

const owner = () => {
  if (staff) return 'staff-' + slug(staff)
  if (session) return session
  if (process.env.CLAUDE_CODE_SESSION_ID) return process.env.CLAUDE_CODE_SESSION_ID
  if (process.env.CLAUDE_STAFF) return 'staff-' + slug(process.env.CLAUDE_STAFF)
  return ''
}
const fileOf = name => path.join(DIR, name + '.json')
const load = f => { try { return (JSON.parse(fs.readFileSync(f, 'utf8')).entries || []).filter(e => e && Date.now() - e.startedAt < MAX_MS) } catch (e) { return [] } }
const save = (f, entries) => {
  fs.mkdirSync(DIR, { recursive: true })
  if (!entries.length) { try { fs.unlinkSync(f) } catch (e) {} return }
  fs.writeFileSync(f + '.tmp', JSON.stringify({ entries }, null, 1))
  fs.renameSync(f + '.tmp', f)
}
const all = () => { try { return fs.readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => path.join(DIR, f)) } catch (e) { return [] } }
const central = t => new Date(t).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' Central'

if (cmd === 'start' && what) {
  const name = owner()
  if (!name) { console.error('No session to file it under: run it from a Claude session, or pass --staff <name>.'); process.exit(2) }
  const f = fileOf(name), entries = load(f)
  const id = slug(what).slice(0, 30) + '-' + Date.now().toString(36)
  entries.push({ id, what: what.slice(0, 80), startedAt: Date.now() })
  save(f, entries)
  console.log(id)
} else if (cmd === 'stop' && what) {
  // The caller's own file first, then every file.
  const mine = owner() ? [fileOf(owner())] : []
  const match = e => e.id === what || String(e.what).toLowerCase() === what.toLowerCase()
  for (const f of [...mine, ...all().filter(f => !mine.includes(f))]) {
    const entries = load(f)
    const i = entries.findIndex(match)
    if (i < 0) continue
    const [gone] = entries.splice(i, 1)
    save(f, entries)
    console.log('stopped ' + gone.id)
    process.exit(0)
  }
  console.error('No running entry matches "' + what + '".')
  process.exit(1)
} else if (cmd === 'list') {
  const lines = all().flatMap(f => load(f).map(e => path.basename(f, '.json') + '  ' + e.id + '  ' + e.what + '  since ' + central(e.startedAt)))
  console.log(lines.length ? lines.join('\n') : 'Nothing running by hand.')
} else {
  console.error('Usage: node working.js start "<what>" | stop "<what or id>" | list   [--staff <name>] [--session <id>]')
  process.exit(2)
}
