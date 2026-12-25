# Plaindesk in detail

Everything Plaindesk does, for people who want to know more. New here? Start with the [front page](../README.md).

## Start from Terminal

Run `npm start` in this folder (Node.js 22 or newer, nothing else to install). It opens <http://127.0.0.1:4280>. `PLAINDESK_OPEN=0 npm start` does not open the browser, and `PORT=4281 npm start` uses another number. Plaindesk is made and tested on a Mac. The part that runs in the browser is written to work on Linux too, but nobody has tested that yet.

## Chat

Pick the model and the thinking effort in the message box. Effort is a slider with one stop per level that model offers: drag it, click a stop or use the arrow keys. Higher levels take longer and use more of your plan. The line under the box says who answers and which folder it can read. Local models are free and private. Which Claude models work depends on your plan (Fable may need usage credits); Claude Code says so when one does not. The Codex list is the one Codex keeps in `~/.codex/models_cache.json`. Claude's effort levels come from the installed CLI (`claude --help`).

**Side by side** sends each message to two models at once. **Turn into a project** copies the last exchange into a new project. Conversations are saved in `~/.plaindesk/workspace.json`.

**Show thinking** opens a section with what the AI did while it worked: files it read, searches, commands, and its thinking when the tool shares it. Claude Code and Codex report steps; Gemini and local models only send the answer.

Answers show code in colour, tables, formulas written in LaTeX (`$x^2$`, `$$ … $$`) and Mermaid diagrams: flowcharts, sequence diagrams, pie charts, and bar or line charts. What Plaindesk cannot draw stays visible as text.

Point at one of your messages and press **Edit** to send it again in other words. The last message is replaced; an earlier one, or one that changed files, goes into a new chat, so nothing is lost. **Branch** under an answer starts a new chat with everything up to there. A dot in the chat list marks a new reply; **Mark as unread** is in the ⋯ menu. When Codex or Claude Code keeps a to-do list, it shows above the message box (recent versions of Claude Code no longer make one here). Text size and the font of replies are in Settings → Appearance.

**Folder** at the top opens the files of the chat's folder next to it: browse, open, change and save text files, make files and folders, rename and undo (until Plaindesk restarts). The same limits as for an AI apply: nothing hidden, no secret-looking files, up to 128 KB. A file that changed since you opened it is never replaced without asking, and nothing can be changed while an AI works in that folder.

**Helper** sends smaller jobs to another model. The main model may hand over up to three jobs, the helper does them at the same time (it can read the folder but not change it; a local helper gets only what the job says), and the main model writes the final answer. Not available side by side.

## Sessions: Claude Code and Codex remember the chat

A Claude Code or Codex chat is a real session of that tool. The first message starts it; every later message resumes it, so the tool remembers the whole conversation itself and only the new message is sent. Switching to another assistant mid-chat starts a new session that gets the chat so far once. Gemini and local models still get the recent conversation as text with each message. There is no overall time limit: a run stops only if the tool sends nothing for 15 minutes (not counting time it waits for you), or when you press Stop.

## Agent mode

Turn on **Agent mode** under More options (single chats, with Claude Code, Codex, a local Ollama model that can use tools, or your own AI service). The tool then works in the chosen folder like it does in Terminal:

