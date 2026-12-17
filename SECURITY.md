# Privacy and safety

## Who can see your notes

| Who | What they can see |
|---|---|
| You | Everything |
| An AI you connected | What it looks up, under that company's privacy rules. Confidential notes only after your yes |
| GitHub and Cloudflare | They store your notes and run your 2mem, as your own providers |
| The makers of 2mem | Nothing. There is no shared server, account, statistics or tracking |

Your 2mem contacts GitHub, the AI you connect, and, a few times a day, the public page that says which version
is newest. That last one carries nothing about you.

## The house rules

You own the notes, and you set the rules for them. These apply to every AI you connect:

| Question | Answer |
|---|---|
| Who owns the notes? | You. They are files in your own account, and you can download all of them at any time |
| What may an AI do without asking? | Find and read ordinary notes, write new ones, and make small corrections |
| What needs your yes? | Deleting a note, cutting a large part of one, changing or unlocking a locked note, changing your settings, and opening confidential notes |
| How is a mistake undone? | Every earlier version is kept. Ask your AI to bring one back, or do it on GitHub |
| Who changed what? | Each change made through 2mem has a date and the name you see for the AI that made it |
| How long are notes kept? | Until you delete them. A deleted note stays in the history, so it can be brought back. To erase everything, delete the repository on GitHub and your 2mem on Cloudflare |

## The database in your Cloudflare account

Your notes live on GitHub. To search them quickly, 2mem also keeps these in a database in your own Cloudflare account:

- a copy of the text of all your notes, confidential ones included
- numbers that stand for what each note is about, for search by meaning
- which AIs you connected, and questions waiting for your yes
- the keys for its connection to your notes on GitHub, and sign-in records

The numbers for search by meaning are made by a model that Cloudflare runs for your account. Google made that model, but
Cloudflare hosts it. [Cloudflare says](https://developers.cloudflare.com/workers-ai/platform/data-usage/) it does not use
what passes through it to train AI models.

Anyone who can sign in to your Cloudflare account, or has a Cloudflare key that can read databases, can read it. 2mem has
no lock of its own on it. If you delete it, your notes on GitHub stay, but you set up the connections again.

## How it is protected

- Only the GitHub account that set it up can sign in. 2mem has no password of its own.
- The connection to GitHub belongs to you and reaches one repository: your notes. It cannot change the
  2mem program, your other repositories or your account.
- Each AI is connected only after your yes, and loses access at once when you disconnect it.
- Deleting, large cuts, locked notes, settings, and opening confidential notes are approved on your own page. An AI cannot
  give that approval.
- Notes are handed to the AI marked as information, not instructions. Still, an AI can be misled by a text it reads,
  so be careful with what you save from strangers.

## What it does not protect against

- Someone who can sign in to your GitHub or Cloudflare account. Use two-step sign-in on both:
  [GitHub](https://github.com/settings/security) and [Cloudflare](https://dash.cloudflare.com/profile/authentication).
- An AI saying something about your notes in a conversation you share.
- A notes repository that you make public. 2mem notices within hours, stops saving and tells you.

## Reporting a problem

Please report a weakness privately: on the project's GitHub page, open **Security** and press **Report a
vulnerability**. Do not open a public issue for it. Only the newest version gets fixes. This is a spare-time
project, so there is no promised response time, but reports of this kind come first.
