import { expect, test } from 'claude-code/testing'

import type { BoardCard } from '../types'
import { FADE_MS, RUNNING_MAX_MS, asText, liveRunning, parseManual, runningAfter, runningLine, runningWhat, fromRelay, isRelayed, parseRelay, sawReply, beneath, bubbleOf, demoAgents, describe, quietOf, desktopMeta, idleLine, isPrompt, isYourTurn, liveCards, ownerOf, replyOf, parentFromMarker, projectDirOf, rollup, runWord, subChatsMark, transcriptParent, scheduledRuns, summary, taskOf, verbOf } from './board'

const NOW = 1_800_000_000_000
const card = (over: Partial<BoardCard>): BoardCard => ({
  session: 's',
  name: 'Claude',
  isJob: false,
  model: 'opus',
  cwd: '/vault',
  status: 'idle',
  agents: [],
  startedAt: NOW - 60_000,
  updatedAt: NOW - 1_000,
  ...over,
})

test('an agent gets one word: its tool while it runs one, else its state', () => {
  expect(verbOf('Bash', 'running')).toBe('bash')
  expect(verbOf('Edit', 'running')).toBe('writing')
  expect(verbOf('Grep', 'running')).toBe('searching')
  expect(verbOf('mcp__memmachine__search_memory', 'running')).toBe('memmachine')
  expect(verbOf(undefined, 'running')).toBe('thinking')
  expect(verbOf('Bash', 'pending')).toBe('starting')
  expect(verbOf('Bash', 'waiting')).toBe('waiting')
})

test('the demo makes five pretend agents, each with a word', () => {
  const agents = demoAgents()
  expect(agents.length).toBe(5)
  for (const a of agents) {
    expect(a.id.startsWith('demo-')).toBe(true)
    expect(['running', 'waiting'].includes(a.status)).toBe(true)
    expect(verbOf(a.tool, a.status).length > 0).toBe(true)
  }
  // Colour and glow are fixed per figure: a second roll keeps every model and effort.
  const again = demoAgents()
  for (let i = 0; i < 5; i++) {
    expect(again[i]!.model).toBe(agents[i]!.model)
    expect(again[i]!.effort).toBe(agents[i]!.effort)
  }
})

test('a tool call reads as a few words', () => {
  expect(describe('Edit', { file_path: 'C:\\vault\\hooks\\register.tsx' })).toBe('Edit register.tsx')
  expect(describe('Bash', { command: 'git push', description: 'Push the vault' })).toBe('Bash: Push the vault')
  expect(describe('mcp__memmachine__search_memory', {})).toBe('memmachine: search_memory')
})

test('the board keeps live sessions only, standing ones first', () => {
  const cards = [
    card({ session: 'me' }),
    card({ session: 'job', name: 'Quinn', isJob: true }),
    card({ session: 'gone', name: 'Old', updatedAt: NOW - 600_000 }),
    card({ session: 'done', name: 'Done', status: 'ended' }),
    card({ session: 'a', name: 'Aesop', status: 'working' }),
  ]
  expect(liveCards(cards, NOW, 'me').map(c => c.session)).toEqual(['a', 'job'])
})

test('the status line and the text summary name the others and their agents', () => {
  const aesop = card({
    session: 'a',
    name: 'Aesop',
    staff: true,
    status: 'working',
    since: NOW - 180_000,
    task: 'SunYard round',
    agents: [{ id: 'x', label: 'Explore', job: 'find tiles', type: 'Explore', status: 'running', activity: 'Grep tile' }],
  })
  const job = card({ session: 'j', name: 'Quinn', isJob: true })
  const sub = card({ session: 's', name: 'Fix the band', parent: 'Aesop', agents: [{ id: 'y', label: 'Plan', job: 'plan it', type: 'Plan', status: 'running' }] })
  expect(summary(rollup([aesop, job]))).toBe('Aesop working · 1 agent | 1 other')
  expect(summary(rollup([aesop, sub]))).toBe('Aesop working · 2 agents · 1 sub chat')
  expect(summary(rollup([]))).toBeUndefined()
  const text = asText(card({ session: 'me' }), [aesop], NOW)
  expect(text).toContain('**Aesop**: working 3m')
  expect(text).toContain('agent Explore: find tiles (running, Grep tile)')
})

