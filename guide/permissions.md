# What your AI may do

There are two sets of switches. 2mem has its own rules, which hold for every AI. On top of that, the app of your AI can
ask you before it uses 2mem.

## What 2mem allows

| Permission | What it does | Does 2mem ask you? |
|---|---|---|
| **Find notes** | Searches and lists your notes | Only for confidential notes |
| **Read note** | Opens a note, its history or an earlier version | Only for confidential notes |
| **Create note** | Adds one or more new notes | No |
| **Update note** | Changes, renames, restores or locks notes | Yes, for removing a large part, for your settings, for texts kept word for word, and for changing or unlocking a locked note |
| **Delete note** | Deletes one note. It stays in the history | Always |

When 2mem asks, you answer on your own 2mem page. An AI cannot answer for you, whatever you choose in its app.

**A good start:** let your AI always find, read, create and update, and keep it asking before it deletes. Every change can be
undone. Do you want to see each change first? Then let it ask for creating and updating too.

## How to change it in your AI

These companies change their menus now and then. If yours looks different, follow the link to their own page.

### Claude

1. Open **Customize**, then **Connectors**, and choose **2mem**.
2. Open **Permissions**.
3. For each tool, choose **Always allow**, **Always ask** or **Blocked**.

When Claude asks in a chat, you can also answer there. [Claude's page about connectors](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities)

### Gemini

Gemini asks you to confirm before it changes anything. Google does not describe a way to turn that off.

To stop Gemini from using 2mem, open **Settings**, then **Connected Apps**, and switch 2mem off under **Custom apps**.
[Google's page about custom apps](https://support.google.com/gemini/answer/17209137)

### ChatGPT

Not tested with 2mem yet.

1. Open **Settings**, then **Plugins**, and choose **2mem**.
2. Under **Permission**, choose how often it asks. **Always ask** is the strictest. Without a choice, ChatGPT allows what it
   considers low risk.

[OpenAI's page about permissions](https://help.openai.com/en/articles/20001495)

### Grok

Not tested with 2mem yet. Grok may use a connected tool by itself whenever it fits your question, and its guide does not
describe a way to be asked first. 2mem's own rules above still hold. [Grok's page about connectors](https://docs.grok.com/grok/connectors)

## If your AI is also connected to GitHub

Some people connect GitHub itself to their AI, for other work. Such a connection can go straight to your notes and around
2mem: nothing is checked, nobody asks you first, and confidential notes are open to it. 2mem tells every AI not to do that,
but only you can close that door:

1. On GitHub, open [your installed apps](https://github.com/settings/installations).
2. Press **Configure** next to the app of your AI, such as Claude or ChatGPT.
3. Under **Repository access**, choose **Only select repositories** and leave your notes out. Press **Save**.

Leave the 2mem connection you named during the setup as it is. Does your AI use a GitHub key you made yourself? Give that
key access to selected repositories only, without your notes.

Did something change your notes directly after all? Nothing is lost: every earlier version is kept. Ask your AI "which notes
need fixing?".

## To take everything back

Open your 2mem page and press **Disconnect** next to the AI. It loses access at once.
