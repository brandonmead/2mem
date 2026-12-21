# Everyday use

Just talk to your AI. It looks in your documents when a topic comes up, and saves what is worth keeping. You can
also ask: "remember this", "look in my documents", "what changed in the garden plan".

## What it does by itself, and what it asks

| Your AI wants to | What happens |
|---|---|
| Find, read, create or make a small change | It does it, and tells you |
| Rename a document, when you ask | It renames the file and updates every link to it, in confidential documents too. The old name still finds it |
| Delete a document | You get a link to your own 2mem page, and press Yes or No |
| Remove a quarter or more of a document | The same |
| Change your settings, or a text kept word for word | The same |
| Lock a document | It does it, and tells you |
| Change or unlock a locked document | You get a link and press Yes or No |
| Open confidential documents | The same. They close again after one hour |

Claude can show the link as a button in the chat. The yes is always given on your own page, so an AI cannot give it for you.
Your AI's own app can ask you too: [what your AI may do, and how to change it](permissions.md).

A question stays open for a day. Yes covers exactly what you were shown: if the document changed in between,
nothing happens and the AI has to ask again.

When a new document has the name of one you already have, your AI asks what you want: add it to that document, save it under
another name, or save it now with the date and time after its name. If nobody is there to answer, as in a scheduled task, it does
the last and tells you. The existing document is never changed without your choice.

When something cannot be saved, 2mem tells your AI the reason and that it has to pass it on to you. In doubt, ask "did you save
that?": the answer to a save that worked names the file.

A minute or more after a save, 2mem looks for documents the new text could be linked to. Your AI hears about them the next time it uses
2mem, in that chat or another one. Nothing is linked by itself. What nobody linked is not lost: say "go through the possible links in my
2mem", or open **Possible links** on your 2mem page, where **Not needed** takes one away for good.

A long text goes in as several saves. Until the last part is in, the document has the status **unfinished** wherever it
appears, so nobody takes half a text for the whole. When a part does not arrive, the parts before it stay, and other documents are not
affected. Is one still unfinished half a day later? Then the [regular check](regular-check.md) tells you.

## Areas

Every document belongs to one area of your life. You start with family, home, work, interests, health and
money. Say "change my 2mem areas to…", and approve it. If you remove a confidential area, the documents still in it
stay confidential until they get another area.

The list is in `_meta/settings.md`, one of two small files 2mem adds to your documents. The other, `README.md`, only explains the
folders. You can skip both during the setup, or delete them on GitHub later. Without the settings file your AI can
still save documents, using any area name that fits, and the areas health and money stay confidential. To add the files later,
open **Help and troubleshooting** on your 2mem page and choose your documents repository again.

## Confidential documents

Health and money start out confidential. You can mark any other area or a single document as confidential too.
Ordinary answers leave these documents out.

To let an AI ask for them, open your 2mem page and press **Let it ask me** next to that AI. It then tells you when confidential
documents also match, and each time you can open them for one hour, for that AI only. Until you press it, an AI cannot ask for them,
and searches do not tell it that they match. While they are open, search results mark each one as
confidential. Decide this for each AI: what it reads is kept under that company's own privacy rules. Google, for example, says
people may read some Gemini chats.

This prevents surprises, such as a medical document turning up in a chat about dinner. It is not a vault. What an
AI has read stays in that conversation, and anyone who can sign in to your GitHub or your Cloudflare can read everything.

## Locked documents

Say "lock this document" for a document that should stay as it is, such as a signed agreement or a letter. Locking happens at once.
After that, any change, and unlocking it again, needs your Yes on your 2mem page. Your AI is told the document is locked and how to
unlock it. Ask "which documents are locked?" to see them all. One thing still happens by itself: when you rename another document,
links to it inside a locked document are updated, so they keep working.

**Locked and confidential are different.** Confidential decides who sees a document: ordinary answers leave it out.
Locked decides whether it can be changed. A document can be both.

## What comes first in a search

2mem puts the best matches first, and for nearly all documents that is enough. For the few where it is not, tell your AI:

- "Give my task list a **higher** search priority": for a main list or overview that other documents keep getting ahead of. It moves
  up when both its words and its meaning fit your question, and stays where it was in all other searches.
- "Give these meeting exports a **lower** search priority": for raw material that gets in the way. It is still found, after the rest.
  Did you make a tidy list from raw exports? Lower the exports too, or they come before the list.
- "**Exclude** this document from search": it no longer turns up in searches. You still get to it by its full name, through a link, or
  by asking "which documents are excluded from search?". This is not for secrets: use confidential for those.

