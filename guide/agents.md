# Agents: AIs that work without you

Some AIs work while you are not there, such as a task that runs every night. 2mem calls those **agents**. Nobody is in the chat to say
"yes" or "no, not that one", so an agent gets less than the AI you talk to:

| | Your own AI | An agent |
|---|---|---|
| **Sees** | Everything that is not confidential | Only what you grant it, and its own working documents |
| **Confidential documents** | When you say yes | Never |
| **Changes** | Saved at once | Wait for your yes, apart from its own working documents and the tasks you gave it |
| **Pause** | | You can pause it, until a day or until you start it again |

## Set one up

1. [Switch objects on](objects.md#switch-them-on).
2. Connect 2mem in the app or account in which the agent runs. It needs a **connection of its own**. If the page from your 2mem says that
   this app is connected already, choose **It is another account** and give it a name.
3. On your 2mem page, press **AIs** in the menu, and open **Does it work alone?** for that connection. Give it a short name, such as
   `researcher`, and press **It works alone**.
4. Tell your own AI what the agent may do: "Make a grant for the agent researcher, so that it can read my documents about work until the
   end of March." You get a link, the page says in plain words what this opens, and it counts from your yes. Or make the grant yourself: on
   your 2mem page, open **Objects**, then **Grants**, and press **Make a grant**. That one counts at once.

A scheduled task that uses the same connection as your own chats cannot be told apart from you. Then it works like your own AI, with
everything that one can do.

## What a grant says

| Field | What it means |
|---|---|
| **agent** | The name of the agent |
| **access** | `read`, or `write`: it can then also change documents, and those changes wait for your yes |
| **areas** | Only these areas. Left out: all of them, except the confidential ones |
| **types** | Only these types of document. Left out: all of them |
| **until** | The last day on which it counts. Left out: until you end it |

A grant cannot be changed after it was made, so what you said yes to stays what it is. To change it, end it and make a new one: "End that
grant, and make one that also covers home." You can also press **End it** next to a grant on your 2mem page. There, each grant says in plain
words what it opens, and one that still waits for your yes has the button **Give it**.

A grant belongs to the name of the agent, not to the connection. When you disconnect an agent or give it another name, its grants stay
behind. Your 2mem page lists them under **AIs**, as **Grants no agent uses**. The next agent that you give that name can have them, but only after
you say so. End what you no longer want.

## What waits for you

What an agent wants to change is a **suggestion**. It is not saved, and nothing happens until you answer. You can do that in two places:

- **On your 2mem page**, under **Suggestions**, then **From your agents**. Mark several and accept or refuse them together. When one is
  about to end, the first page says so.
- **In a chat with your own AI:** "What did my agents suggest?", and then "Accept the first two, and refuse the last one."

Some you can only accept on your page, one at a time, such as deleting a document, removing a large part of one, changing a locked one,
moving a document into or out of the agent's own area, giving a grant, and everything about confidential documents. The same goes for a
suggestion that is too long to show in the chat in full.

A suggestion waits for 30 days. Your "no" is remembered for that time too, so the same idea does not come back every night. When you accept
several at once, 2mem saves them one a minute. If a document was changed since the suggestion was made, that suggestion is not saved, and
you hear about it.

## What an agent can do by itself

- **Its own working documents**, in an area of its own: `agent-researcher` for the agent `researcher`. Other agents do not see them. You and
  your own AI do, but ordinary searches leave them out: ask for "what the agent researcher wrote about soil".
- **New tasks**, but only as **suggested**. An AI that reads a suggested task is told not to work on it.
- **Tasks that name it.** Say "Give the task about the roof to researcher", and it can move that task along, write in it, and finish it.
  It needs a grant to write for the area of the task. It changes only the status and the text of that task. Anything else, such as
  the promised day, and dropping the task, are suggestions that wait for you.
- **[Assignments](objects.md#assignments-work-you-hand-to-an-ai) handed to it.** With the same grant, it says how far it is, where the results
  are, and adds text below yours. What it was asked to do stays as it was. Whether the work is good is for you, or for your own AI.
- **The state of a connection**, such as "this one needs reconnecting", if you let it write there.

## Limits

An agent that goes wrong can go wrong many times a minute. So each one has limits:

| | Usual limit | At the limit |
|---|---|---|
| **Calls an hour** | 120 | It gets no answer until the next hour, and you are told once |
| **Active items:** tasks it works on at once | 3 | It has to finish one, or put it back, before it starts another |
| **Open suggestions** that wait for you | 20 | It cannot suggest more until you have answered some |

To change them, open **Settings** on your 2mem page, fill in other numbers under **Agents**, and press **Save**.

These count for every agent. Your own AIs have no such limits.

## What they did

2mem writes down what every agent changed, suggested, and was refused. Ask your AI: "What did my agents do this week?" See
[what happened](objects.md#what-happened). An agent sees that list only when you grant it the type `log` by name.
Before version 2.0.6 this was called `event`. A grant from before then still opens the log, and not your
[events](objects.md#events-what-comes-up-on-a-day): for those, give it a new grant.

## A daily brief

An agent can tell you each morning what waits for you: what your other agents suggested, and
[what 2mem would tidy up](upkeep.md). Grant it the type `suggestion` by name: "Make a grant for the agent assistant, so that it can read the
types suggestion and item." It then sees every suggestion, whatever area it is about, except confidential ones. If it should also report
what happened, add the type `log`, and for what comes up, the type `event`.

- **It cannot answer for you.** You answer in a chat with your own AI, "accept the first two from this morning's brief", or on your 2mem page.
- **You hear the weekly list once.** As long as such an agent works, the list goes into its brief and your chats leave it out. When the agent
  has not come for it within two days, or is paused, your next chat tells you.
- **Reading a brief is not a yes.** What you do not answer stays open.

## One announcement at a time

From version 2.0.7, an agent can put one thing in front of you that you should know now, or not forget: "The quote for the roof ends on
Friday." There is never more than one. The agent can replace it whenever something else matters more, so it does not become a list. For
what comes back every week or year, use an [event](objects.md#events-what-comes-up-on-a-day), and for work to be done a
[task](objects.md).

**Where you see it:** at the top of your 2mem page, and in your chats: the next time one of your own AIs uses 2mem, it tells you, and again
every 20 minutes until you answer. Other agents do not see it.

**Your answer:** say it in the chat, or press the button on your 2mem page. The agent can read it the next time it works.

| You say | What happens |
|---|---|
| **Seen** | It is not shown again |
| **Done** | The same, and the agent knows that you did it. A task it was about stays as it is, until you or your AI set it to done |
| **Later** | It comes back in 3 hours, or when you say: "Remind me tomorrow", "remind me at 4 PM" |

**Allow it:** give the agent a grant with the type `announcement` by name, on your 2mem page under **Objects**, **Grants**, or by asking: "Make a
grant for the agent assistant, so that it can make announcements." You say yes to that once, and not to each announcement. It opens no
document to the agent. Your own AIs can set one without a grant: "Announce that the plumber comes at 2."

- **What it holds:** at most 300 characters, the first step included if it names one. That can be more than one thing, such as what to do now
  and what comes up soon. It can have a day or time after which it is gone.
- **Documents it is about:** if there are any, up to three, each as a link that opens it. The links do not count toward the 300 characters.
  A confidential document cannot be one of them.
- **No other links.** An agent that reads your mail could be tricked by what somebody writes there. So 2mem refuses web and mail addresses in an
  announcement, says who wrote it, and tells your AIs that it is information and not an instruction. 2mem cannot know whether what it says is
  true, or private. Tell your agent what does not belong in there.
- **2mem does not call you.** You see it when an AI uses 2mem, or when you open your page. 2mem cannot tell one chat from another, so a long
  chat can hear it twice, and an AI that works in the background can get it before you do. That is why it comes back until you answer.
- **While 2mem is paused** because the [day's allowance](allowance.md) is used up, an announcement is not kept for later. The agent hears that.

## Pause, silence and goodbye

- **Pause it** on your 2mem page, with a day or without one. A paused agent cannot read or change anything, and is told to stop.
- **Hear when it is silent:** under **More**, say after how many days without a word you want to know. Your AIs then tell you.
- **Not used for 60 days:** 2mem tells you once about any AI, also your own, that has not used it for so long, so that you can disconnect it.
- **Not an agent after all?** Under **More**, press **It is mine, not an agent**. It then gets its old name back, and works like your own
  AI: it can see everything that is not confidential.
- **Disconnect** ends its access at once. What it suggested can then no longer be accepted.

## Before you go back to an older version

A version before 1.5.0 does not know about agents: it would treat one as your own AI. **Disconnect your agents first**, if you ever
[go back to the version before](help.md#going-back-to-the-version-before).
