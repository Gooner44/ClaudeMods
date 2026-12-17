import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { BoardAgent, BoardCard, BoardRunning } from '../types'
import type { BackgroundTask, Bubble, ParentRef, Relay } from './board'
import { DEMO_MS, ago, asText, liveRunning, parseManual, runningAfter, runningLine, beneath, bubbleOf, demoAgents, describe, desktopMeta, fromRelay, idleLine, isPrompt, isRelayed, liveCards, parseRelay, ownerOf, parentFromMarker, projectDirOf, replyOf, rollup, runWord, subChatsMark, subLine, transcriptParent, scheduledRuns, signature, summary, taskOf, verbOf } from './board'
import { SMALL_H, SMALL_W, SPRITE_COLUMNS, SPRITE_ROWS, SVG_H, SVG_W, cells, dimmed, frameFor, hex, modelColor, modelName, svgClawd } from './sprite'

// Every session on this PC writes its card to ~/.claude/staff-board/<session id>.json and reads
// everyone else's, so Claude sees what Aesop is doing and the reverse; background jobs
// (claude-job.js runs) write theirs too. CLAUDE_STAFF, set by sessions-start.cmd and
// claude-job.js, names the session, as does ~/.claude/session-owners.json (written by /be, so a
// desktop session that became Aesop is Aesop on the band); otherwise a desktop-app session takes
// the title the person gave it.
// The band shows the staff, named sessions and what they spawned, one compact tile each: a
// little Clawd in its model's colour, glowing with its effort, its name beside it and its work
// beneath. The agents a session runs are smaller figures after it, pacing while they work, with
// one word for what they do (Tarl, 2026-10-10: see that they are busy, not what with). A run of one
// of the desktop app's scheduled tasks is drawn the same way at the end, while it works (Tarl, 2026-11-03).
const me = atom({ plugin: 'staff-board', key: 'me' } as const, null as BoardCard | null)
const others = atom({ plugin: 'staff-board', key: 'others' } as const, [] as BoardCard[])

const FLUSH_MS = 3_000
const HEARTBEAT_MS = 20_000
const READ_MS = 5_000
// Also how soon a reply's bubble clears after the person switches to that session in the app.
const META_MS = 10_000
const META_SCANS = 5
const FRAME_MS = 300
// /staff-demo re-rolls its pretend agents this often.
const DEMO_TICK_MS = 1_000
const TILE_GAP = 2
const TILE_MIN = 24
const TILE_MAX = 44
// An agent's tile: the small figure over one word.
const AGENT_W = 10
const BUBBLE_TITLE = { reply: 'Replied: your turn', permission: 'Waiting for your OK', question: 'Asking you a question' }
const TERMINAL_MARK = { reply: { text: '💬', color: '#ffffff' }, permission: { text: '!', color: '#ff5555' }, question: { text: '?', color: '#f5b301' } }
// The "Sub chats N" marker on a staff tile (0.12): a neutral grey, apart from the model colours and the running gold.
const SUB_MARK = '#8a8f98'
const LIVE = new Set(['pending', 'running', 'waiting', 'idle'])
const WORKING = new Set(['pending', 'running'])

// A reload starts these over; the next heartbeat writes the card again.
let dir = ''
let file = ''
let card: BoardCard | null = null
let home = ''
let staffName = ''
// CLAUDE_STAFF was set: the name is fixed for the session's life. Otherwise session-owners.json may name it later (/be).
let staffFromEnv = false
let isDirty = false
let lastWrite = 0
let lastRead = ''
let metaPath = ''
let metaScans = 0
let isUltraTurn = false
// The relay (0.9, 2026-11-13): ~/.claude/staff-board-relay.json, or null for none (see board.ts).
let relay: Relay | null = null
// One pull serves every session on the PC: the first to find the stamp this old fetches.
const PULL_MS = 4_000
const agentActivity: Record<string, string> = {}
const agentTool: Record<string, string> = {}
// When each agent last did something, and when its turn last ended (0.10): the card carries both, so a board can tell how
// long a waiting agent has been quiet and whether it finished. A stamp must never break the call it rides on.
const agentAt: Record<string, number> = {}
const agentDone: Record<string, number> = {}
async function stamp($: EngineInterface, id: string, isDone = false) {
  try {
    const now = await $.clock.now()
    agentAt[id] = now
    if (isDone) agentDone[id] = now
    else delete agentDone[id]
  } catch {
    // no clock, no stamp
  }
}
// Running work (0.11, 2026-12-14): when each backgrounded task started and which agent started it, from the tool call that put it in
// the background (its result names the task). A Stop's list of the session's background work is matched against it (board.ts runningAfter).
const taskStart: Record<string, { at: number; agentId?: string }> = {}
// The hand entries file bin/working.js writes, for this session and for its staff name (a shell with no session id).
let manualSig = ''
async function readManual($: EngineInterface) {
  if (!card || !dir) return
  const now = await $.clock.now()
  const files = [card.session, staffName ? `staff-${staffName.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}` : ''].filter(Boolean)
  const manual: BoardRunning[] = []
  for (const f of files) manual.push(...parseManual(await $.fs.read(`${dir}/running/${f}.json`).catch(() => ''), now))
  const sig = JSON.stringify(manual)
  if (sig === manualSig) return
  manualSig = sig
  change({ running: [...(card.running ?? []).filter(r => !r.manual), ...manual] })
}
// A Stop or an agent's SubagentStop listed the session's background work: the card's running list from it, written at once.
async function noteStop($: EngineInterface, tasks: BackgroundTask[] | undefined, agentId?: string) {
  if (!card || !Array.isArray(tasks)) return
  const next = runningAfter(card.running, tasks, await $.clock.now(), taskStart, agentId)
  if (JSON.stringify(next) === JSON.stringify(card.running ?? [])) return
  change({ running: next })
  await flush($, true)
}

