# Plaindesk

**One plain window for all your AIs, made for people who don't code.** Ask a question or say what you want to make. Claude, Codex, Gemini and free AIs that run on your own computer all work in the same place. Unless you switch it off, nothing is saved to your files before you say yes.

![The Plaindesk home screen: a box that says "Ask anything", with example buttons below it](docs/screenshot.png)

## Start (no coding needed)

You need a Mac. You do this once:

1. **Get Node.js.** Go to <https://nodejs.org>, download it and install it. It is free, and Plaindesk needs it to run.
2. **Get Plaindesk.** On this page press the green **Code** button, then **Download ZIP**. Open the ZIP and move the folder somewhere you like, such as Documents.
3. **Double-click `Start Plaindesk`** in that folder. A small text window opens, then Plaindesk opens in your browser.
   Your Mac may say it cannot check the file. Then open **System Settings → Privacy & Security**, scroll down and press **Open Anyway**.
4. **Add an AI.** Plaindesk shows you how, step by step. The easiest is Ollama: free, private and no account.

Next time you only do step 3. Keep the small text window open while you use Plaindesk, and close it to stop.

Something stuck, or did you get a new version? Double-click `Start Plaindesk` again: it closes the old copy and starts a fresh one. If an AI is still working, it is left alone.

## Use it

- **Chat**: ask anything. Click an example if you do not know where to start.
- **Projects**: say what you want to make. The AI writes a plan, you press **Looks good, start**, and you see every change before it is saved. For one small thing there is **Quick job**.
- **Settings**: add an AI, and find the extra pages for people who write code under **Workspace tools**.

The first time you start, Plaindesk makes a folder called **Plaindesk Projects** in your home folder. The things you make are saved there.

More things you can do:

- **Assistants** (in a new chat): start with ready-made instructions for a document, spreadsheet, presentation or research question, or save your own.
- **Documents** (chat options): open Word, Excel, PowerPoint, OpenDocument and CSV files as plain text, and save a new copy. Pictures and the original layout are left out. Word files get headings, lists and tables; Excel files get real numbers. You can also tidy a folder, with undo.
- **Agent mode** (More options): an AI works in the chosen folder itself, with Undo. It works with Claude Code, Codex, local Ollama models that can use tools, and your own AI service.
- **Folder** (at the top of a chat): look around in the chat's folder, change a text file yourself, and undo it.
- **Edit** and **Branch** (point at a message): send an earlier message again in other words, or go on from an older answer in a new chat.
- **Preview**: see the pages, documents, tables, pictures and PDFs a chat made.
- **Other agents** (the **More** tab in the model menu): OpenCode, Hermes, OpenClaw, Goose, Qwen Code, Kimi, Copilot, Droid, Augment and Mistral Vibe, once you installed them. They can read the folder but not change it or run commands. OpenCode, Hermes and OpenClaw work for free with your own Ollama model; an answer can take half a minute or more, and on a Mac with 16 GB you may have to close other big apps. If you set up OpenClaw yourself, it can also answer through its own background service, which keeps the permissions you gave it there. These three have been tried for real, the others not yet.
- **Scheduled jobs** (Settings): let an AI answer the same question every day or week. Plaindesk must be running and the computer awake. If you want, it keeps going after you close the window and keeps the Mac awake. Scheduled jobs cannot change files or run commands.
- **More connections** (Settings): use another AI service with your own key, chat from your phone on your own network, or through your own Telegram, Slack or Discord bot. Your phone and the bots only reach a local Ollama model, never your files. All of it is off until you turn it on, and it is new: not every service has been tried with a real account.

If you want, you can let an AI work without asking each time, with [Agent mode, Allow everything](docs/details.md#agent-mode) or [Let it change files by itself](docs/details.md#file-changes-in-quick-jobs-and-projects). All three are off until you switch them on.

## Your privacy

- What you send goes to the AI you picked. Claude, Codex and Gemini are online. Ollama stays on your Mac.
- Your chats, tasks, rules and notes are saved in plain text in `~/.plaindesk/`, and only your user can read them. Keep passwords and keys out of them.
- Plaindesk also reads the history that Claude Code, Codex and Gemini keep on your Mac, to show past sessions, search and usage. It stays on your Mac unless you choose to continue one of those sessions.
- Plaindesk has no account and no tracking. It only listens on your own Mac, unless you turn on **Local network chat**, which lets devices you pair ask a local model questions over your own network. Do not open it to the internet.

## More

- [Everything it does, in detail](docs/details.md), with the [Mac menu bar app](docs/details.md#macos-app) and starting it from Terminal
- [Report a problem or help out](CONTRIBUTING.md)

Plaindesk is free to use, change and share under the [MIT license](LICENSE). It is an independent project, not made or approved by Anthropic, OpenAI, Google or Ollama. You need your own account for the online AIs, and their terms apply.
