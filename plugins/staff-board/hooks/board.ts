import type { BoardAgent, BoardCard, BoardRunning } from '../types'

// A card older than this is a session that closed without saying so (a crash, a reboot).
export const STALE_MS = 90_000

const clip = (s: string, n: number) => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? `${one.slice(0, n - 1)}…` : one
}

const base = (p: unknown) => (typeof p === 'string' ? p.split(/[\\/]/).filter(Boolean).pop() ?? p : '')

// What a tool call is doing, in a few words: "Edit register.tsx", "Bash: git push".
export function describe(tool: string, input: Record<string, unknown>): string {
  const str = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '')
  switch (tool) {
    case 'Bash':
    case 'PowerShell':
      return `${tool}: ${clip(str('description') || str('command'), 60)}`
    case 'Read':
    case 'Edit':
    case 'Write':
    case 'NotebookEdit':
      return `${tool} ${base(str('file_path') || str('notebook_path'))}`
    case 'Grep':
    case 'Glob':
      return `${tool} ${clip(str('pattern'), 40)}`
    case 'Agent':
      return `starting agent: ${clip(str('description'), 50)}`
    case 'WebFetch':
      return `WebFetch ${clip(str('url').replace(/^https?:\/\//, ''), 50)}`
    case 'WebSearch':
      return `WebSearch ${clip(str('query'), 50)}`
    case 'Skill':
      return `skill ${str('skill')}`
    default: {
      const mcp = tool.match(/^mcp__(.+?)__(.+)$/)
      return mcp ? `${mcp[1]}: ${mcp[2]}` : tool
    }
  }
}

// One word for what an agent is doing (Tarl, 2026-10-10: agents are small figures with a word, not a
// line): the tool's verb while it runs one, else its state.
export function verbOf(tool: string | undefined, status: string): string {
  if (status === 'pending') return 'starting'
  if (status !== 'running') return status
  switch (tool) {
    case undefined:
    case '':
      return 'thinking'
    case 'Bash':
    case 'PowerShell':
      return 'bash'
    case 'Read':
      return 'reading'
    case 'Edit':
    case 'Write':
    case 'NotebookEdit':
      return 'writing'
    case 'Grep':
    case 'Glob':
      return 'searching'
    case 'WebFetch':
    case 'WebSearch':
      return 'browsing'
    case 'Agent':
      return 'delegating'
    case 'Skill':
      return 'skill'
    case 'TodoWrite':
      return 'planning'
    case 'AskUserQuestion':
      return 'asking'
    default: {
      const mcp = tool.match(/^mcp__(.+?)__/)
      return (mcp ? mcp[1]! : tool).toLowerCase().slice(0, 10)
    }
  }
}

// How long an agent that is not working has been quiet, from the stamps on its card (0.10): since its turn ended (done),
// or since the last thing it did (quiet in the middle of a turn). Undefined while it works or when the card has no stamps
// (an older version of the mod, or a reload since the agent last did anything).
export function quietOf(a: Pick<BoardAgent, 'status' | 'lastAt' | 'doneAt'>): { since: number; isDone: boolean } | undefined {
  if (a.status === 'running' || a.status === 'pending') return undefined
  if (a.doneAt && a.doneAt >= (a.lastAt ?? 0)) return { since: a.doneAt, isDone: true }
  return a.lastAt ? { since: a.lastAt, isDone: false } : undefined
}

// Pretend agents for the band demo (/staff-demo, and ClaudeDash's "Demo agents" button; Tarl, 2026-10-10:
// see the small figures without spending real agent time). Five of them, each on a random tool, model
// and effort. The tool and state are re-rolled on every call so the words change; the model and effort
// stay fixed per figure, as a real agent's do, so the colour and glow mean the same as everywhere else.
export const DEMO_MS = 10_000
const DEMO_NAMES = ['Explore', 'Plan', 'general-purpose', 'Scully', 'Quinn']
const DEMO_TOOLS: (string | undefined)[] = ['Bash', 'Read', 'Edit', 'Write', 'Grep', 'WebFetch', 'Agent', 'mcp__clickup__get_task', undefined]
const DEMO_MODELS = ['claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']
const DEMO_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)] as T
export function demoAgents(): BoardAgent[] {
  return DEMO_NAMES.map((label, i) => {
    const tool = pick(DEMO_TOOLS)
    return {
      id: `demo-${i}`,
      label,
      job: 'pretend work for the band demo',
      type: 'demo',
      status: Math.random() < 0.12 ? 'waiting' : 'running',
      tool,
      activity: tool ? describe(tool, { file_path: 'demo.ts', pattern: 'demo', description: 'pretend', url: 'https://example.com', query: 'demo', command: 'echo' }) : undefined,
      model: DEMO_MODELS[i % DEMO_MODELS.length],
      effort: DEMO_EFFORTS[i % DEMO_EFFORTS.length],
    }
  })
}