test('the job skips the system-reminder blocks the desktop app puts in front of a prompt', () => {
  const prompt = [
    '<system-reminder>',
    'Codebase and user instructions are shown below.',
    '',
    'Contents of CLAUDE.md:',
    '</system-reminder>',
    '<system-reminder>',
    'The user started this session without choosing a project folder.',
    '</system-reminder>',
    '',
    'Fix the staff board so the job is the prompt, not the reminder.',
    'Then bump the version.',
  ].join('\n')
  expect(taskOf(prompt)).toBe('Fix the staff board so the job is the prompt, not the reminder.')
  expect(taskOf('<task>\nRun the nightly sync\n</task>\n')).toBe('Run the nightly sync')
  expect(taskOf('\nplain prompt\n')).toBe('plain prompt')
  expect(taskOf('<system-reminder>only a reminder</system-reminder>')).toBe('<system-reminder>only a reminder</system-reminder>')
})

test('the band keeps what another mod drew beneath and drops the engine placeholder', () => {
  const tree = { type: 'Box', children: [] }
  expect(beneath(tree)).toBe(tree)
  expect(beneath({ type: 'engine', ref: 1 })).toBeNull()
})

test('only the staff get rows; every other session is a sub chat of the staff member who started it (0.12)', () => {
  const claude = card({ session: 'c', name: 'Claude', staff: true, desktopId: 'local_7835efa5-8489-436c-b533-8417fd54ff50' })
  const aesop = card({ session: 'a', name: 'Aesop', staff: true, desktopId: 'local_d25b703d' })
  const list = [
    aesop,
    claude,
    card({ session: 'w', name: 'Workshop', staff: true, host: 'PMPC-TRANEY', desktopId: 'local_3055' }),
    // its own card names its starter
    card({ session: 'k', name: 'Fix the band', parent: 'Aesop', desktopId: 'local_k', spawnedFrom: 'local_7835efa5-8489-436c-b533-8417fd54ff50', startedAt: NOW - 5_000 }),
    // an older mod's card: the starter from its transcript, by id when the name is not a staff row
    card({ session: 'e', name: 'EepDue go-live plan', isNamed: true, startedAt: NOW - 9_000 }),
    // nothing but the desktop app's spawnedFrom
    card({ session: 'g', name: 'Game Release Wall', spawnedFrom: 'local_7835efa5-8489-436c-b533-8417fd54ff50', startedAt: NOW - 1_000 }),
    // started by a sub chat: passed on to that one's starter
    card({ session: 'n', name: 'Nested', parent: 'Fix the band' }),
    // a job under a staff name
    card({ session: 'j', name: 'Claude', staff: true, isJob: true }),
    // nobody's
    card({ session: 'r', name: 'Random question', desktopId: 'local_r' }),
    card({ session: 'x', name: 'Spawned by random', spawnedFrom: 'local_r' }),
    card({ session: 'o', name: 'Gone parent', parent: 'Donnie' }),
    // a scheduled run is neither
    card({ session: 't', name: 'Remote Control check', scheduledTask: 'remote-control-buddy-check' }),
  ]
  const r = rollup(list, { e: { name: 'Someone', id: 'local_7835efa5' } })
  expect(r.rows.map(x => x.card.name)).toEqual(['Aesop', 'Claude', 'Workshop'])
  const subs = Object.fromEntries(r.rows.map(x => [x.card.name, x.subs.map(s => s.session)]))
  // Newest first.
  expect(subs).toEqual({ Aesop: ['k', 'n'], Claude: ['g', 'e', 'j'], Workshop: [] })
  expect(r.other.map(s => s.session).sort()).toEqual(['o', 'r', 'x'])
  // Two cards under one staff name make one row.
  expect(rollup([claude, card({ session: 'c2', name: 'claude', staff: true })]).rows.length).toBe(1)
  expect(subChatsMark(3)).toBe('Sub chats 3')
  expect(subChatsMark(0)).toBe('')
})

