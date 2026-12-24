# Report a problem or help out

## Something does not work

Open the **Issues** tab on GitHub and press **New issue**. You do not need to know how to code. Tell us:

1. What you did, and what you expected.
2. What happened instead. A screenshot helps.
3. Your macOS version, and which AI you used (Claude, Codex, Gemini or Ollama).

Issues are public. Hide private chats, names and folders in screenshots, and never paste passwords or keys.

**Found a security problem?** Do not write it in a public issue. Use **Security → Report a vulnerability** on GitHub instead.

## Change the code

- Run it with `npm start` and test it with `npm test`. You need Node.js 22 or newer and no other packages.
- To try your copy without touching your own chats: `PLAINDESK_DATA=/tmp/plaindesk-test PORT=4281 npm start`.
- The tests that click through the page need Playwright. `npm install --no-save playwright` adds it on your computer only. Set `PLAINDESK_TEST_BROWSER` to the path of Chrome to use the one you have.
- The code is in `app/`. The page you see is in `app/public/`, and the Mac menu bar app is in `app/macos/`.
- New in `app/public/`? Add the file to the list in `app/server.js`, or it is not served.

What we look for in a change:

- **Plain words.** Someone who has never coded should understand every main screen.
- **You say yes first.** Nothing may change files or run commands on its own unless the person switched that on.
- **No packages.** Plaindesk runs on Node.js alone.
- **Small steps.** One change at a time, with a test for each bug you fix.

By sending a change you agree that it is shared under the [MIT license](LICENSE).