- **Claude Code** can read and change ordinary files in the chosen folder. Agent mode loads your Claude settings, hooks, skills and connected tools. Check command requests in chat before choosing **Allow once**. Permissions you already granted in Claude can take effect independently.
- **Ultracode** on compatible Claude models enables Agent mode and lets Claude start a team for this chat. Helpers can use more of your plan. Keep the window open for questions. Stop tries to end the command tree, including helpers in separate process groups. If the system blocks process listing, detached commands can survive Stop.
- **Allow everything** lets Claude run commands in this chat without asking. Those commands can reach outside the folder, publish work or send messages. Undo cannot reverse those actions. Requests for connected tools that Claude forwards to Plaindesk still need approval. You can block those requests under **Settings → More connections → Connected tools (MCP)**.
- **Codex** cannot ask in the middle of a run, so it works inside its sandbox: it may change files and run commands in the folder only, with no internet and no access to shared temporary folders. Your Codex settings (its MCP servers and plugins) are not loaded, because those would run outside the sandbox.
- **Local models and your own service** use Plaindesk's own small set of tools: list, read, search, write, change and move files, make a Word, Excel or PowerPoint file, and run a command. Every command waits for your yes and does not get your keys from Plaindesk's settings; once allowed, a command can do anything you can. Files that seem to hold a key or password are never read. With your own service, the files it reads are sent to that service. Small local models make more mistakes, so look at the changes.
- After each reply you see which files changed and the diff. **Undo these changes** puts them back. Plaindesk takes a git snapshot before and after each turn with its own temporary index, so your staged files, branches and stash are never touched. Undo refuses if a file was changed again since. Files git ignores (like .env or build output) are not covered, and in a folder without git Plaindesk keeps its own private history for Undo in `~/.plaindesk` (folders up to 200 MB).
- One agent works in a folder at a time, and not while a task is running there. If Plaindesk quits, any tool it started is stopped at the next start.

## Pictures

Add a picture with **More options → Add a picture**, by pasting, or by dropping it on the message box (PNG, JPEG, GIF or WebP, up to 10 MB, 8 per message). Claude Code and Codex see it. Pictures are saved privately in `~/.plaindesk/uploads`.

## Git

The **Git** page (Settings → Workspace tools) lists what is not committed in a folder. Click a file to see its changes, tick the files you want, write a message and **Commit**. Only the ticked files are committed (anything else you staged stays as it was), secret-looking files are refused, and a secret scan (gitleaks, if installed) runs first. Plaindesk never pushes, amends or rewrites history: putting code on GitHub stays your own step.

## Editing files from Chat

Turn on **Can edit files** under More options (off by default, and off again when you switch chats). Any assistant, including a local model, can then suggest changes to files in the chosen folder. Each suggestion shows as a diff with **Approve and save** and **Reject**; nothing is written before you approve. Assistants never get write access themselves: Claude keeps its read-only tools, Codex its read-only sandbox, Gemini its plan mode.

- Only text and source files inside the chosen folder: no hidden files or folders (.git, .env), no secret-looking files, nothing in node_modules. Files up to 128 KB, up to 12 files per change. New files and folders are allowed.
- If a file changed after the suggestion was made, approval writes nothing.
- **Undo this change** puts the old files back. In a git project the old versions are stored with `git hash-object -w` when you approve, so Undo never touches your index, branches or other uncommitted work. Undo stops if a file was changed again since. Folders the change created are removed if empty. Without git, Undo uses the copy saved in `~/.plaindesk/workspace.json`.
- Local models see only excerpts of related code, so they work best on small, precise changes.

## Rules and notes

Under Settings → Workspace tools. **Rules** (up to 4,000 characters per folder) are put in front of every request Plaindesk sends in that folder: chats, tasks, project steps and helpers. They are stored in `~/.plaindesk/workspace.json`, not inside your project.

**Notes** (up to 12,000 characters) are only shared when you tick **Use my notes about this folder** in a quick job. The copy is fixed when the job starts.

## Quick jobs and helpers

Open **Projects → Start a quick job**, write the job (up to 8,000 characters) and start it. Pick the AI under More options, and add up to three helpers under **Work with helpers**: the lead writes an assignment for each, they answer on their own, and the lead reviews the results (up to five model calls). Two solo tasks can run at once in different folders; teams run alone. Ollama runs one request at a time. Each call has a two-minute limit and 1 MiB of output. At 50 tasks, delete finished ones to make room.

On the very first start Plaindesk makes `~/Plaindesk Projects` and uses it. If you used Plaindesk before, your folders stay as they were. Add folders with **Add a folder** (Mac picker; saved in `~/.plaindesk/projects.json`) or start with `npm start -- "$HOME/another-project"`. `PLAINDESK_PROJECTS="$HOME/a:$HOME/b" npm start` sets the list and turns the picker off. `PLAINDESK_DATA` moves the saved data folder, for example for a test copy.