test('the starter comes from the marker that opens a working session\'s first prompt (0.12)', () => {
  expect(parentFromMarker('[Working session] Started by: Aesop (local_d25b703d-6c96-45d9-b68b-7a39b6dc58ca, WhiteLightning5) at 2026-12-17 11:17 am Central\nTarl asked …'))
    .toEqual({ name: 'Aesop', id: 'local_d25b703d-6c96-45d9-b68b-7a39b6dc58ca' })
  expect(parentFromMarker('<system-reminder>x</system-reminder>\n[Working session] Started by: Claude (local_7835efa5, whitelightning5) on 2026-12-14, afternoon')).toEqual({ name: 'Claude', id: 'local_7835efa5' })
  expect(parentFromMarker('[Working session] Started by: Donnie at 9 am Central')).toEqual({ name: 'Donnie' })
  // The template in a rule is not a marker; nor is a prompt without one.
  expect(parentFromMarker('[Working session] Started by: <staff name> (<session id>, <PC name>) at <time Central>')).toBeUndefined()
  expect(parentFromMarker('Fix the band')).toBeUndefined()
  // From a transcript: the first user message, a plain text or a list of parts; a line cut off at the end of the range still counts.
  const first = (content: unknown) => JSON.stringify({ type: 'user', message: { role: 'user', content } })
  const head = [JSON.stringify({ type: 'queue-operation' }), first('[Working session] Started by: Claude (local_7835efa5, pc) at noon\nDo it'), first('[Working session] Started by: Aesop (local_d25b703d, pc) at 1 pm')].join('\n')
  expect(transcriptParent(head)).toEqual({ name: 'Claude', id: 'local_7835efa5' })
  expect(transcriptParent(first([{ type: 'text', text: 'hi' }, { type: 'text', text: '[Working session] Started by: Workshop (local_3055e50a, PMPC-TRANEY) at 2 pm' }]))).toEqual({ name: 'Workshop', id: 'local_3055e50a' })
  expect(transcriptParent(first('[Working session] Started by: Claude (local_7835efa5, pc) at noon. ' + 'x'.repeat(500)).slice(0, 200))).toEqual({ name: 'Claude', id: 'local_7835efa5' })
  expect(transcriptParent(first('no marker here'))).toBeUndefined()
  expect(transcriptParent('')).toBeUndefined()
  expect(projectDirOf('I:\\Personal\\ObsidianVault\\TR_Obsidian\\MasterVault')).toBe('I--Personal-ObsidianVault-TR-Obsidian-MasterVault')
})

test('the phone text puts sub chats and their agents under their staff member (0.12)', () => {
  const claude = card({ session: 'c', name: 'Claude', staff: true })
  const sub = card({ session: 's', name: 'EepDue go-live plan', parent: 'Claude', status: 'idle', repliedAt: NOW - 1_000, promptedAt: NOW - 9_000, agents: [{ id: 'x', label: 'Explore', job: 'find pages', type: 'Explore', status: 'running' }] })
  const text = asText(claude, [sub], NOW)
  expect(text).toContain('**Claude** (this session)')
  expect(text).toContain('agent Explore (in EepDue go-live plan): find pages (running)')
  expect(text).toContain('Sub chats 1: EepDue go-live plan (replied, your turn)')
  expect(text.includes('**EepDue go-live plan**')).toBe(false)
})

test('a scheduled task run is a small figure while it works, never a tile (0.8)', () => {
  const me = card({ session: 'm', name: 'Claude', staff: true, desktopId: 'local_m' })
  const check = card({ session: 'c', name: 'Remote Control check (Claude + Aesop)', desktopId: 'local_c', isNamed: true, scheduledTask: 'remote-control-buddy-check', status: 'working' })
  const done = card({ session: 'd', name: 'Nightly sync', desktopId: 'local_d', scheduledTask: 'nightly-sync', status: 'idle' })
  const child = card({ session: 'k', name: 'Fix the band', desktopId: 'local_k', spawnedFrom: 'local_m' })
  const list = [check, done, child]
  expect(rollup([me, ...list]).rows[0]!.subs.map(c => c.name)).toEqual(['Fix the band'])
  expect(rollup([me, ...list]).other.length).toBe(0)
  expect(scheduledRuns(list).map(c => c.session)).toEqual(['c'])
  expect(runWord(check.name)).toBe('check')
  expect(runWord('Kalshi daily sync')).toBe('sync')
  expect(runWord(undefined)).toBe('job')
  expect(asText(null, [check], NOW)).toContain('(job)')
  const meta = JSON.stringify({ sessionId: 'local_c', cliSessionId: 'c', title: 'Remote Control check (Claude + Aesop)', scheduledTaskId: 'remote-control-buddy-check' })
  expect(desktopMeta(meta, 'c')?.scheduledTask).toBe('remote-control-buddy-check')
})