"Set it back to normal" undoes it. In the file itself it is one line at the top, such as `search_priority: higher`. Use it sparingly: when
everything is higher, nothing is. Often another name helps more: add the words you use yourself, such as "my tasks", as other names of
the document. A document that is out of date can get the status **deprecated** instead, which also puts it lower.

## Incognito and temporary chats

2mem asks every AI to leave it alone in an incognito or temporary chat: nothing looked up, nothing saved, unless you ask for it
there. That is a request, not a lock. An AI does not tell 2mem what kind of chat it is in, and may not know it itself. To be sure,
switch 2mem off for that chat, before your first message:

- **Claude:** press **+** in the chat, then **Connectors**, and switch 2mem off.
- **ChatGPT:** choose **Unpersonalized** when you start the temporary chat. That turns off memory, custom instructions and plugins.
- **Gemini:** nothing to do. Google says connected apps cannot be used in a temporary chat.
- **Grok:** not checked yet.

What an AI did save from such a chat stays in your documents. Say "delete what you just saved", or delete it on GitHub.

## Changing documents by hand

Open your documents on GitHub, open a file, press the pencil, change it and press **Commit changes**. Your AI sees the
change straight away. Leave the lines between the two `---` at the top as they are, unless you know what
they do. To rename a document, ask your AI instead: renaming a file on GitHub does not update the links to it.
A mistake by hand never blocks anything; ask your AI "which documents need fixing?".

When documents change on GitHub without 2mem, the next time you use your AI it tells you which documents changed, were added or were
deleted, and whether any now need fixing. If you made the change yourself, all is well. If not, something else with access to
your documents made it, such as an AI with its own GitHub connection: ask your AI to bring back the earlier version.

## Bringing in many files at once

Already have markdown files? Put them in your documents repository with git, or upload them on GitHub. 2mem reads them by itself,
about 20 a minute, and then learns their meaning for search. For a large collection that can take a few hours. You do not have to
keep a page open for it. Your AI is told how far it has got, and can be used meanwhile.

Pushing a large collection with git can fail with "HTTP 400". Raise git's upload limit once, then push again:
`git config http.postBuffer 524288000`

## Dates

2mem shows dates in your own time zone, which it takes from your browser each time you open your 2mem page. After a
move to another time zone, open the page once. GitHub keeps the exact moment, so nothing in your documents changes.

Documents copied in from somewhere else can carry their own dates at the top: `created`, `changed` and `copied`, each a day
(`2026-01-31`) or a moment in universal time (`2026-01-31T14:05:00Z`). Until such a document is changed in 2mem, "newest first" and
"changed since" go by its own `changed` date, not by the day it was copied. At its first change in 2mem that line is removed,
and GitHub's date counts from then on. Your AI shows when the document was made and when it was copied.

## Undo

Say "undo that", or "bring back the garden plan from last week". Every version is kept, also of deleted documents.

## Updates

Nothing updates by itself. Your AI tells you when there is a new version, and [a few clicks on GitHub](update.md) put it in place.

After an update, 2mem checks that all your documents are still there and the same, and the first AI you use tells you the result. It
also [checks regularly](regular-check.md), and then speaks up only when something is wrong. An update went badly? [Go back to the
version before](help.md#going-back-to-the-version-before).

Want an email as well? Open [2mem on GitHub](https://github.com/brandonmead/2mem), press **Watch**, then **Custom**, and tick
**Releases**.

## Stopping

- **One AI:** press **Disconnect** on your 2mem page.
- **Everything:** in Cloudflare, delete the `2mem` service, its database, and its storage under **Workers KV**, called
  `2mem-waiting`. On GitHub, open **Settings**, **Applications**, and uninstall the 2mem connection you named during the setup.

Your documents stay on GitHub as ordinary files. You can download, keep or delete them.

## Limits

Meant for one person. On the free accounts it handles thousands of documents and hundreds of uses a day. One document can be
very long: documents of two million characters worked in our tests. Your AI reads a long document in parts, and can add at most
about 40,000 characters in one save. If 2mem ever cannot read a document, it sets that document aside so the others keep
working, and your 2mem page lists it: split it into smaller documents on GitHub, and it comes back by itself.

A list of more than 50 documents comes in pages. Your AI is told there are more, and asks for the next page.

Search looks for your words in every document, and also for documents that mean the same thing. In a very large collection
that second part covers only the documents changed most recently. Your AI is then told to say so, and how far back
it looked. To find something older, use words that are in the document, or name an area, type or tag.

Documents can be in any language. In languages written without spaces, such as Chinese and Japanese, search by
words finds little, so finding documents there relies on the search by meaning.

If you ever reach a daily limit, 2mem says so and works again the next day. Nothing is charged.