**Web search**, or **Let it look things up online** in projects and quick jobs (Claude and Codex only), applies to that message, task or whole project. Search queries go online, so keep private material out of them.

## File changes in quick jobs and projects

With an Ollama lead (alone or with local helpers) turn on **Let it suggest changes to files** and name up to four files. Text and source files up to 128 KB; new files are fine; hidden paths, links and secret-looking files are refused. Pick a check (look for simple mistakes, or run the JavaScript or Python tests) and up to two automatic repair attempts.

When the draft is ready, review every file and choose **Reject** or **Save changes and check them**. Plaindesk checks nothing changed meanwhile, keeps the originals in `~/.plaindesk/backups/`, writes the files, checks the syntax of JavaScript and Python files and runs the chosen tests once. A failed check rolls the files back; with repairs left, the model gets the error and suggests a new version for you to approve. **Undo file changes** on a finished task puts the originals back and stops if a file changed since.

A Codex lead can also edit directly with **Let it change files by itself** (workspace-write sandbox). Those edits are not reviewed first and cancelling does not undo them.

**Projects**: say what you want to make and pick a folder. The lead AI, 1–5 steps, helpers and the check are under More options. The lead reads the folder and writes a step plan; each step names 1–4 files to change or create. Edit the steps, then **Looks good, start**. Each step is a reviewed edit as above. A rejected or failed step pauses the project: rewrite it and try again, skip it, or stop.

**Find the files that matter** (local models) searches JavaScript, TypeScript and Python files for code related to the task and adds up to six excerpts (6,000 characters). **Run a command** offers fixed commands only: file list, git status, git diff and tests (30 seconds, 256 KiB of output). Tests run with your user's permissions, so use trusted projects only.

## Usage

Under Settings → Workspace tools.

**Plan limits:** Codex writes its 5-hour and weekly limit readings into its own logs. Claude Code reports them only while it runs, so the page shows the reading from the last Plaindesk run; **Check now** sends one tiny request (Haiku when available) to get a fresh one.

**Today and the last 7 days:** replies and tokens from the logs Claude Code (`~/.claude/projects`) and Codex (`~/.codex/sessions`) keep on this Mac, plus every run Plaindesk started (its own Claude and Codex runs leave no log). Tokens are new text sent and written; text re-read from a cache is not counted. Use on other computers or on the websites is not included. Only files changed in the last 8 days are read, and each only from where the last read stopped.

## Search (⌘ K)

Finds pages, folders, tasks, projects and chats by anything said in them, with the words around the match. It also searches what you and the AI said in the 200 most recent Claude Code, Codex and Gemini sessions on this Mac (tool output is left out; up to 150 KB per session). That text is read on this Mac and never sent anywhere.

## Past sessions

The **Past sessions** and **Folders** pages list the newest 200 session files of Codex (`~/.codex/sessions`), Claude Code (`~/.claude/projects`) and Gemini (`~/.gemini/tmp/*/chats`). Open one to write a handoff note (saved in this browser) and copy it for the next agent, or press **Continue in a chat** (Claude Code and Codex) to keep going with it here. The folder it ran in must be added under Folders. Claude continues in its own copy of the session, so the original is not written to from two places; Codex continues the same session. Token figures there are what the log reported last and are not billing totals.

## Running without an online account

Start Ollama, run `npm start` and choose a local model in Chat, or **Quick job → More options → Work with helpers → Use 2 Ollama helpers**. Local requests use 8,192 tokens of context and up to 1,200 new tokens, and unload after 15 seconds idle. On a Mac, Plaindesk stops a local request when memory pressure is high. For a lighter model: `ollama pull qwen2.5-coder:1.5b` and `PLAINDESK_MODEL=qwen2.5-coder:1.5b npm start`.

Checks against a real local model: `node app/smoke-local.js`, `node app/smoke-repository.js`, `node app/smoke-edit.js` (add `--team` for two helpers).

## Other tools