test('desktop metadata counts a title as named only when the app did not choose it', () => {
  const meta = (o: object) => JSON.stringify({ sessionId: 'local_1', cliSessionId: 's', ...o })
  expect(desktopMeta(meta({ title: 'Claude_Control', titleSource: 'tool' }), 's')?.isNamed).toBe(true)
  expect(desktopMeta(meta({ title: 'Reload plugins', titleSource: 'auto' }), 's')?.isNamed).toBe(false)
  expect(desktopMeta(meta({ spawnedFrom: { sessionId: 'local_0' } }), 's')?.spawnedFrom).toBe('local_0')
  expect(desktopMeta(meta({}), 'other')).toBe(null)
})

test('session-owners.json names the session /be made a staff member', () => {
  const owners = JSON.stringify({ sessions: { abc: { name: 'Aesop' }, def: { name: ' ' } } })
  expect(ownerOf(owners, 'abc')).toBe('Aesop')
  expect(ownerOf(owners, 'def')).toBe('')
  expect(ownerOf(owners, 'zzz')).toBe('')
  expect(ownerOf('', 'abc')).toBe('')
  expect(ownerOf('not json', 'abc')).toBe('')
})

test('the bubble shows while the session had the last word, terminal or desktop', () => {
  expect(isYourTurn(card({ repliedAt: NOW, promptedAt: NOW - 5_000 }))).toBe(true)
  expect(isYourTurn(card({ repliedAt: NOW - 5_000, promptedAt: NOW }))).toBe(false)
  expect(isYourTurn(card({ repliedAt: NOW, status: 'working' }))).toBe(false)
  expect(isYourTurn(card({ repliedAt: NOW, isJob: true }))).toBe(false)
  expect(isYourTurn(card({}))).toBe(false)
  expect(isPrompt('<system-reminder>x</system-reminder>\nfix the band')).toBe(true)
})

test('an idle tile shows the reply while it is newer than the last message, else the message', () => {
  expect(replyOf('```js\nx()\n```\n\n**Done.** The band is **live**.')).toBe('Done. The band is live.')
  expect(replyOf('| a | b |\n|---|---|\n| 1 | 2 |')).toBe('| a | b |')
  expect(replyOf('- See [the page](https://x.test) now')).toBe('See the page now')
  expect(replyOf('\n\n')).toBeUndefined()
  expect(idleLine(card({ task: 'fix it', reply: 'Fixed.', promptedAt: NOW - 5_000, repliedAt: NOW }))).toBe('replied: Fixed.')
  expect(idleLine(card({ task: 'and now?', reply: 'Fixed.', promptedAt: NOW, repliedAt: NOW - 5_000 }))).toBe('last: and now?')
  expect(idleLine(card({ task: 'fix it' }))).toBe('last: fix it')
  expect(idleLine(card({}))).toBe('no task yet')
  expect(isPrompt('<task-notification><task-id>b1</task-id></task-notification>')).toBe(false)
})

test('a bubble asks for the most urgent thing and fades after ten minutes', () => {
  const asking = card({ status: 'working', waitingOn: 'permission', waitingTool: 'Bash', waitingSince: NOW - 1_000, repliedAt: NOW - 9_000 })
  expect(bubbleOf(asking, NOW)).toEqual({ kind: 'permission', isFaded: false })
  expect(bubbleOf({ ...asking, waitingOn: 'question' }, NOW)?.kind).toBe('question')
  expect(bubbleOf(asking, NOW - 1_000 + FADE_MS)).toEqual({ kind: 'permission', isFaded: true })
  // Once the turn ends the wait is over; a reply then shows the reply's bubble.
  expect(bubbleOf(card({ waitingOn: 'permission', repliedAt: NOW - 5_000, promptedAt: NOW - 9_000 }), NOW)).toEqual({ kind: 'reply', isFaded: false })
  expect(bubbleOf(card({ repliedAt: NOW - FADE_MS - 1, promptedAt: NOW - FADE_MS - 9_000 }), NOW)?.isFaded).toBe(true)
  expect(bubbleOf(card({ status: 'working' }), NOW)).toBeUndefined()
  expect(bubbleOf({ ...asking, isJob: true }, NOW)).toBeUndefined()
})

