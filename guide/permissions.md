# What your AI may do

There are two sets of switches. 2mem has its own rules, which hold for every AI. On top of that, the app of your AI can
ask you before it uses 2mem.

## What 2mem allows

| Permission | What it does | Does 2mem ask you? |
|---|---|---|
| **Find documents** | Searches and lists your documents | Only for confidential documents |
| **Read document** | Opens a document, its history or an earlier version | Only for confidential documents |
| **Create document** | Adds one or more new documents | No |
| **Update document** | Changes, renames, restores or locks documents | Yes, for removing a large part, for your settings, for texts kept word for word, and for changing or unlocking a locked document |
| **Delete document** | Deletes one document. It stays in the history | Always |

When 2mem asks, you answer on your own 2mem page. An AI cannot answer for you, whatever you choose in its app.

## Three setups to choose from

The choice is yours, and you can change it at any time. These are the names Claude uses; other AIs have similar ones.

| | Find and read | Update | Create | Delete |
|---|---|---|---|---|
| **Easy** | Always allow | Always allow | Always allow | Always ask |
| **Balanced** (what we recommend) | Always allow | Needs approval | Always ask | Always ask |
| **Careful** | Always ask | Always ask | Always ask | Blocked |

Why balanced? Finding and reading changes nothing. An update can always be undone. A new document, with new tags, is where a
collection slowly becomes untidy, so it is worth a look every time.

## How to change it in your AI

These companies change their menus now and then. If yours looks different, follow the link to their own page.

### Claude

1. Open **Customize**, then **Connectors**, and choose **2mem**.
2. Open **Permissions**.
3. For each tool, make your choice:

| Choice | What it means |
|---|---|
| **Always allow** | Claude does it without asking |
| **Needs approval** | Claude asks you first. If you let Claude work on its own, as in its Auto mode, it may go ahead without asking |
| **Always ask** | Claude asks you every time, also when it works on its own |
| **Blocked** | Claude cannot do it at all |

Do you not see **Always ask**? Claude is adding it step by step. Use **Needs approval** until then.

When Claude asks in a chat, you can also answer there. If you pick **Always allow** there, it no longer asks for that tool. A
scheduled task that has to ask may wait for you, or finish without 2mem. [Claude's page about connectors](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities)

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

Some people connect GitHub itself to their AI, for other work. Such a connection can go straight to your documents and around
2mem: nothing is checked, nobody asks you first, and confidential documents are open to it. 2mem tells every AI not to do that,
but only you can close that door:

1. On GitHub, open [your installed apps](https://github.com/settings/installations).
2. Press **Configure** next to the app of your AI, such as Claude or ChatGPT.
3. Under **Repository access**, choose **Only select repositories** and leave your documents out. Press **Save**.

Leave the 2mem connection you named during the setup as it is. Does your AI use a GitHub key you made yourself? Give that
key access to selected repositories only, without your documents.

Did something change your documents directly after all? Nothing is lost: every earlier version is kept. Ask your AI "which documents
need fixing?".

## To take everything back

Open your 2mem page and press **Disconnect** next to the AI. It loses access at once.
