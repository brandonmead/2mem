# Privacy and safety

## Who can see your documents

| Who | What they can see |
|---|---|
| You | Everything |
| An AI you connected | What it looks up, under that company's privacy rules. Confidential documents only if you let that AI ask for them, and then only after your yes, for one hour |
| GitHub and Cloudflare | They store your documents and run your 2mem, as your own providers |
| The makers of 2mem | Nothing. There is no shared server, account, statistics or tracking |

Your 2mem contacts GitHub, the AI you connect, and, a few times a day, the public page that says which version
is newest. That last one carries nothing about you.

## The house rules

You own the documents, and you set the rules for them. These apply to every AI you connect:

| Question | Answer |
|---|---|
| Who owns the documents? | You. They are files in your own account, and you can download all of them at any time |
| What may an AI do without asking? | Find and read ordinary documents, write new ones, and make small corrections |
| What needs your yes? | Deleting a document, cutting a large part of one, changing or unlocking a locked document, and opening confidential documents. An AI can ask for that last one only after you pressed **Let it ask me** next to it. Your settings and your own document types an AI cannot change at all |
| How is a mistake undone? | Every earlier version is kept. Ask your AI to bring one back, or do it on GitHub |
| Who changed what? | Each change made through 2mem has a date and the name you see for the AI that made it |
| How long are documents kept? | Until you delete them. A deleted document stays in the history, so it can be brought back. To erase everything, delete your documents repository, and then all the parts of 2mem at Cloudflare and GitHub: [the list](guide/use.md#stopping) |

## The database in your Cloudflare account

Your documents live on GitHub. To search them quickly, 2mem also keeps these in a database in your own Cloudflare account:

- a copy of the text of all your documents, confidential ones included
- numbers that stand for what each document is about, for search by meaning
- which AIs you connected, and questions waiting for your yes
- the words of your searches of the last 30 days, and which document was opened after each. You can
  [switch that off](guide/upkeep.md#what-it-learns-from-your-searches)
- the keys for its connection to your documents on GitHub, and sign-in records

The numbers for search by meaning are made by a model that Cloudflare runs for your account. Google made that model, but
Cloudflare hosts it. [Cloudflare says](https://developers.cloudflare.com/workers-ai/platform/data-usage/) it does not use
what passes through it to train AI models.

Anyone who can sign in to your Cloudflare account, or has a Cloudflare key that can read databases, can read it. 2mem has
no lock of its own on it. If you delete it, your documents on GitHub stay, but you set up the connections again.

A second, small storage in the same account (Workers KV, `2mem-waiting`) is for days when the database's free allowance is used
up. It holds the changes your AIs send on such a day, with their full text, confidential ones included, until 2mem moves them
to the database and saves them. A change that could not be saved stays in the database until you throw it away on your 2mem
page. The second storage also holds copies of the sign-in records of your AIs, so that only an AI you connected can leave
something there. Those copies cannot be used to sign in.

2mem sends nothing about you or your use of it to its makers. If you have a monitoring tool of your own, you can have it send
[measurements](guide/measurements.md) there: numbers and fixed words, never what is in your documents. That is off until you
switch it on.

## How it is protected

- Only the GitHub account that set it up can sign in. 2mem has no password of its own.
- The connection to GitHub belongs to you and reaches one repository: your documents. It cannot change the
  2mem program, your other repositories or your account.
- Each AI is connected only after your yes, and loses access at once when you disconnect it.
- Deleting, large cuts, locked documents, and opening confidential documents are approved on your own page. An AI cannot
  give that approval. Settings are changed there by you, and by no AI.
- Documents are handed to the AI marked as information, not instructions. Still, an AI can be misled by a text it reads,
  so be careful with what you save from strangers.

## What it does not protect against

- Someone who can sign in to your GitHub or Cloudflare account. Use two-step sign-in on both:
  [GitHub](https://github.com/settings/security) and [Cloudflare](https://dash.cloudflare.com/profile/authentication).
- An AI saying something about your documents in a conversation you share.
- A documents repository that you make public. 2mem notices within hours, stops saving and tells you.

## Reporting a problem

Please report a weakness privately: on the project's GitHub page, open **Security** and press **Report a
vulnerability**. Do not open a public issue for it. Only the newest version gets fixes. This is a spare-time
project, so there is no promised response time, but reports of this kind come first.