test('switching to a desktop session clears its reply bubble (0.6.2)', () => {
  const replied = card({ session: 'a', desktopId: 'local_a', repliedAt: NOW, promptedAt: NOW - 5_000 })
  // Switched to it after the reply: seen.
  expect(sawReply({ ...replied, focusedAt: NOW + 1_000 }, [])).toBe(true)
  // On it when the reply came, and still on it: seen.
  expect(sawReply({ ...replied, focusedAt: NOW - 9_000 }, [])).toBe(true)
  // On it, then switched to another session before the reply: not seen.
  const other = card({ session: 'b', desktopId: 'local_b', focusedAt: NOW - 2_000 })
  expect(sawReply({ ...replied, focusedAt: NOW - 9_000 }, [other])).toBe(false)
  // ...and switching to the other one after the reply doesn't undo having seen it.
  expect(sawReply({ ...replied, focusedAt: NOW - 9_000 }, [{ ...other, focusedAt: NOW + 3_000 }])).toBe(true)
  // A terminal session (no desktop record) keeps its bubble until the person writes back.
  expect(sawReply({ ...replied, desktopId: undefined, focusedAt: NOW + 1_000 }, [])).toBe(false)
  expect(bubbleOf({ ...replied, focusedAt: NOW + 1_000 }, NOW, [])).toBeUndefined()
  expect(bubbleOf({ ...replied, focusedAt: NOW - 9_000 }, NOW, [other])?.kind).toBe('reply')
  // A permission prompt or a question still needs an answer, open or not.
  expect(bubbleOf({ ...replied, status: 'working', waitingOn: 'question', waitingSince: NOW, focusedAt: NOW + 1_000 }, NOW, [])?.kind).toBe('question')
})

test('relay: settings, which cards go, and their age on this clock (0.9)', () => {
  expect(parseRelay('{"url":"https://x.test/r.php","key":"k","pull":true}')?.pull).toBe(true)
  expect(parseRelay('{"url":"http://x.test/r.php","key":"k"}')).toBeNull()
  expect(parseRelay('{"url":"https://x.test/r.php"}')).toBeNull()
  expect(parseRelay('')).toBeNull()
  expect(isRelayed(card({ staff: true }))).toBe(true)
  expect(isRelayed(card({ isNamed: true }))).toBe(true)
  expect(isRelayed(card({}))).toBe(false)
  expect(isRelayed(card({ isNamed: true, scheduledTask: 'remote-control-check-upstairs' }))).toBe(false)
  expect(isRelayed(card({ staff: true, isJob: true }))).toBe(false)
  const got = fromRelay({ ...card({ name: 'Upstairs' }), ageMs: 4_000 } as BoardCard & { ageMs: number }, NOW)
  expect(got.updatedAt).toBe(NOW - 4_000)
  expect('ageMs' in got).toBe(false)
})

test('relay: a reply from another PC keeps its bubble until Tarl writes to it (0.9)', () => {
  const up = card({ session: 'u', desktopId: 'local_u', host: 'PMPC-TRANEY', focusedAt: NOW - 9_000, repliedAt: NOW - 5_000, promptedAt: NOW - 8_000, status: 'idle' })
  expect(sawReply(up, [up])).toBe(false)
  expect(bubbleOf(up, NOW, [up])?.kind).toBe('reply')
  expect(bubbleOf({ ...up, promptedAt: NOW - 1_000 }, NOW, [up])).toBeUndefined()
  // Its focus stamp doesn't count as Tarl leaving a session here.
  const here = card({ session: 'h', desktopId: 'local_h', focusedAt: NOW - 9_000, repliedAt: NOW - 5_000, promptedAt: NOW - 8_000, status: 'idle' })
  expect(sawReply(here, [here, { ...up, focusedAt: NOW - 6_000 }])).toBe(true)
})

test('a waiting agent is quiet since its turn ended, or since the last thing it did', () => {
  expect(quietOf({ status: 'running', lastAt: NOW - 5_000 })).toBe(undefined)
  expect(quietOf({ status: 'pending' })).toBe(undefined)
  expect(quietOf({ status: 'waiting' })).toBe(undefined)
  expect(quietOf({ status: 'waiting', lastAt: NOW - 9_000, doneAt: NOW - 9_000 })).toEqual({ since: NOW - 9_000, isDone: true })
  // Sent a new message since: the turn that ended is no longer its last word.
  expect(quietOf({ status: 'waiting', lastAt: NOW - 2_000, doneAt: NOW - 9_000 })).toEqual({ since: NOW - 2_000, isDone: false })
  expect(quietOf({ status: 'idle', lastAt: NOW - 4_000 })).toEqual({ since: NOW - 4_000, isDone: false })
})