- **Gemini** — a key from [Google AI Studio](https://aistudio.google.com/apikey), which has a free plan. On the free plan Google may use what you send to improve its products. Keep the key in the Mac Keychain: run `security add-generic-password -U -a "$USER" -s plaindesk-gemini -w`, paste the key twice and restart Plaindesk. A `GEMINI_API_KEY` in the environment takes priority. `PLAINDESK_GEMINI_MODEL` defaults to gemini-3.5-flash-lite. With a key, Gemini only gets what you type and cannot open files. The Gemini CLI also works if your Google account may still use it; Google ended that for free and Google One accounts on June 18, 2026. Plaindesk never starts the CLI while it is signed out, and does not use it in a folder with its own Gemini settings or `.env` file until you trust that folder in Gemini.
- **Freebuff** — choose it as a solo lead; Plaindesk prepares the prompt for you to copy into [Freebuff](https://freebuff.com/app) and paste the result back. Nothing is sent automatically.

Claude runs with read-only tools (Read, Glob, Grep), Codex in a read-only sandbox unless you allow edits, Gemini in plan mode. Read-only tools do not fully isolate the tools from your files or their own settings, so use trusted projects.

## macOS app

With Node.js 22 or newer and Apple's command line tools (`xcode-select --install`), run `bash app/macos/build.sh` and open `app/macos/build/Plaindesk.app`. It starts Ollama if installed, opens a window on port 4280, and shows notifications for reviews and finished tasks. Closing the window (or Quit) closes Plaindesk completely, and opening it again starts fresh. The exception is **Settings → Scheduled jobs → Stay in the menu bar when I close the window, while a job is on**: then only Quit closes it. If an AI is still working when you close the window, you choose: let it finish in the background (the app stays in the menu bar and tells you when it is done) or stop it. Rebuild after an update, or if Node or this folder moves.

To start Plaindesk at login and bring it back if it crashes or is killed, run `bash app/macos/keep-alive.sh` (it watches `~/Applications/Plaindesk.app`; pass another path if the app is elsewhere). Quit from the menu still quits it until the next login. Only one menu app runs at a time. `bash app/macos/keep-alive.sh --remove` takes it away.

Chats: Rename (or double-click the title) gives a chat a name of its own; an empty name goes back to the first message. Type `/` at the start of a message to pick a skill (from `~/.claude/skills`, `~/.claude/commands`, `~/.agents/skills`, `~/.codex/skills` and the folder's own `.claude/skills`); its instructions are sent with the message. A failed or interrupted reply has Try again.

The ⋯ menu on a chat has Rename, Pin to the top, Archive, Save as text file and Delete. Archived chats are kept under Archived at the bottom of the chat list and do not count toward the 50-chat limit (up to 150 archived); writing to one brings it back. Pins are saved with the chat, so the app window and the browser show the same ones. Save as text file writes a Markdown file to Downloads and shows it in Finder. When agents change files, Files · N at the top lists every file the chat changed; click one to jump to its changes.

The menu bar app sends a notification when a chat reply is ready, has no answer, or an agent is waiting for your yes, but only when you are not looking at the Plaindesk window. It reads `/api/alerts`, a small summary, instead of the whole workspace.

While a reply is coming you can write your next message: it waits under the reply ("Sends when this reply finishes") and goes out by itself when the reply ends. If you stop the reply or it fails, it stays with Send now and Remove. A stopped reply says what it had already done and has Continue. Type `@` to pick a file from the folder; Claude Code, Codex and Gemini read it themselves, and a local model gets the file's text (up to 3 files, 20,000 characters each, only files from the folder's source list). Code blocks have a Copy button. Clicking a chat notification opens that chat.

Keyboard: ⌘K search, ⌘⇧O new chat, ⌥↑/⌥↓ previous or next chat, Esc in the message box stops a reply, ⌘/ lists the shortcuts (also in Settings).

## Security notes

The server only listens on 127.0.0.1 and checks the origin of every change, but other programs on this Mac can still call it. Data in `~/.plaindesk/` is plain text with owner-only permissions. Plaindesk sends no telemetry.
