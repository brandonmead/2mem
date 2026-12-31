# Keeping your documents tidy

Once a week 2mem looks through your documents for what could be tidied. It changes nothing by itself. What it finds is a short list, and
you say yes or no to each point. The next answer of your AI tells you about a new list, once. If you have an agent that writes you a
[daily brief](agents.md#a-daily-brief), the list goes there instead.

## Answer the list

- **On your 2mem page**, under **Suggestions**, then **Tidying up**. Mark what you agree with, and press **Do what I marked**.
- **In a chat:** "show me the suggestions in my 2mem". Then say which ones you want.

What you leave open stays on the list. A **no** counts for good: 2mem does not suggest the same thing again. When a document changed in the
meantime, 2mem looks at it again before it suggests anything.

Two kinds are only on your 2mem page, because they change the most: putting documents together, and splitting one. You see what it is about
before you say yes.

## What it looks for

| What 2mem finds | What it suggests |
|---|---|
| An ordinary document comes before one of your main documents, when you ask for the main one by name | Give the other one a lower search priority |
| You often search with a word a document does not have, and open that document | Add the word as another name of it |
| You ask for something again and again, and nothing fits | Save an answer. Only you know it |
| Old documents turn up in searches and nobody opens them | Leave them out of searches |
| A document is always among the results and never opened | Give it a lower search priority |
| Two tags that are nearly the same word | Use one of them |
| A draft nobody has changed for 60 days | Mark it as stable |
| A document says that another one has replaced it, and still counts as current | Mark it as deprecated |
| Three to six short documents about related things | Put them together in one |
| A very long document | Split it at its headings |
| Two documents say nearly the same | Compare them with your AI, and keep one |
| A description no longer fits its text | Write a new one with your AI |

It also looks what documents without any link are close to, and adds that to the **Links** under **Suggestions**.

There are never more than ten open suggestions, and not more than two of a kind. With fewer than 20 documents there is nothing to do.

## What it leaves alone

Confidential documents, locked ones, originals, your tasks and approvals, and the working documents of [agents](agents.md). Nothing about
those is ever on the list.

## Is anything lost?

No. When documents are put together, each becomes a section with all of its text. The old titles still find it, and links lead to the new
place. When a document is split, each part gets a document of its own, and a link stays where it was. The versions before are in the
history, and the answer says how to go back.

## What it learns from your searches

For the points about searches, 2mem keeps the words of each search, the first ten results, and which of them was opened. That stays in
your own database for 30 days. It is not kept while your confidential documents are open, nor when an agent searches.

## Change it

On your 2mem page, open **Settings**. Under **Checks and tidying up** you choose:

| Setting | What it does |
|---|---|
| **Look for what could be tidied up** | Every week, every month or never. Every week until you change it |
| **Learn from searches that found the wrong thing** | With **No**, searches are not kept, and what was kept is deleted within the hour |
| **Link documents by itself** | With **Yes**, 2mem makes the link when a new text has the exact title of one other document, of two words or more. With **No**, it only suggests it. **Yes** until you change it. The text itself does not change, and a link you take away stays away. Never done for confidential or locked documents, or for what an agent wrote |

Press **Save**. An AI cannot change these. The work is done in small steps while nothing else has to be done, and waits when
[most of the day's allowance](allowance.md) is used.