test('running work: a Stop lists the background work, a board shows it with how long (0.11)', () => {
  const shell = { id: 'b1', type: 'shell', status: 'running', description: 'Run the tests', command: 'powershell -File F:/x/run-tests.ps1 -All' }
  const mon = { id: 'm1', type: 'monitor', status: 'running', description: 'watch the build log' }
  const sub = { id: 'a1', type: 'subagent', status: 'running', description: 'Explore', agent_type: 'Explore' }
  expect(runningWhat(shell)).toBe('run-tests.ps1')
  expect(runningWhat({ id: 'b2', type: 'shell', description: 'Sleep a while', command: 'sleep 300' })).toBe('Sleep a while')
  expect(runningWhat(mon)).toBe('watch the build log')
  expect(runningWhat({ id: 'w', type: 'workflow', name: 'nightly' })).toBe('nightly')
  // The tool call that backgrounded it said when and which agent; a subagent is a figure of its own, not running work.
  const got = runningAfter(undefined, [shell, mon, sub], NOW, { b1: { at: NOW - 14 * 60_000, agentId: 'ag' } })
  expect(got).toEqual([
    { id: 'b1', kind: 'shell', what: 'run-tests.ps1', startedAt: NOW - 14 * 60_000, agentId: 'ag' },
    { id: 'm1', kind: 'monitor', what: 'watch the build log', startedAt: NOW },
  ])
  expect(runningLine(got, NOW + 3 * 60_000)).toBe('⚙ 2 running: run-tests.ps1 · 17m, watch the build log · 3m')
  expect(runningLine([got[1]!], NOW + 40 * 60_000)).toBe('⚙ running: watch the build log · 40m')
  // The next Stop keeps the first-seen time and drops what finished.
  expect(runningAfter(got, [mon], NOW + 60_000)).toEqual([got[1]])
  expect(runningAfter(got, [], NOW + 60_000)).toEqual([])
  expect(runningLine([], NOW)).toBe('')
})

test('running work: an agent stop settles its own entries and leaves the others for the session Stop (0.11)', () => {
  const was = [
    { id: 'b1', kind: 'shell', what: 'tests', startedAt: NOW - 60_000, agentId: 'ag' },
    { id: 'b2', kind: 'shell', what: 'main', startedAt: NOW - 60_000 },
    { id: 'h1', kind: 'manual', what: 'UE build', startedAt: NOW - 60_000, manual: true },
  ]
  // Its list holds a new task nobody claimed: put down to it. Its own b1 is gone; b2 (not its) stands; the hand entry stays.
  const got = runningAfter(was, [{ id: 'b3', type: 'shell', command: 'node x.js' }], NOW, {}, 'ag')
  expect(got.map(r => [r.id, r.agentId])).toEqual([['b3', 'ag'], ['b2', undefined], ['h1', undefined]])
  // A finished status is not in flight.
  expect(runningAfter(was, [{ id: 'b2', type: 'shell', status: 'completed' }], NOW).map(r => r.id)).toEqual(['h1'])
})

test('running work: hand entries and old ones (0.11)', () => {
  const json = JSON.stringify({ entries: [{ id: 'ue', what: 'UE build', startedAt: NOW - 40 * 60_000 }, { id: 'old', what: 'forgotten', startedAt: NOW - RUNNING_MAX_MS - 1 }, { what: 'no id' }] })
  expect(parseManual(json, NOW)).toEqual([{ id: 'ue', kind: 'manual', what: 'UE build', startedAt: NOW - 40 * 60_000, manual: true }])
  expect(parseManual('', NOW)).toEqual([])
  expect(liveRunning([{ id: 'x', kind: 'shell', what: 'x', startedAt: NOW + 5_000 }], NOW).length).toBe(1)
  expect(liveRunning(undefined, NOW)).toEqual([])
  const c = card({ running: [{ id: 'ue', kind: 'manual', what: 'UE build', startedAt: NOW - 40 * 60_000, manual: true }] })
  expect(asText(c, [], NOW)).toContain('⚙ running: UE build · 40m')
})