// Sub chats (0.12, 2026-12-17): who started each other session whose card doesn't say (a card from an older mod), read from the
// marker in its transcript's first prompt. Looked up once per session; one with no transcript found is tried again a minute later,
// three times in all. A relayed card has no transcript on this PC and is not looked up (its own mod says, or spawnedFrom does).
const HEAD_BYTES = 262_144
const PARENT_RETRY_MS = 60_000
const parentSeen: Record<string, { ref?: ParentRef; at: number; tries: number }> = {}
let parents: Record<string, ParentRef | undefined> = {}
let projectDirs: string[] | null = null
async function transcriptHead($: EngineInterface, session: string, cwd: string, isFirst: boolean): Promise<string> {
  if (!home) return ''
  const root = `${home}/.claude/projects`
  const near = await $.fs.read(`${root}/${projectDirOf(cwd)}/${session}.jsonl`, { length: HEAD_BYTES }).catch(() => '')
  if (near || !isFirst) return near
  projectDirs ??= (await $.fs.list(root).catch(() => [])).filter(f => f.kind === 'dir').map(f => `${root}/${f.name}`)
  for (const d of projectDirs) {
    const t = await $.fs.read(`${d}/${session}.jsonl`, { length: HEAD_BYTES }).catch(() => '')
    if (t) return t
  }
  return ''
}
async function findParents($: EngineInterface, list: BoardCard[], now: number) {
  for (const c of list) {
    if (c.staff || c.parent || c.host || c.scheduledTask) continue
    const seen = parentSeen[c.session]
    if (seen && (seen.ref || seen.tries >= 3 || now - seen.at < PARENT_RETRY_MS)) continue
    const head = await transcriptHead($, c.session, c.cwd, !seen).catch(() => '')
    parentSeen[c.session] = { ref: head ? transcriptParent(head) : undefined, at: now, tries: head ? 3 : (seen?.tries ?? 0) + 1 }
  }
  parents = Object.fromEntries(list.map(c => [c.session, parentSeen[c.session]?.ref]).filter(([, r]) => r))
}

// /staff-demo: pretend agents on this card until then (0 = none).
let demoUntil = 0
let demo: BoardAgent[] = []
const agentModel: Record<string, { model?: string; effort?: string }> = {}

// The terminal sprites the band last drew, repainted in place each frame by $.ui.blit.
let bandId = ''
let sprites: { key: string; isWorking: boolean; seed: number; color: number }[] = []
let tick = 0

async function flush($: EngineInterface, force = false) {
  if (!card || !file) return
  const now = await $.clock.now()
  if (!force && !isDirty && now - lastWrite < HEARTBEAT_MS) return
  const agents: BoardAgent[] = (await $.agent.list().catch(() => []))
    .filter(a => LIVE.has(a.status))
    .map(a => ({
      id: a.id,
      label: a.name || a.type,
      job: a.description,
      type: a.type,
      status: a.status,
      activity: agentActivity[a.id],
      tool: agentTool[a.id],
      ...agentModel[a.id],
      lastAt: agentAt[a.id],
      doneAt: agentDone[a.id],
    }))
  if (demo.length) agents.push(...demo)
  // A job is a session nothing draws on (a claude -p run); the desktop app and the phone attach
  // surfaces, so their sessions count as people-facing even when the SDK started them, and a
  // session the desktop app keeps is never a job, attached or not.
  const isJob = (await $.session.surfaces()).length === 0 && !card.desktopId
  // An entry older than RUNNING_MAX_MS goes, stopped or not.
  const running = liveRunning(card.running, now)
  card = { ...card, agents, isJob, ...(running.length || card.running ? { running } : {}), updatedAt: now }
  isDirty = false
  lastWrite = now
  await update($, me, () => card)
  await $.fs.write(file, JSON.stringify(card)).catch(() => undefined)
  await pushCard($)
}

