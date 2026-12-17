# staff-board

See every Claude Code session on your PC at once: which ones are working, what each is doing right now, and the agents they've started. It draws a row of little Clawd characters above the prompt, one per session and one per agent.

## What you see

### The band above the prompt

One tile per staff member (a session named Aesop, Claude, Donnie, Workshop and so on, marked "(here)" when it's this one). The agents a session is running follow its tile as smaller figures (0.7).

**Sub chats (0.12).** Every other session is a sub chat of the staff member who started it, and gets no tile of its own: the staff tile shows **Sub chats N** right-aligned on its name row (hidden at 0), its hover lists each sub chat and what it's doing, and the sub chat's agents stand after that tile with the others. The starter comes from the marker that opens a working session's first prompt, `[Working session] Started by: <staff name> (<session id>, <PC>) at …`: the session saves it on its card as `parent` (and `parentId`), and for a card that doesn't carry one the board reads the first prompt from the session's transcript. Failing that, the session the desktop app says spawned it counts, and a job run under a staff name counts as that staff member's. Sub chats with no staff member found are counted on one muted line under the band, "Other sub chats N". A scheduled task's run is still its own small figure.

| Part of the tile | What it tells you |
|---|---|
| **The character's colour** | The model: purple Fable, orange Opus, blue Sonnet, green Haiku, grey anything else |
| **The glow around it** | The effort: faint at low, brighter and wider through medium, high, xhigh and max; a flickering aura with flames at ultracode |
| **Walking or standing** | Walking while it works; standing (blinking now and then) and dimmed while idle |
| **Name and state** | The session's name, then how long it's been working, or "idle" |
| **The line beneath** | What it's doing right now (the tool it's calling, e.g. "editing board.ts"), or the task it's on. An idle session shows "replied:" and the first line of its last reply when that came after your last message, otherwise "last:" and your last message |
| **A bubble by the head** (0.6) | The session is waiting on you. **Red with "!"**: it's stuck at a permission prompt, and the line beneath says "waiting on permission". **Amber with "?"**: it asked you a question, and the line beneath shows the question ("asks: …"). **White with "…"**: it replied after your last message to it, so it's your move. In the desktop app the white bubble clears once you've had that session open since it replied: switching to it counts (0.6.2), and so does already being on it when the reply lands. A terminal session, or a reply you read on the phone, keeps its bubble until you write back. Red and amber bubbles clear once you answer, and fades to half strength after it's been up 10 minutes. In the terminal band, a red `!`, an amber `?` or a 💬 sits before the name. This session's own tile never shows one. |

In the desktop app, hover a character for its model, effort and full task. A session's glow appears after its first model request.

### Agents (0.7)

Each agent a session runs is a Clawd two thirds the size, in its model's colour, pacing back and forth while it works, with one word beneath for what it's doing: `bash`, `reading`, `writing`, `searching`, `browsing`, `delegating`, `thinking`, the server's name for an MCP tool, or `starting` and `waiting` while it isn't running. That's all the band shows about an agent; hover the figure for its name, its job and the exact call. `/staff` lists the full line for each.

An agent that has finished stays on its session's card as `waiting` for as long as the session keeps it. Since 0.10 each agent on a card also carries two times: when it last did something (`lastAt`: a model request, a tool call starting or ending) and when its turn last ended (`doneAt`). The band doesn't draw them; they are there for boards that do, such as ClaudeDash, which flags an agent that has been quiet for 20 minutes and says whether it is done or stalled. They travel with the card through the relay, so they work for a session on another PC.

### Running work (0.11)

A session or agent that starts something with `run_in_background` (tests, a build, a Monitor) and ends its turn to wait is not done: the work runs on. When a turn ends, the `Stop` and `SubagentStop` hooks list the session's background work still in flight, and the card keeps it as `running` (what it is, when it started, and the agent that started it, taken from the tool call that put it in the background). Background subagents are left out: each is already a figure of its own. An idle tile shows `⚙ 2 running` instead of `idle`, the full line (`⚙ 2 running: run-tests.ps1 · 14m, monitor · 3m`) in its hover and in `/staff`; an agent whose turn ended with work still running says `⚙ running`. ClaudeDash draws the same in gold. The list is refreshed at each turn's end, so a task that finishes mid-turn leaves at the next one; an entry is hidden after 12 hours whatever happens, and goes with the card when the session closes.

Work started outside Claude (a detached UE build) can be added by hand:

```
node <plugin>/bin/working.js start "UE build"      # prints its id
node <plugin>/bin/working.js stop "UE build"       # by what it says, or by id
node <plugin>/bin/working.js list
```

From a Claude session's shell it is filed under that session (`CLAUDE_CODE_SESSION_ID`); `--staff Donnie` files it under a staff name instead, so any live session with that name shows it, and it outlives the session that started it. The entries are kept in `~/.claude/staff-board/running/`, read every 10 seconds.

### Scheduled tasks (0.8)

A session one of the desktop app's scheduled tasks started (the app's record of it has a `scheduledTaskId`) never gets a tile of its own, even though the task gives it a title. While it works it shows at the end of the band as a small figure like an agent's, in its model's colour, with one word from its title: the last word before any brackets, so "Remote Control check (Claude + Aesop)" reads `check`. When the run finishes it leaves, as a finished agent does. `/staff` lists it as a job.