// The first line of a prompt, as the task a session is on. Desktop-app sessions put
// <system-reminder>…</system-reminder> blocks in front of what the person typed, and the text
// itself may sit inside a <tag>…</tag> wrapper; the reminders are not the job, so they go whole,
// then any line that is only a tag. The raw text stands in when nothing else is left.
const firstLine = (s: string) => s.split('\n').find(l => l.trim()) ?? ''
export const taskOf = (text: string) => {
  const bare = text
    .replace(/<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder\s*>/g, '')
    .replace(/^[ \t]*<\/?[a-zA-Z][\w-]*\b[^>]*>[ \t]*$/gm, '')
  return clip(firstLine(bare) || firstLine(text), 100)
}

// The first line of a reply worth reading on a tile: past code fences, table rules and blank lines,
// with the markdown marks taken off.
export const replyOf = (answer: string) => {
  let isCode = false
  const line = answer
    .split(/\r?\n/)
    .filter(l => (/^\s*```/.test(l) ? ((isCode = !isCode), false) : !isCode && !/^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(l)))
    .map(l => l.replace(/^\s*(#+|[-*>]|\d+\.)\s+/, '').replace(/[*_`]+/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim())
    .find(l => /[A-Za-z0-9]/.test(l))
  return line ? clip(line, 100) : undefined
}

// Beneath an idle tile: its last reply while that's newer than the person's last message (Tarl,
// 2026-10-07), otherwise that message.
export const idleLine = (c: Pick<BoardCard, 'task' | 'reply' | 'repliedAt' | 'promptedAt'>) =>
  c.reply && (c.repliedAt ?? 0) > (c.promptedAt ?? 0) ? `replied: ${c.reply}` : c.task ? `last: ${c.task}` : 'no task yet'

// What the plugins beneath drew in the band, or nothing. The engine draws nothing of its own
// there, and its placeholder (type 'engine'), embedded in a tree, makes the desktop app drop
// the whole band; so the innermost mod leaves it out.
export const beneath = <T extends { type: string }>(drawn: T): T | null => (drawn.type === 'engine' ? null : drawn)

// Cards read from the folder, newest kept per session, live ones only; standing sessions
// (Claude, Aesop) first by name, then background jobs, newest first.
export function liveCards(cards: BoardCard[], now: number, own?: string): BoardCard[] {
  return cards
    .filter(c => c && c.session !== own && c.status !== 'ended' && now - c.updatedAt < STALE_MS)
    .sort((a, b) =>
      a.isJob !== b.isJob ? (a.isJob ? 1 : -1) : a.isJob ? b.startedAt - a.startedAt : a.name.localeCompare(b.name),
    )
}