// The relay, push side: this session's card to the web relay, on every write (at most every 3 s, a heartbeat every 20 s),
// when it is a standing or named session. The Upstairs chat on PMPC-TRANEY does this (Tarl, 2026-11-13).
async function pushCard($: EngineInterface) {
  if (!relay?.push || !card || !isRelayed(card)) return
  await $.http
    .fetch(relay.url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Relay-Key': relay.key }, body: JSON.stringify({ ...card, host: relay.host ?? '' }) })
    .catch(() => undefined)
}

// The relay, pull side: the other PCs' cards into this PC's folder, where the band and ClaudeDash read them as any card.
// A card the relay stops sending goes stale here as it would there (fromRelay), and readOthers drops it.
async function pullCards($: EngineInterface, now: number) {
  if (!relay?.pull || !dir) return
  const last = (await $.fs.list(dir).catch(() => [])).find(f => f.name === '.relay-pull')?.mtimeMs ?? 0
  if (now - last < PULL_MS) return
  await $.fs.write(`${dir}/.relay-pull`, String(now)).catch(() => undefined)
  const r = await $.http.fetch(relay.url, { headers: { 'X-Relay-Key': relay.key } }).catch(() => null)
  if (!r?.ok) return
  let cards: (BoardCard & { ageMs?: number })[] = []
  try {
    cards = (JSON.parse(r.text) as { cards?: (BoardCard & { ageMs?: number })[] }).cards ?? []
  } catch {
    return
  }
  for (const c of cards) {
    if (!c || typeof c.session !== 'string' || !/^[\w-]{8,80}$/.test(c.session) || c.session === card?.session || !isRelayed(c)) continue
    await $.fs.write(`${dir}/${c.session}.json`, JSON.stringify(fromRelay(c, now))).catch(() => undefined)
  }
}

async function readOthers($: EngineInterface) {
  if (!dir) return
  const now = await $.clock.now()
  await pullCards($, now)
  const entries = await $.fs.list(dir).catch(() => [])
  const fresh = entries.filter(f => f.kind === 'file' && f.name.endsWith('.json') && now - f.mtimeMs < 120_000)
  const cards: BoardCard[] = []
  for (const f of fresh) {
    try {
      cards.push(JSON.parse(await $.fs.read(`${dir}/${f.name}`)) as BoardCard)
    } catch {
      // A card mid-write or gone: skip it this round.
    }
  }
  const list = liveCards(cards, now, card?.session)
  await findParents($, list, now)
  // Redraw only on a real change: each redraw restarts the SVG characters' animation.
  const sig = signature(list, now) + JSON.stringify(parents)
  if (sig === lastRead) return
  lastRead = sig
  await update($, others, () => list)
  // The status line names the others: this session's own card stays out of it, as before.
  $.ui.status(summary(rollup(list, parents)))
}

// This session's own starter (0.12), when it is a working session: from the marker in its first prompt, read off the transcript
// when the mod starts mid-session (a reload), or from the prompt itself as it arrives (turn.start).
async function ownParent($: EngineInterface) {
  if (!card || card.staff || card.parent) return
  const path = (await $.session.info().catch(() => null))?.transcriptPath
  const head = path ? await $.fs.read(path, { length: HEAD_BYTES }).catch(() => '') : ''
  const ref = head ? transcriptParent(head) : undefined
  if (ref) change({ parent: ref.name, ...(ref.id ? { parentId: ref.id } : {}) })
}

const dirs = async ($: EngineInterface, path: string) =>
  (await $.fs.list(path).catch(() => [])).filter(f => f.kind === 'dir').map(f => `${path}/${f.name}`)

// The staff name be.js recorded for this session in ~/.claude/session-owners.json, '' when none.
async function readOwner($: EngineInterface) {
  if (!card || staffFromEnv || !home) return
  const name = ownerOf(await $.fs.read(`${home}/.claude/session-owners.json`).catch(() => ''), card.session)
  if (!name || name === staffName) return
  staffName = name
  change({ name, staff: true })
}

// Where the desktop app keeps this session's record (claude-code-sessions/<account>/<org>/local_*.json):
// since the 2026-10-22 app update under LOCALAPPDATA/Claude-Data/<package>/, before that under the MSIX
// package's LocalCache or the plain install's APPDATA/Claude; '' when it keeps none (a terminal session).
async function findMeta($: EngineInterface, session: string): Promise<string> {
  const slash = (p: string | undefined) => (p ?? '').replace(/\\/g, '/')
  const local = slash(await $.env.get('LOCALAPPDATA'))
  const roaming = slash(await $.env.get('APPDATA'))
  const roots: string[] = []
  if (local) {
    for (const pkg of await dirs($, `${local}/Claude-Data`)) roots.push(`${pkg}/claude-code-sessions`)
    for (const pkg of await dirs($, `${local}/Packages`)) {
      if (/\/Claude_[^/]*$/.test(pkg)) roots.push(`${pkg}/LocalCache/Roaming/Claude/claude-code-sessions`)
    }
  }
  if (roaming) roots.push(`${roaming}/Claude/claude-code-sessions`)
  for (const root of roots) {
    for (const account of await dirs($, root)) {
      for (const org of await dirs($, account)) {
        for (const f of await $.fs.list(org).catch(() => [])) {
          if (f.kind !== 'file' || !/^local_.*\.json$/.test(f.name)) continue
          const path = `${org}/${f.name}`
          if (desktopMeta(await $.fs.read(path).catch(() => ''), session)) return path
        }
      }
    }
  }
  return ''
}

// The desktop app's title, parent and effort for this session, kept current (a rename shows).
async function readMeta($: EngineInterface) {
  if (!card) return
  await readOwner($)
  if (!metaPath) {
    if (metaScans >= META_SCANS) return
    metaScans += 1
    metaPath = await findMeta($, card.session)
    if (!metaPath) return
  }
  const meta = desktopMeta(await $.fs.read(metaPath).catch(() => ''), card.session)
  if (!meta) {
    metaPath = ''
    return
  }
  const patch: Partial<BoardCard> = {
    desktopId: meta.desktopId,
    spawnedFrom: meta.spawnedFrom,
    isNamed: meta.isNamed,
    name: staffName || meta.title || card.name,
    effort: card.effort ?? meta.effort,
    focusedAt: meta.focusedAt,
    scheduledTask: meta.scheduledTask,
  }
  if (Object.entries(patch).some(([k, v]) => card![k as keyof BoardCard] !== v)) change(patch)
}

async function animate($: EngineInterface) {
  if (!bandId || sprites.length === 0) return
  tick += 1
  for (const s of sprites) {
    // Idle sprites only change on a blink tick and the one after it.
    const frame = frameFor(s.isWorking, tick, s.seed)
    if (!s.isWorking && frame === frameFor(false, tick - 1, s.seed)) continue
    const res = await $.ui.blit({ requestId: bandId, key: s.key, cells: cells(frame, s.color) }).catch(() => ({ deny: 'failed' }))
    if (res.deny) {
      sprites = []
      return
    }
  }
}

// While /staff-demo runs: new random work for the pretend agents every second, written at once so
// every band sees it; then they go.
async function demoTick($: EngineInterface) {
  if (!demoUntil) return
  const now = await $.clock.now()
  if (now >= demoUntil) {
    demoUntil = 0
    demo = []
  } else demo = demoAgents()
  isDirty = true
  await flush($, true)
}

const change = (patch: Partial<BoardCard>) => {
  if (!card) return
  card = { ...card, ...patch }
  isDirty = true
}

const NOT_WAITING = { waitingOn: undefined, waitingTool: undefined, waitingSince: undefined, question: undefined } as const

// Marks the card as stopped on the person, and tells the other boards now rather than at the next flush.
async function waitOn($: EngineInterface, kind: 'permission' | 'question', tool?: string, question?: string) {
  if (!card || card.status !== 'working') return
  change({ waitingOn: kind, waitingTool: tool, question: question?.slice(0, 200), waitingSince: await $.clock.now() })
  await flush($, true)
}

// A tool call that put work in the background (a Bash or PowerShell run_in_background, a Monitor): when, and by which agent.
// A TaskStop takes its task off the card at once. Never breaks the call it rides on.
async function noteBackground($: EngineInterface, e: Record<string, unknown>, r: { result?: Record<string, unknown> } | undefined) {
  try {
    const tool = String(e.tool)
    const res = r?.result
    if (!res) return
    const id = tool === 'Monitor' ? res.taskId : tool === 'Bash' || tool === 'PowerShell' ? res.backgroundTaskId : undefined
    if (typeof id === 'string' && id && !taskStart[id]) {
      taskStart[id] = { at: await $.clock.now(), ...(typeof e.agentId === 'string' ? { agentId: e.agentId } : {}) }
    }
    if (tool === 'TaskStop' && card?.running) {
      const gone = String(res.task_id ?? e.task_id ?? e.shell_id ?? '')
      if (card.running.some(x => x.id === gone)) change({ running: card.running.filter(x => x.id !== gone) })
    }
  } catch {
    // no note
  }
}

const seedOf = (id: string) => [...id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 997, 0)

// Ultracode is a word in the prompt (or the reminder that says it is on), not an effort level.
const REMINDERS = /<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder\s*>/g
const isUltra = (text: string) =>
  /\bultracode\b/i.test(text.replace(REMINDERS, '')) || /\bultracode is on\b/i.test(text)

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    home = ((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '').replace(/\\/g, '/')
    staffName = (await $.env.get('CLAUDE_STAFF')) ?? ''
    staffFromEnv = !!staffName
    const task = await $.env.get('CLAUDE_TASK')
    const session = await $.session.id()
    if (!staffName) staffName = ownerOf(await $.fs.read(`${home}/.claude/session-owners.json`).catch(() => ''), session)
    const now = await $.clock.now()
    dir = `${home}/.claude/staff-board`
    file = `${dir}/${session}.json`
    relay = parseRelay(await $.fs.read(`${home}/.claude/staff-board-relay.json`).catch(() => ''))
    card = {
      session,
      name: staffName || task || `Session ${session.slice(0, 4)}`,
      isJob: e.surface === null,
      staff: !!staffName,
      model: await $.session.model(),
      cwd: e.cwd,
      status: 'idle',
      agents: [],
      startedAt: now,
      updatedAt: now,
    }
    // A reload starts the card over; keep whether its last reply has been seen.
    try {
      const was = JSON.parse(await $.fs.read(file)) as BoardCard
      if (was.session === session) {
        card = { ...card, repliedAt: was.repliedAt, promptedAt: was.promptedAt, reply: was.reply, task: was.task, running: was.running, parent: was.parent, parentId: was.parentId }
        // ...and when each agent last did something, so a reload does not restart a waiting agent's clock.
        for (const a of was.agents ?? []) {
          if (a.lastAt && !agentAt[a.id]) agentAt[a.id] = a.lastAt
          if (a.doneAt && !agentDone[a.id]) agentDone[a.id] = a.doneAt
        }
      }
    } catch {
      // No card yet: a new session.
    }
    await readMeta($)
    await ownParent($)
    await flush($, true)

    $.clock.every(FLUSH_MS, () => void flush($))
    $.clock.every(META_MS, () => void readMeta($))
    $.clock.every(META_MS, () => void readManual($))
    // Every session reads and draws the board: one started by the desktop app or the SDK is not
    // interactive yet still has a person watching. A -p job reads a folder every 5 s and draws nothing.
    await $.command.register({ name: 'staff', description: 'List every session on this PC and the agents each is running' })
    await $.command.register({ name: 'staff-demo', description: 'Put five pretend agents on the band for ten seconds (nothing runs)' })
    $.clock.every(DEMO_TICK_MS, () => void demoTick($))
    void readOthers($)
    $.clock.every(READ_MS, () => void readOthers($))
    $.clock.every(FRAME_MS, () => void animate($))
    return result
  })

  on('turn.start', async ($, e, next) => {
    isUltraTurn = isUltra(e.text)
    const now = await $.clock.now()
    // A working session's first prompt names who started it (0.12): only the first one, and never on a staff chat.
    const isFirst = !!card && !card.promptedAt && !card.staff && !card.parent
    change({ status: 'working', task: taskOf(e.text), activity: 'thinking', since: now, ...NOT_WAITING, ...(isPrompt(e.text) ? { promptedAt: now } : {}) })
    const p = isFirst ? parentFromMarker(e.text) : undefined
    if (p) change({ parent: p.name, ...(p.id ? { parentId: p.id } : {}) })
    return next(e)
  })

  // Each model request names the model and effort it runs on, the main loop's and each agent's.
  on('turn.step', async function* ($, e, next) {
    const effort = typeof e.effort === 'string' ? e.effort : undefined
    if (e.agentId) {
      await stamp($, e.agentId)
      const was = agentModel[e.agentId]
      if (was?.model !== e.model || was?.effort !== effort) {
        agentModel[e.agentId] = { model: e.model, effort }
        isDirty = true
      }
    } else {
      const shown = isUltraTurn ? 'ultracode' : effort
      if (card && (card.model !== e.model || card.effort !== shown)) change({ model: e.model, effort: shown })
    }
    return yield* next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId) {
      delete agentActivity[e.agentId]
      delete agentTool[e.agentId]
      delete agentModel[e.agentId]
      await stamp($, e.agentId, true)
    } else {
      const reply = replyOf(e.answer ?? '')
      change({ status: 'idle', activity: undefined, since: undefined, ...NOT_WAITING, repliedAt: await $.clock.now(), ...(reply ? { reply } : {}) })
    }
    isDirty = true
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    const what = describe(tool, e as unknown as Record<string, unknown>)
    if (e.agentId) {
      agentActivity[e.agentId] = what
      agentTool[e.agentId] = tool
      await stamp($, e.agentId)
      isDirty = true
    } else change({ activity: what })
    // A question waits on the person from the start; a permission prompt says so itself (below).
    const isQuestion = !e.agentId && tool === 'AskUserQuestion'
    if (isQuestion) await waitOn($, 'question', undefined, (e as unknown as { questions?: { question?: string }[] }).questions?.[0]?.question)
    try {
      const r = await next(e)
      await noteBackground($, e as unknown as Record<string, unknown>, r as unknown as { result?: Record<string, unknown> })
      return r
    } finally {
      // The call came back: for an agent that is the last thing it did.
      if (e.agentId) await stamp($, e.agentId)
      // Answered, allowed or refused: the call this wait was for has gone on.
      if (card?.waitingOn && (isQuestion || card.waitingTool === tool)) change(NOT_WAITING)
    }
  })

  // Running work (0.11): the main loop's turn ended, or an agent's. Each lists the session's background work still in flight.
  on('classic.Stop', async ($, e, next) => {
    await noteStop($, (e as unknown as { background_tasks?: BackgroundTask[] }).background_tasks)
    return next(e)
  }).catch(($, e, next) => next(e))
  on('classic.SubagentStop', async ($, e, next) => {
    await noteStop($, (e as unknown as { background_tasks?: BackgroundTask[] }).background_tasks, e.agent_id)
    return next(e)
  }).catch(($, e, next) => next(e))

  // A permission dialog is opening (for the main loop or one of its agents). Its answer arrives
  // as the tool call going on or being refused.
  on('classic.PermissionRequest', async ($, e, next) => {
    await waitOn($, 'permission', e.tool_name)
    return next(e)
  }).catch(($, e, next) => next(e))
  // The terminal's own "needs your permission" notice, in case the dialog's hook doesn't run there.
  on('classic.Notification', async ($, e, next) => {
    if (e.notification_type === 'permission_prompt' && !card?.waitingOn) await waitOn($, 'permission')
    return next(e)
  }).catch(($, e, next) => next(e))

  on('session.end', async ($, e, next) => {
    change({ status: 'ended' })
    await flush($, true)
    return next(e)
  })

  // The text form, for the phone (Remote Control draws no band). It lists every session.
  on('command.run', { command: 'staff' }, async $ => {
    await flush($, true)
    await readOthers($)
    return { text: asText(await read($, me), await read($, others), await $.clock.now(), parents) }
  })

  // Five pretend agents after this session's tile for ten seconds, so the small figures can be seen
  // without spending real agent time (Tarl, 2026-10-10). Every band on the PC shows them too.
  on('command.run', { command: 'staff-demo' }, async $ => {
    demoUntil = (await $.clock.now()) + DEMO_MS
    demo = demoAgents()
    await flush($, true)
    return { text: 'Five pretend agents are on the band for the next ten seconds. Nothing is running.' }
  })

  // The band: whatever the plugins beneath drew, then a row of tiles, one per character.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const result = await next(e)
    const below = beneath(result)
    const self = await read($, me)
    const everyone = await read($, others)
    const all = [...(self ? [self] : []), ...everyone]
    // Only the staff get tiles (0.12): every other session is a sub chat, counted on its starter's tile, its agents after that tile.
    const { rows, other } = rollup(all, parents)
    const now = await $.clock.now()
    const { Box, Text } = $.ui.resolve(e)
    const cols = e.props.bodyColumns

    type Tile = {
      key: string
      name: string
      model?: string
      effort?: string
      isWorking: boolean
      state: string
      work: string
      about: string
      bubble?: Bubble
      // An agent: the small figure over one word.
      isSmall?: boolean
      // A staff tile's marker, right-aligned on its name row: "Sub chats 3" (0.12).
      mark?: string
    }
    // `c` is the session running the agent; `row`, when it differs, the staff member whose tile it stands after (0.12: a sub chat's).
    const agentTile = (a: BoardAgent, c: BoardCard, row?: BoardCard): Tile => ({
      key: `a-${a.id}`,
      name: a.label,
      model: a.model ?? c.model,
      effort: a.effort,
      isWorking: WORKING.has(a.status),
      state: '',
      // Its turn ended with work still running in the background (0.11): "running", never "waiting".
      work: !WORKING.has(a.status) && liveRunning(c.running, now).some(r => r.agentId === a.id) ? '⚙ running' : verbOf(a.tool, a.status),
      about: `${a.label}: ${a.job}${a.activity ? ` · ${a.activity}` : ''} (agent of ${row && row !== c ? `${row.name}, in its sub chat ${c.name}` : c.name})`,
      isSmall: true,
    })
    // A scheduled task's run, while it works: a small figure with one word, as an agent is (Tarl, 2026-11-03).
    const runTiles = scheduledRuns(everyone).flatMap(c => [
      {
        key: `r-${c.session}`,
        name: c.name,
        model: c.model,
        effort: c.effort,
        isWorking: true,
        state: '',
        work: runWord(c.name),
        about: `${c.name} (scheduled task)${c.activity ? ` · ${c.activity}` : ''}`,
        isSmall: true,
      },
      ...c.agents.map(a => agentTile(a, c)),
    ])
    const tiles: Tile[] = rows.flatMap(({ card: c, subs }) => {
      const isWorking = c.status === 'working'
      // Never on this session's own tile.
      const bubble = c === self ? undefined : bubbleOf(c, now, all)
      // Its own background work and its sub chats' (0.12), each sub chat's line named in the hover.
      const runs = [c, ...subs].flatMap(s => liveRunning(s.running, now))
      const subRuns = subs.map(s => (runningLine(s.running, now) ? `${s.name}: ${runningLine(s.running, now)}` : '')).filter(Boolean)
      const head: Tile = {
        key: `s-${c.session}`,
        name: c === self ? `${c.name} (here)` : c.name,
        model: c.model,
        effort: c.effort,
        isWorking,
        // Idle with background work in flight (0.11): the gear and how many, the line itself in the hover.
        state: isWorking ? ago(c.since, now) || 'working' : runs.length ? `⚙ ${runs.length} running` : 'idle',
        work: !isWorking
          ? idleLine(c)
          : c.waitingOn === 'permission'
            ? 'waiting on permission'
            : c.waitingOn === 'question'
              ? c.question ? `asks: ${c.question}` : 'asking you a question'
              : c.activity && c.activity !== 'thinking'
                ? c.activity
                : c.task ?? 'thinking',
        about: [
          isWorking ? c.task ?? '' : idleLine(c),
          runningLine(c.running, now),
          ...subRuns,
          subs.length ? `${subChatsMark(subs.length)}:\n${subs.map(s => `· ${subLine(s)}${s === self ? ' (here)' : ''}`).join('\n')}` : '',
        ].filter(Boolean).join('\n'),
        bubble,
        mark: subChatsMark(subs.length),
      }
      return [head, ...c.agents.map(a => agentTile(a, c)), ...subs.flatMap(s => s.agents.map(a => agentTile(a, s, c)))]
    })
    // Sub chats with no staff member found: their agents still stand on the band, and the line under it counts them.
    tiles.push(...other.flatMap(s => s.agents.map(a => agentTile(a, s))))
    tiles.push(...runTiles)
    if (tiles.length === 0 && !other.length) return result

    // The sessions share the width the agents' small tiles leave.
    const heads = tiles.filter(t => !t.isSmall).length
    const roomLeft = Math.max(TILE_MIN, cols - tiles.filter(t => t.isSmall).length * (AGENT_W + TILE_GAP))
    const perRow = Math.max(1, Math.floor((roomLeft + TILE_GAP) / (TILE_MIN + TILE_GAP)))
    const across = Math.max(1, Math.min(heads, perRow))
    const tileW = Math.max(TILE_MIN, Math.min(TILE_MAX, Math.floor((roomLeft + TILE_GAP) / across) - TILE_GAP))
    const drawn: typeof sprites = []

    const sprite = (t: Tile) => {
      const seed = seedOf(t.key)
      if (e.surface === 'terminal') {
        const { Raster } = $.ui.resolve(e as typeof e & { surface: 'terminal' })
        const color = t.isWorking ? modelColor(t.model) : dimmed(modelColor(t.model))
        drawn.push({ key: t.key, isWorking: t.isWorking, seed, color })
        return <Raster key={t.key} columns={SPRITE_COLUMNS} rows={SPRITE_ROWS} cells={cells(frameFor(t.isWorking, tick, seed), color)} />
      }
      const { Svg } = $.ui.resolve(e as typeof e & { surface: 'desktop' })
      const label = `${t.name} · ${modelName(t.model)} · ${t.effort ?? 'effort unknown'}${t.about ? `\n${t.about}` : ''}`
      return (
        <Svg
          source={svgClawd({ model: t.model, effort: t.effort, isWorking: t.isWorking, seed, title: t.bubble ? `${label}\n${BUBBLE_TITLE[t.bubble.kind]}` : label, bubble: t.bubble?.kind, isFaded: t.bubble?.isFaded, isSmall: t.isSmall })}
          alt={label}
          width={t.isSmall ? SMALL_W : SVG_W}
          height={t.isSmall ? SMALL_H : SVG_H}
          isInteractive
        />
      )
    }

    const nameRow = (t: Tile) => {
      const color = hex(t.isWorking ? modelColor(t.model) : dimmed(modelColor(t.model)))
      return (
        <Box flexDirection="row" columnGap={1} overflow="hidden" flexGrow={1}>
          {t.bubble && e.surface === 'terminal' ? (
            <Text bold color={TERMINAL_MARK[t.bubble.kind].color} dimColor={t.bubble.isFaded}>
              {TERMINAL_MARK[t.bubble.kind].text}
            </Text>
          ) : null}
          <Text bold color={color} wrap="truncate">{t.name}</Text>
          {t.state ? <Text dimColor wrap="truncate">{t.state}</Text> : null}
          {t.mark ? <Box flexGrow={1} /> : null}
          {t.mark ? (
            <Box flexShrink={0}>
              <Text color={SUB_MARK}>{t.mark}</Text>
            </Box>
          ) : null}
        </Box>
      )
    }

    // An agent: the small figure with its word, beside it in the terminal, beneath it elsewhere.
    const small = (t: Tile) =>
      e.surface === 'terminal' ? (
        <Box key={t.key} flexDirection="row" width={SPRITE_COLUMNS + 1 + AGENT_W} height={SPRITE_ROWS} columnGap={1} flexShrink={0}>
          {sprite(t)}
          <Text dimColor={!t.isWorking} wrap="truncate">{t.work}</Text>
        </Box>
      ) : (
        <Box key={t.key} flexDirection="column" width={AGENT_W} flexShrink={0} overflow="hidden" alignItems="center">
          {sprite(t)}
          <Text dimColor={!t.isWorking} wrap="truncate">{t.work}</Text>
        </Box>
      )

    // Terminal: the 2-row character beside its name and work. Elsewhere: character and name on
    // top, the work beneath.
    const tile = (t: Tile) =>
      t.isSmall ? small(t) : e.surface === 'terminal' ? (
        <Box key={t.key} flexDirection="row" width={tileW} height={SPRITE_ROWS} columnGap={1} flexShrink={0}>
          {sprite(t)}
          <Box flexDirection="column" width={tileW - SPRITE_COLUMNS - 1} overflow="hidden">
            {nameRow(t)}
            <Text dimColor={!t.isWorking} wrap="truncate">{t.work}</Text>
          </Box>
        </Box>
      ) : (
        <Box key={t.key} flexDirection="column" width={tileW} flexShrink={0} overflow="hidden">
          <Box flexDirection="row" columnGap={1} alignItems="center" width={tileW}>
            {sprite(t)}
            {nameRow(t)}
          </Box>
          <Text dimColor={!t.isWorking} wrap="truncate">{t.work}</Text>
        </Box>
      )

    bandId = e.requestId
    const board = (
      <Box flexDirection="row" flexWrap="wrap" width={cols} columnGap={TILE_GAP} rowGap={1}>
        {tiles.map(tile)}
      </Box>
    )
    // The sub chats no staff member claimed, one muted line (0.12), their names in the hover where the surface has one.
    const otherLine = other.length ? (
      <Text dimColor wrap="truncate">{`Other sub chats ${other.length}: ${other.map(subLine).join(' · ')}`}</Text>
    ) : null
    // The drawing above filled `drawn` (terminal only); keep it for the frame timer.
    sprites = drawn
    return (
      <Box flexDirection="column" width={cols} rowGap={1}>
        {below}
        {board}
        {otherLine}
      </Box>
    )
  })
}