The band sits under usage-bar's meters when both are installed. Collapse it with `[-]`, or ctrl+x ctrl+a.

### Who's on the band

To keep it short, the band shows only:
- this session
- sessions named with `CLAUDE_STAFF` (see **Naming sessions**)
- desktop-app sessions you've renamed yourself (the app's own automatic titles don't count)
- any session started from one of those, however deep

Unnamed one-off sessions and background jobs stay off the band. `/staff` still lists them.

### `/staff-demo`

Puts five pretend agents after this session's tile for ten seconds, each with its own model and effort (fixed, like a real agent's) and a random tool re-rolled every second, so you can see the small figures without spending real agent time. Every band on the PC shows them. Nothing runs. (ClaudeDash has the same as a "Demo agents" button.)

### The status line

The sessions on the band at a glance, for example `Aesop working · 1 agent`.

### `/staff`

Posts the whole board as text: every session including jobs, its task, what it's doing now, and each agent. On the phone, Remote Control draws no band, so this is the way to see the board there.

## Naming sessions

A session's name on the board comes from, in order:
1. the `CLAUDE_STAFF` environment variable (marks it a standing session, which comes first on the band)
2. the staff member recorded for the session in `~/.claude/session-owners.json` (the vault's `/be` writes it, so a session that became Aesop is Aesop on the band within about 10 seconds; also a standing session)
3. `CLAUDE_TASK`, for scripted jobs
4. the title you gave it in the desktop app's sidebar (a rename shows within about 30 seconds)
5. otherwise `Session` and the first four characters of its id

To start a named terminal session:

```
set CLAUDE_STAFF=Claude && claude
```

That's Windows Command Prompt. In PowerShell: `$env:CLAUDE_STAFF='Claude'; claude`. On macOS or Linux: `CLAUDE_STAFF=Claude claude`.

## How it works

Every session writes a small card to `~/.claude/staff-board/<session id>.json`:
- every 3 seconds while something changes, and every 20 seconds otherwise
- with its name, model, effort, status, the first line of its current task, the tool it's calling, and its running agents

Every session reads the others' cards every 5 seconds. A card not updated for 90 seconds counts as closed. Background (`claude -p`) runs write a card but draw nothing.

Desktop-app sessions also read the app's own record of the session, for its title, effort and the session it was started from. That's how sessions you renamed, and their offspring, get onto the band.

**Privacy:** the cards stay on your PC, in your user folder, and nothing is uploaded. They do hold the first line of each session's current prompt and of its last reply, readable by any program running as you. Old cards are ignored once stale, and you can delete the folder's contents any time.

## Settings

There's no settings screen yet. What you can change:

| What | How |
|---|---|
| A session's name | `CLAUDE_STAFF` or `CLAUDE_TASK` before starting it, or rename it in the desktop app |
| Hide the band for now | `[-]` or ctrl+x ctrl+a |
| Turn the mod off | `claude plugin disable staff-board@claude-mods` |

Fixed in the code, for anyone editing their own copy:
- **Model colours:** `MODELS` in `hooks/sprite.ts`
- **Effort glow:** `GLOW` in `hooks/sprite.ts`
- **Who's on the band:** `roster` in `hooks/board.ts`
- **Timings:** `FLUSH_MS`, `HEARTBEAT_MS`, `READ_MS` in `hooks/register.tsx`, and `STALE_MS` in `hooks/board.ts`
- **Tile widths:** `TILE_MIN`, `TILE_MAX` in `hooks/register.tsx`

## Install

```
/plugin marketplace add Gooner44/ClaudeMods
/plugin install staff-board@claude-mods
```

Then `/reload-plugins`, or start a new session. It needs Claude Code 2.1.286 or newer, because it uses the hooks-module plugin API. Every session you start after that, in the terminal or the desktop app's Code tab, writes its card and draws the board.

## Update and remove

```
claude plugin marketplace update claude-mods
claude plugin update staff-board@claude-mods
```

Then `/reload-plugins` in any open session. To remove it: `claude plugin uninstall staff-board@claude-mods`, then delete `~/.claude/staff-board` if you like.

## Troubleshooting

- **Only my own tile shows:** the other sessions aren't named. Set `CLAUDE_STAFF`, run `/be` in them, or rename them in the desktop app. `/staff` lists them either way.
- **Desktop sessions show as "Session xxxx" after an app update:** the app may have moved where it keeps session records. 0.7.3 knows `%LOCALAPPDATA%\\Claude-Data\\<package>\\claude-code-sessions` (the 2026-10-22 update), the MSIX package's LocalCache and `%APPDATA%\\Claude`; if it moves again, add the root to `findMeta` in register.tsx.
- **A closed session still shows:** it disappears 90 seconds after its last update.
- **No band on the phone or in a desktop view of a terminal session:** Remote Control views draw no band. Use `/staff`.
- **No glow:** the glow appears after the session's next model request.

## Known limits

- It sees only sessions on the same PC and the same user account. It can't show someone else's sessions, or yours on another machine.
- Desktop-app titles and the "started from" family tree are read from where the Windows desktop app keeps them. On a Mac, desktop sessions still show, named by `CLAUDE_STAFF` or as `Session …`.
- Characters are pixel art in the terminal and small vector drawings in the desktop app.
