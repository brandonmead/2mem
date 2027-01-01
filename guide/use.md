# Everyday use

Just talk to your AI. It looks in your documents when a topic comes up, and saves what is worth keeping. You can
also ask: "remember this", "look in my documents", "what changed in the garden plan".

## What it does by itself, and what it asks

| Your AI wants to | What happens |
|---|---|
| Find, read, create or make a small change | It does it, and tells you |
| Rename a document, when you ask | It renames the file and updates every link to it, also links inside confidential documents. A confidential document keeps its file name, so links to it keep working. Either way the old name still finds it |
| Delete a document | You get a link to your own 2mem page, and press Yes or No |
| Remove a large part of a document (a quarter or more, and more than a few lines) | The same |
| Change an original, a text kept word for word | The same |
| Change your settings, or your own document types | It cannot, not even with your yes. You do that yourself, under **Settings** on your 2mem page. [More about your own types](own-types.md) |
| Lock a document | It does it, and tells you |
| Change or unlock a locked document | You get a link and press Yes or No |
| Open confidential documents | The same, but only for an AI that you [let ask for them](#confidential-documents). They close again after one hour |

Claude can show the link as a button in the chat. The yes is always given on your own page, so an AI cannot give it for you.
Your AI's own app can ask you too: [what your AI may do, and how to change it](permissions.md).

A question stays open for a day. Yes covers exactly what you were shown: if the document changed in between,
nothing happens and the AI has to ask again.

When a new document has the name of one you already have, your AI asks what you want: add it to that document, save it under
another name, or save it now with the date and time after its name. If nobody is there to answer, as in a scheduled task, it does
the last and tells you. The existing document is never changed without your choice. If the other one is confidential and not open to
your AI, it hears only that the name is taken.

When something cannot be saved, 2mem tells your AI the reason and that it has to pass it on to you. In doubt, ask "did you save
that?": the answer to a save that worked names the file.

Once a week 2mem also looks for what could be tidied, such as two documents that say the same. [What it looks for](upkeep.md).

A long text goes in as several saves. Until the last part is in, the document has the status **unfinished** wherever it
appears, so nobody takes half a text for the whole. When a part does not arrive, the parts before it stay, and other documents are not
affected. Is one still unfinished half a day later? Then the [regular check](regular-check.md) tells you.

## Links

Linked documents lead your AI from one to the other. 2mem keeps a list of all links in both directions, so when your AI reads a document it
also sees which others link to it. Ask "What links to the garden plan?" for all of them.

**When you rename a document,** 2mem changes every link to it in the same save. A link that shows the old title shows the new one from then
on: `Garden plan` becomes `Vegetable plan`. Words you chose yourself, such as "the plan", stay as they are. So does the text of a locked
document and of an original kept word for word. Rename it through 2mem: when you give a file another name on GitHub, its links are not changed.

There are three ways to make a link:

- **In the text.** Write the title of the other document in double brackets: `[[Garden plan]]`. When it is saved through 2mem, it becomes
  a link you can press. For other words, write `[[Garden plan|the plan]]`, and for a chapter `[[Garden plan#Beds]]`. Or tell your AI:
  "Link the garden plan where the text mentions it." When 2mem finds no single document with that title, the text stays as you wrote it, and
  the answer says so. In a piece of code it always stays. When an AI writes only the path of a document, such as `/concept/garden-plan.md`,
  the save goes through, and 2mem tells the AI how to make it a link. For older documents, ask your AI: "Which documents have problems in my
  2mem?" The ones that are named without a link are in that list.
- **By itself.** A minute or more after a save, 2mem looks whether the new text has the exact title of another document. It links the two
  when only one document has that title, and the title is clear enough: "Garden plan" is, "Plan", "The plan" and "To do" are not. The
  sentence itself does not change: the link is in the lines at the top of the document. If you take it away, it stays away. A document that
  waits for your answer about something gets its links after that. You can switch this off in [Settings](upkeep.md#change-it).
- **From a suggestion.** What 2mem is less sure of, such as two documents about nearly the same thing, it only suggests. Your AI hears about
  it the next time it uses 2mem. On your 2mem page it is under **Suggestions**, then **Links**: the two documents side by side, with the
  words that name the other one. Press **Link** or **Ignore** for each pair, or choose several, or all on the page, and answer them together.
  What you ignore does not come back.

2mem never suggests a link from an ordinary document to a confidential one, and never makes one by itself, because it would tell every AI
the name of the confidential one. Locked documents, those with an [approval](objects.md#approvals), and what an [agent](agents.md) wrote are not linked by themselves either.

## Areas

Every document belongs to one area of your life. You start with family, home, work, interests, health and
money. To change them, open **Settings** on your 2mem page. For each area you write a few words about it, and choose whether every AI can read
it or it is **Confidential**. You can add areas and remove them there. When you open a confidential area, 2mem asks once more. If you remove
one, the documents still in it stay confidential until they get another area.

All settings are also one text, which you reach from the bottom of that page. Most people never need it.

The list is in `_meta/settings.md`, one of two small files 2mem adds to your documents. The other, `README.md`, only explains the
folders. You can skip both during the setup, or delete them on GitHub later. Without the settings file your AI can
still save documents, using any area name that fits, and the areas health and money stay confidential.

To add the files later:

1. On your 2mem page, open **Help**, and press **choose your documents repository again**.
2. Did you skip the files during the setup? Then press **Add the two files after all**.
3. Press **I have chosen it: look again**.

## Types and status

Your AI chooses a type for each document. There are ten, and each answers one question:

| Type | What it answers |
|---|---|
| **concept** | What is this, and why does it matter? |
| **procedure** | How do I do this, step by step? |
| **reference** | What is the size, the number or the fact? |
| **specification** | What should be made, and how should it be? |
| **decision** | What did I choose, and why? |
| **profile** | Who or what is this person, place, group or product? |
| **analysis** | What did we find when we looked into it? |
| **narrative** | What do I tell an audience, such as in a talk or an article? |
| **record** | What happened, and when? |
| **original** | What did someone else write, word for word? |

Your 2mem page explains them too, with an example of each: open **Settings**, then **Document types**. Need another one?
[Make your own](own-types.md).

**Originals are left out of ordinary search results.** Your AI is told how many match, and can then search in them. An original also comes
up when you ask for it by its exact title.

A document also has a status:

- **draft:** not checked yet. A new document usually starts like this.
- **stable:** you can rely on it as it is.
- **deprecated:** out of date, and kept for its history. It comes lower in searches.
- **unfinished:** only the first part of a long text. The rest is not saved yet.

To change it, tell your AI: "Mark the garden plan as stable."

## Confidential documents

Health and money start out confidential. You can mark any other area or a single document as confidential too.
Ordinary answers leave these documents out.

To let an AI ask for them, open **AIs** on your 2mem page and press **Let it ask me** next to that AI. It then tells you when confidential
documents also match, and each time you can open them for one hour, for that AI only. Until you press it, an AI cannot ask for them,
and searches do not tell it that they match. While they are open, search results mark each one as
confidential, and your 2mem page says at the top which AI has them open and until when, with a button to close them.

Decide this for each AI: what it reads is kept under that company's own privacy rules. Google, for example, says people may read some
Gemini chats.

This prevents surprises, such as a medical document turning up in a chat about dinner. It is not a vault. What an
AI has read stays in that conversation, and anyone who can sign in to your GitHub or your Cloudflare can read everything.

## Locked documents

Say "lock this document" for a document that should stay as it is, such as a signed agreement or a letter. Locking happens at once.
After that, any change, and unlocking it again, needs your Yes on your 2mem page. Your AI is told the document is locked and how to
unlock it. Ask "which documents are locked?" to see them all. One thing still happens by itself: when you rename another document,
links to it inside a locked document get its new address, so they keep working. The words you see stay the same.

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

**A whole type or area at once.** Everything is normal until you say otherwise. On your 2mem page, open **Settings**, and under **What comes
first in searches** open **Choose by area or by type**. Each one can be normal, higher, lower or left out, and it counts from your next
search. A document that has its own search priority keeps it. For one document that should stay normal, say "give it a normal search
priority".

An area that is left out is still searched when you ask for that area by name. When both fit, what you chose for the area counts, not what
you chose for the type.

## Your tasks

2mem can keep your tasks as well, so that every AI works from the same list. Switch it on in your settings: [Tasks and other objects](objects.md).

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

Already have markdown files? The easiest way is to give them to your AI and ask it to save them: it puts each one where it belongs.

For a large collection, you can put the files in your documents repository yourself, with git or by uploading them on GitHub. Each file
needs two things. It has to be in the folder of its type, such as `record`, `decision` or `reference`. An original goes in `_originals`.
And it needs a few lines at the top, between two lines of `---`, that give its type, title, description, status and area:

```
---
type: record
title: Roof repair
description: what was done to the roof, and when
status: draft
area: home
---
```

The area is one of those in your settings. An original needs two more lines: `creator`, who made it, and `rights`, how it may be
used. 2mem adds a line `id` itself, the first time the document is changed. Until then the document can be found and read, but your AI may
count it among the ones that need fixing.

Your AI can write these lines for you, one file at a time. A file outside these folders is not read, and your 2mem page lists it. A file
without the lines at the top is treated as confidential until it has them.

2mem reads the files by itself, about 20 a minute, and then learns their meaning for search. For a large collection that can take
a few hours. You do not have to keep a page open for it. Your AI is told how far it has got, and can be used meanwhile.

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

Say "undo that", or "bring back the garden plan from last week". Every version is kept, also of deleted documents. When you bring back an
earlier version, the document keeps the title it has now. If a document it was linked to is gone, that link is left out, and your AI
tells you. When a deleted document no longer fits, because its area or its name is gone, your AI can bring it back with another one.

## Updates

Nothing updates by itself. Your AI tells you when there is a new version, and [a few clicks on GitHub](update.md) put it in place.

After an update, 2mem checks that all your documents are still there and the same, and the first AI you use tells you the result. It
also [checks regularly](regular-check.md), and then speaks up only when something is wrong. An update went badly? [Go back to the
version before](help.md#going-back-to-the-version-before).

Want an email as well? Open [2mem on GitHub](https://github.com/brandonmead/2mem), press **Watch**, then **Custom**, and tick
**Releases**.

## Stopping

**One AI:** press **Disconnect** on your 2mem page.

**Everything:**

1. First download your documents. Open their repository on GitHub, press **Code**, and then **Download ZIP**.
2. In Cloudflare, delete the `2mem` service, its database, and its storage under **Workers KV**, called `2mem-waiting`.
3. On GitHub, open [your installed apps](https://github.com/settings/installations) and uninstall the 2mem connection you named during
   the setup. Uninstall **Cloudflare Workers and Pages** too, unless you use it for something else.
4. On GitHub, delete your copy of the 2mem program, usually named `2mem`: open it, then **Settings**, and scroll to the end.

Your documents stay on GitHub as ordinary files, with their history. You can keep them, or delete that repository in the same way.

## Limits

Meant for one person. On the free accounts it handles thousands of documents and hundreds of uses a day. One document can be
very long: documents of two million characters worked in our tests. Your AI reads a long document in parts, and can add at most
about 40,000 characters in one save. If 2mem ever cannot read a document, it sets that document aside so the others keep
working, and your 2mem page lists it: split it into smaller documents on GitHub, and it comes back by itself.

A list of more than 25 documents comes in pages. Your AI is told there are more, and asks for the next page.

Search looks for your words in every document, and also for documents that mean the same thing. In a very large collection
that second part covers only the documents changed most recently. Your AI is then told to say so, and how far back
it looked. To find something older, use words that are in the document, or name an area, type or tag.

Documents can be in any language. In languages written without spaces, such as Chinese and Japanese, search by
words finds little, so finding documents there relies on the search by meaning.

If you ever reach a daily limit, 2mem says so and works again the next day. Nothing is charged.
