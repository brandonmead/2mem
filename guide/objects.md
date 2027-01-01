# Tasks and other objects

2mem can also keep the things you and your AIs work with, as **objects**. The first of them are your tasks: what has to be done, who has
the next move, and what was promised for when. All your AIs then work from the same list. Assignments, approvals, connections, roles and
grants are objects too. An object is a kind of thing, such as a task, and each single task is a **record** of it. They are off until you
switch them on, and without them nothing changes.

## Switch them on

1. Open your 2mem page and press **Objects** in the menu at the top.
2. Press **Switch on objects and the log**.

You can also do it under **Settings**, where you switch them off again.

## On your page

**Objects** shows your tasks side by side: to do, being worked on, waiting, and done in the last 7 days. Add a task at the top. Under each
task are buttons for the next step, such as **Start** and **Done**, and under **Change** you give it a day, an importance, or the name of
who has the next move. Below the columns is a link to all finished and dropped tasks. When you add a task you finished before, such as
"Pay the rent", 2mem puts that one back on your list, with the new day. The tabs lead to your assignments, approvals, connections, roles and grants, with a button to add one.

**In order**, at the top of the same page, shows all your open tasks in the order in which your AIs take them. To put them in an order of
your own, type a number at a task and press **Move**. Number 1 comes first. The task that had that number, and those after it, move down by
one: 3 becomes 4. When a task is done or dropped, the ones after it move up. A task without a number is in your **backlog**: it is on the
list, but not in your order yet. A task you open again starts there too.

**Only you change this order.** The day a task is due is something else, and never moves it. What is late or due in the next 7 days, and is
not among your first five, is shown above the list, so that you can decide. An AI can suggest a better place too.

**Home** shows the tasks that cannot wait: first what is late, then the first five of your own order, what is due in the next 7 days, what
is being worked on, what has waited for more than two weeks, and what is of high importance.

**Log** shows [what happened](#what-happened), day by day.

## What you can say

- "Add to my tasks: call the plumber, by Friday."
- "What should I do now?"
- "I am waiting for Ann to send the contract."
- "The roof is done."
- "Put the roof first." or "Put the roof between the fence and the taxes."
- "Show me the board."

Your AI adds and changes tasks with a permission of its own, **Save record**. So it can do that without asking, also when it has to ask you
before every new document. See [What your AI may do](permissions.md#three-setups-to-choose-from).

**What should I do now** is answered from the tasks themselves. The ones you put in an order of your own come first, in exactly that order,
and what is late says so in its place. The backlog follows: past the promised day, waiting for more than 14 days, promised for the next 7
days, being worked on, next, waiting, and last what an AI suggested. Within each of these groups, high importance comes first.

Your page and your AIs always count 1, 2, 3. When an AI may not see your confidential tasks, it sees a gap where one of them is, but not
what it is. In the file of a task, the line `rank` can be a number such as 2.5: it only sorts, so that a move changes one file and not all of
them. [An agent](agents.md) can suggest a place, but not take one.

**The board** shows the same tasks side by side: suggested, to do, being worked on, waiting, and finished in the last 7 days. You can ask for
one area, or for what one agent works on.

**What is stuck** shows from version 2.0.5: lists say since when a task is in its state, whatever was written in it since. Ask for example
"which tasks are in the same state since before December?"

## The six kinds of object

| Type | What it is for |
|---|---|
| **item** | A task: its state, who has the next move, the promised day, its importance, its place in your own order, and the AI that works on it |
| **assignment** | [One piece of work handed to one AI](#assignments-work-you-hand-to-an-ai), or to one session of it, and what came of it |
| **approval** | Your yes to exactly one version of a document. When the document changes, that yes no longer counts for it |
| **connection** | A service that an AI uses, whether it works, and where its key is kept. Never the key itself |
| **card** | The instructions for a role, such as a researcher |
| **grant** | What [an agent](agents.md) may see and change, and until when. It counts once you said yes to it on your 2mem page |

They are files in your own repository, like all your documents. For things of another kind, such as clients or recipes, make
[a type of your own](own-types.md).

## A task and its states

A new task starts as **queued**, or as **suggested** when it comes from [an agent](agents.md). One that you are working on or waiting for
already can start as **active** or **waiting**.

| From | It can go to |
|---|---|
| suggested | queued, dropped |
| queued | active, waiting, done, dropped |
| active | queued, waiting, done, dropped |
| waiting | queued, active, done, dropped |
| done | active, queued |
| dropped | queued |

2mem checks this on every save, whichever AI makes it.

## Assignments: work you hand to an AI

A task is something you have to get done, also when somebody else does it for you. An **assignment** is one piece of work that goes straight
to one AI, or to one session of it. One AI can hand it to another, and your list of tasks stays yours.

- "Hand this to the session on my Mac: run the tests for the new version."
- To the other AI: "Is there any work for you in 2mem? You are the session on my Mac."
- "What came back?"

| Field | What it means |
|---|---|
| **to** | The agent or session that does it. This cannot be changed later: make a new one instead |
| **from** | Who handed it over |
| **for_task** | The task it serves, if there is one. It then also shows when you open that task |
| **key** | What this run is for, such as the version of a document. A new key means new work, and nobody does one again that was reported already |
| **done_when** | How to tell that it is finished |
| **results** | Where the output and any files are |
| **stop_reason** | Why it was stopped while it was running |
| **sent_back** | How often it was sent back. 2mem counts this itself |

| From | It can go to |
|---|---|
| sent | accepted, cancelled |
| accepted | running, cancelled |
| running | returned, failed, and cancelled only with a reason |
| returned | done, sent |
| failed | sent, cancelled |

Work that is running is not stopped without a reason. Work that came back can be sent back once. If it has to go back again, 2mem asks you
first, so that two AIs do not go on like that for ever.

An assignment is not a message: the other AI sees it when it looks. [An agent](agents.md) that may write in the area of the assignment says
by itself how far it is and where the results are. What it was asked to do, it cannot change.

## Approvals

Ask your AI: "Ask me to approve this plan." It makes an approval for the version you are talking about. You get a link to your 2mem page,
which shows the text, and only your yes there gives the approval. No AI can give one.

When the document changes afterwards, the approval stays in the list, marked as being for an older version: that yes no longer counts. Ask
for a new one if you still agree.

## What happened

While objects are switched on, 2mem writes down what happens: who saved, suggested or asked for what, what was refused and why, and what you
changed on your 2mem page. Press **Log** in the menu of your 2mem page to read it, and choose what to see, such as only what was refused.
Or ask your AI "What happened yesterday?" or "What was refused this week?".

- Reading and searching are not written down. Only when an agent was refused something it wanted to read, that is.
- What concerns a confidential document is listed as "something confidential", unless you have opened those documents to that AI. That is also
  so for what was written down before you made it confidential. The files in your repository keep the old lines, and your AIs do not see them.
- The page and your AIs show the last 90 days. Once a day, 2mem also puts the day before into a file of its own in your repository, in
  `_meta/events/`, and those stay. No AI can change them.

## Your own steps

You can set stricter steps, for all tasks or for one area, such as "work for a client is only done after I approve it". See
[a process of your own](own-types.md#a-process-of-your-own).

## Switch them off again

On your 2mem page, open **Settings**, choose **Off** under **Objects and log**, and press **Save**. Your tasks stay, and your AIs still find them and can still change them. The kinds of document you never used are
no longer offered, and 2mem stops writing down what happens, except what your agents do.

If you [go back to a version before 1.4.0](help.md#going-back-to-the-version-before), these documents are not found there. Nothing happens to
them on GitHub, and they are back as soon as you return to the newer version. The same page says how.