export const ago = (from: number | undefined, now: number) => {
  if (!from) return ''
  const m = Math.floor((now - from) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

// The status line: the others at a glance, "Aesop working · 1 agent | 2 jobs".
export function summary(others: BoardCard[]): string | undefined {
  const standing = others.filter(c => !c.isJob)
  const jobs = others.filter(c => c.isJob)
  const parts = standing.map(c => {
    const n = c.agents.length
    return `${c.name} ${c.status}${n ? ` · ${n} agent${n > 1 ? 's' : ''}` : ''}`
  })
  if (jobs.length) parts.push(`${jobs.length} job${jobs.length > 1 ? 's' : ''}`)
  return parts.length ? parts.join(' | ') : undefined
}

// The board as plain text, for the /staff command's row (what the phone shows).
export function asText(me: BoardCard | null, others: BoardCard[], now: number): string {
  const lines: string[] = []
  const card = (c: BoardCard, isMe: boolean) => {
    const head = `${c.status === 'working' ? '●' : '○'} **${c.name}**${isMe ? ' (this session)' : ''}${c.isJob || c.scheduledTask ? ' (job)' : ''}: ${c.status}${c.status === 'working' && c.since ? ` ${ago(c.since, now)}` : ''}`
    lines.push(head)
    if (c.task) lines.push(`  - on: ${c.task}`)
    if (c.status === 'working' && c.activity) lines.push(`  - now: ${c.activity}`)
    for (const a of c.agents) lines.push(`  - agent ${a.label}: ${a.job || a.type} (${a.status}${a.activity ? `, ${a.activity}` : ''})`)
    const run = runningLine(c.running, now)
    if (run) lines.push(`  - ${run}`)
  }
  if (me) card(me, true)
  for (const c of others) card(c, false)
  if (!others.length) lines.push('No other sessions are running.')
  return lines.join('\n')
}

// The sessions the band shows: the standing staff (Claude, Aesop), any desktop session the person
// named, this one, and every session spawned from one of those, however deep. Unnamed one-off
// sessions and background jobs stay off the band (/staff still lists them). A scheduled task's run is
// never a tile, even with the title its task gave it (see scheduledRuns).
export function roster(others: BoardCard[], me: BoardCard | null): BoardCard[] {
  const kept = others.filter(c => !c.scheduledTask && ((c.staff && !c.isJob) || c.isNamed))
  const anchors = new Set([me, ...kept].map(c => c?.desktopId).filter(Boolean))
  for (let grew = true; grew; ) {
    grew = false
    for (const c of others) {
      if (kept.includes(c) || c.scheduledTask || !c.spawnedFrom || !anchors.has(c.spawnedFrom)) continue
      kept.push(c)
      if (c.desktopId) anchors.add(c.desktopId)
      grew = true
    }
  }
  const rank = (c: BoardCard) => (c.staff ? 0 : c.isNamed ? 1 : 2)
  return kept.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

// Runs of the desktop app's scheduled tasks (the half-hourly Remote Control check) are drawn the way
// agents are, a small figure with one word, while they work; when the run finishes it leaves, as a
// finished agent does (Tarl, 2026-11-03). Oldest first, so the figures keep their order.
export const scheduledRuns = (others: BoardCard[]): BoardCard[] =>
  others.filter(c => c.scheduledTask && c.status === 'working').sort((a, b) => a.startedAt - b.startedAt)

// A scheduled run's one word, from its title: the last word before any "(…)", so "Remote Control check
// (Claude + Aesop)" is "check".
export function runWord(title: string | undefined): string {
  const words = (title ?? '').replace(/\([^)]*\)/g, ' ').match(/[A-Za-z][\w'-]*/g)
  return words ? words[words.length - 1]!.toLowerCase().slice(0, 10) : 'job'
}

// The staff name recorded for a session in ~/.claude/session-owners.json ({ sessions: { <id>: { name } } },
// written by be.js when a session takes on a staff member), '' when the file or the entry is missing.
export function ownerOf(json: string, session: string): string {
  try {
    const j = JSON.parse(json) as { sessions?: Record<string, { name?: string }> }
    return j.sessions?.[session]?.name?.trim() || ''
  } catch {
    return ''
  }
}

// What the desktop app keeps about one of its sessions (claude-code-sessions/…/local_*.json),
// as far as the board needs it; null when the file is someone else's or unreadable.
export type DesktopMeta = { desktopId: string; title?: string; isNamed: boolean; spawnedFrom?: string; effort?: string; focusedAt?: number; scheduledTask?: string }
export function desktopMeta(text: string, session: string): DesktopMeta | null {
  try {
    const j = JSON.parse(text) as {
      sessionId?: string
      cliSessionId?: string
      title?: string
      titleSource?: string
      effort?: string
      spawnedFrom?: { sessionId?: string }
      lastFocusedAt?: number
      scheduledTaskId?: string
    }
    if (j.cliSessionId !== session || !j.sessionId) return null
    return {
      desktopId: j.sessionId,
      title: j.title || undefined,
      // 'auto' is the app's own guess; a title set by the person or at their word ('tool') counts.
      isNamed: !!j.title && !!j.titleSource && j.titleSource !== 'auto',
      spawnedFrom: j.spawnedFrom?.sessionId,
      effort: j.effort,
      // The app stamps this when the person switches to the session, not while they stay on it.
      focusedAt: typeof j.lastFocusedAt === 'number' ? j.lastFocusedAt : undefined,
      // Set on a session one of the app's scheduled tasks started ("remote-control-buddy-check").
      scheduledTask: j.scheduledTaskId || undefined,
    }
  } catch {
    return null
  }
}

// The person's move: the session's reply is the last word, newer than their last message to it
// (Tarl, 2026-10-07). Jobs and working sessions never show it.
export const isYourTurn = (c: BoardCard) => !c.isJob && c.status === 'idle' && !!c.repliedAt && c.repliedAt > (c.promptedAt ?? 0)

// Whether the person has had this desktop session open since it replied (0.6.2, Tarl 2026-10-09: the terminal
// sessions are retired, so switching to the session counts as seeing the reply). The app stamps lastFocusedAt when
// they switch to a session, not while they stay on it, so a session counts as open from its stamp until another
// session's later stamp, or until now when none came after. A terminal session has no stamp and keeps its bubble
// until they write back; a reply read on the phone doesn't count either.
export function sawReply(c: BoardCard, all: BoardCard[]): boolean {
  // A card from another PC (the relay, 0.9): that PC's app shows its one chat all day, so its focus stamp says nothing about
  // Tarl having read the reply here; the bubble clears when he writes to it. Its stamps don't count for this PC's cards either.
  if (!c.desktopId || !c.focusedAt || !c.repliedAt || c.host) return false
  const left = all.filter(o => o.session !== c.session && !o.host && (o.focusedAt ?? 0) > c.focusedAt!).map(o => o.focusedAt!)
  return c.repliedAt < (left.length ? Math.min(...left) : Infinity)
}

// A turn the person started, not one a background task or an agent's message started.
export const isPrompt = (text: string) => !/^\s*</.test(text.replace(/<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder\s*>/g, ''))

// A bubble that has been up this long fades to half strength.
export const FADE_MS = 10 * 60_000

export type Bubble = { kind: 'permission' | 'question' | 'reply'; isFaded: boolean }

// What the session wants from the person, most urgent first: an OK at a permission prompt, an
// answer to its question, or a reply to its reply.
// `all` is every live card, this session's own included, for the focus stamps (see sawReply).
export function bubbleOf(c: BoardCard, now: number, all: BoardCard[] = []): Bubble | undefined {
  if (c.isJob) return undefined
  const at = (kind: Bubble['kind'], since: number) => ({ kind, isFaded: now - since >= FADE_MS })
  if (c.status === 'working' && c.waitingOn) return at(c.waitingOn, c.waitingSince ?? now)
  return isYourTurn(c) && !sawReply(c, all) ? at('reply', c.repliedAt!) : undefined
}

// A card's content without its heartbeat, to tell whether a re-read changed anything (a bubble
// fading counts).
export const signature = (cards: BoardCard[], now = 0) =>
  JSON.stringify(cards.map(c => ({ ...c, updatedAt: 0, faded: now ? bubbleOf(c, now)?.isFaded : undefined })))

// ---- Running work (0.11, Tarl 2026-12-14: "Yes, go with running, build it"). A session or agent that starts tests with
// run_in_background and ends its turn to wait is not done: its work runs on. The plain Stop and SubagentStop hooks list the
// session's in-flight background work (background_tasks); the card keeps it as `running`, so a board can show "⚙ running
// run-tests.ps1 · 14m" in gold instead of a grey "done". The word is "running", never "waiting" (that means waiting for your OK).
// Work started outside Claude (a detached UE build) is added by hand with bin/working.js, marked `manual`.
export type BackgroundTask = { id: string; type: string; status?: string; description?: string; command?: string; agent_type?: string; server?: string; tool?: string; name?: string }

// Shown for at most this long: an entry nobody stopped (a session that closed mid-run, a hand entry left on) goes.
export const RUNNING_MAX_MS = 12 * 3_600_000
// A card carries at most this many (the relay takes 64 KB a card).
const RUNNING_CAP = 12

// What a background task is, in a few words: a shell command's script ("run-tests.ps1"), else its description; a monitor's
// description or tool; a workflow's name.
const SCRIPT = /[\w.-]+\.(?:ps1|psm1|cmd|bat|sh|js|mjs|cjs|ts|py|exe)\b/i
export function runningWhat(t: BackgroundTask): string {
  const script = t.command?.match(SCRIPT)?.[0]
  const raw = (t.type === 'shell' ? script || t.description || t.command : t.type === 'workflow' ? t.name || t.description : t.description || t.tool || t.name) || t.type
  return clip(raw.replace(/\.\.\. \[\+\d+ chars\]$/, ''), 40)
}

// The card's running list after a Stop (or an agent's SubagentStop) reported `tasks`: the session's background work, less
// subagents (each is already a figure of its own). `known` is when each task started and which agent started it, from the
// tool call that put it in the background; failing that it keeps the time it was first seen. `agentId` is the agent whose turn
// just ended (SubagentStop): its own entries not in the list have finished, and a task nobody claimed that is new here is put
// down to it (best effort). A Stop (no agentId) speaks for the whole session, so its list replaces every reported entry.
// Hand entries (manual) are left alone.
export function runningAfter(
  was: BoardRunning[] | undefined,
  tasks: BackgroundTask[] | undefined,
  now: number,
  known: Record<string, { at: number; agentId?: string }> = {},
  agentId?: string,
): BoardRunning[] {
  const before = new Map((was ?? []).filter(r => !r.manual).map(r => [r.id, r]))
  const live = (tasks ?? []).filter(t => t && typeof t.id === 'string' && t.type !== 'subagent' && t.status !== 'completed' && t.status !== 'failed' && t.status !== 'killed')
  const ids = new Set(live.map(t => t.id))
  const out: BoardRunning[] = live.map(t => {
    const old = before.get(t.id)
    const k = known[t.id]
    const owner = k?.agentId ?? old?.agentId ?? (agentId && !old ? agentId : undefined)
    return { id: t.id, kind: t.type, what: runningWhat(t), startedAt: k?.at ?? old?.startedAt ?? now, ...(owner ? { agentId: owner } : {}) }
  })
  // An agent's stop may list only its own work: the others' entries stand until the session's next Stop.
  if (agentId) for (const r of before.values()) if (!ids.has(r.id) && r.agentId !== agentId) out.push(r)
  return [...out, ...(was ?? []).filter(r => r.manual)].slice(0, RUNNING_CAP)
}

// The entries still worth showing: younger than RUNNING_MAX_MS (a time ahead of this PC's clock counts as now).
export const liveRunning = (list: BoardRunning[] | undefined, now: number): BoardRunning[] =>
  (list ?? []).filter(r => r && now - Math.min(r.startedAt, now) < RUNNING_MAX_MS)

// One line for a tile: "⚙ running: UE build · 40m" for one, "⚙ 2 running: tests · 14m, monitor · 3m" for more.
export function runningLine(list: BoardRunning[] | undefined, now: number): string {
  const live = liveRunning(list, now)
  if (!live.length) return ''
  const one = (r: BoardRunning) => `${r.what} · ${ago(Math.min(r.startedAt, now), now).replace('just now', '<1m')}`
  return `⚙ ${live.length > 1 ? `${live.length} ` : ''}running: ${live.map(one).join(', ')}`
}

// The hand entries file bin/working.js keeps ({ entries: BoardRunning[] }), as a list; [] when missing or wrong.
export function parseManual(json: string, now: number): BoardRunning[] {
  try {
    const j = JSON.parse(json) as { entries?: BoardRunning[] }
    return liveRunning((j.entries ?? []).filter(r => r && typeof r.id === 'string' && typeof r.what === 'string' && typeof r.startedAt === 'number'), now)
      .map(r => ({ id: r.id, kind: 'manual', what: clip(r.what, 40), startedAt: r.startedAt, manual: true }))
  } catch {
    return []
  }
}

// ---- The relay (0.9, 2026-11-13). Tarl: "add Upstairs as a permanent staff member with the same alert icons in Staff board
// and ClaudeDash". The Upstairs chat runs on another PC, so its card never reaches this PC's folder. With
// ~/.claude/staff-board-relay.json ({ url, key, push?, pull?, host? }) a PC sends its standing sessions' cards to a small
// relay on the web site (push), or fetches the other PCs' cards and keeps them beside its own (pull); every board then
// reads them as it reads any card.
export type Relay = { url: string; key: string; push?: boolean; pull?: boolean; host?: string }

// The relay settings, or null when the file is missing or wrong (no relay: the board works as before).
export function parseRelay(json: string): Relay | null {
  try {
    const j = JSON.parse(json) as Partial<Relay>
    return typeof j.url === 'string' && j.url.startsWith('https://') && typeof j.key === 'string' && j.key ? (j as Relay) : null
  } catch {
    return null
  }
}

// Whether a card goes through the relay: a standing or named session a person talks to, never a job or a scheduled run.
export const isRelayed = (c: BoardCard) => !c.isJob && !c.scheduledTask && (!!c.staff || !!c.isNamed)

// A relayed card as this PC keeps it: its age on the relay put on this PC's clock, so it goes stale here when it stops.
export function fromRelay(c: BoardCard & { ageMs?: number }, now: number): BoardCard {
  const { ageMs, ...rest } = c
  return { ...rest, updatedAt: now - Math.max(0, ageMs ?? 0) }
}
