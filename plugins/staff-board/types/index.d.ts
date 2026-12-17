// One agent a session is running: a subagent or a teammate, as $.agent.list() names it,
// plus what its loop last called.
export type BoardAgent = {
  id: string
  label: string
  job: string
  type: string
  status: string
  activity?: string
  // The tool its loop last called (0.7), for the one-word tile.
  tool?: string
  // The model and effort its last request ran on ('ultracode' when its turn asked for it).
  model?: string
  effort?: string
  // When it last did something (a model request, a tool call starting or ending) and when its turn last ended (0.10), in
  // the writing PC's clock. A board uses them to say how long a waiting agent has been quiet, and whether it is done.
  lastAt?: number
  doneAt?: number
}

// Work left running in the background (0.11, 2026-12-14): a backgrounded shell, monitor or workflow the session's last
// Stop listed, or an entry made by hand with bin/working.js (manual). startedAt is in the writing PC's clock; agentId is
// the agent that started it, when known.
export type BoardRunning = {
  id: string
  kind: string
  what: string
  startedAt: number
  agentId?: string
  manual?: boolean
}

// One session's card: what it writes to the shared folder and what every board draws.
export type BoardCard = {
  session: string
  name: string
  isJob: boolean
  // Named by CLAUDE_STAFF (Claude, Aesop, a job's staff name).
  staff?: boolean
  // A desktop-app session: its id there (local_…), the session it was spawned from, and whether
  // the person (not the app) gave it its title.
  desktopId?: string
  spawnedFrom?: string
  isNamed?: boolean
  // Started by one of the desktop app's scheduled tasks: that task's id (0.8, Tarl 2026-11-03: a small figure, not a tile).
  scheduledTask?: string
  // A working session: the staff member who started it and that chat's session id, from the "[Working session] Started by: …"
  // marker that opens its first prompt (0.12, 2026-12-17). The board counts it on that staff member's row as a sub chat.
  parent?: string
  parentId?: string
  model: string
  effort?: string
  cwd: string
  status: 'working' | 'idle' | 'ended'
  task?: string
  activity?: string
  since?: number
  // When its last reply finished, when the person last sent it a message, and (desktop app only)
  // when they last switched to it there. A reply newer than both is one they haven't seen.
  repliedAt?: number
  promptedAt?: number
  // The first line of its last reply, shown beneath an idle tile while it's newer than the person's last message.
  reply?: string
  focusedAt?: number
  // The PC the card came from when it came through the relay (0.9, 2026-11-13: the Upstairs chat runs on PMPC-TRANEY).
  host?: string
  // Stopped on the person: a permission prompt (for which tool) or a question, and since when.
  waitingOn?: 'permission' | 'question'
  waitingTool?: string
  // The question it asked, as the person reads it.
  question?: string
  waitingSince?: number
  agents: BoardAgent[]
  // Its background work still in flight (0.11), its agents' included (each entry names its agent).
  running?: BoardRunning[]
  startedAt: number
  updatedAt: number
}

declare module 'claude-code' {
  interface PluginState {
    'staff-board': { me: BoardCard | null; others: BoardCard[] }
  }
}
