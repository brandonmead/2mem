# Set up your 2mem

Four steps, about 15 minutes, on a computer. Most of it is pressing a button and waiting. You need an email address.

Your notes and your 2mem each need a home that belongs to you, so you will have two free accounts:

| Account | What it is for |
|---|---|
| **GitHub** | Keeps your notes, as files, with every earlier version |
| **Cloudflare** | Runs your 2mem, so your AI can reach the notes |

You sign in to Cloudflare with GitHub, so there is one password to remember.

## 1. Make a private place for your notes

1. **[Open GitHub with the form filled in](https://github.com/new?name=my-notes&visibility=private&description=The%20notes%20my%20AI%20remembers)**.
   Sign in, or choose **Create an account** first and then press this link again.
2. Check that it says **Private**. If it asks for a hash algorithm, choose **SHA-1**. Press **Create repository**.

You see an almost empty page. That is right. You can close it.

## 2. Start your own 2mem

1. Press this button:

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/brandonmead/2mem/tree/main/service)

2. Cloudflare opens. Choose **Continue with GitHub**. If you have no account yet, this makes a free one.
3. If Cloudflare asks to connect to GitHub, agree. It asks for this so it can put a copy of the 2mem
   program in your GitHub.
4. Keep the names it suggests. If there is a **Private** choice for the copy, leave it on. Press **Deploy**.
5. Wait until it says it is finished. This can take five minutes.
6. Press the address it shows, which ends in `workers.dev`. Keep it as a bookmark: it is your 2mem page.

Did the button fail? [Do this step by hand](setup-by-hand.md).

## 3. Connect your notes

Your own 2mem page leads you through this, and remembers where you stopped.

1. Press **Connect my GitHub**. GitHub shows a form that is already filled in. Press its green button.
   The name is only for you. If GitHub says it is taken, add your own name to it.
2. Press **Choose my notes repository**. Choose **Only select repositories**, pick `my-notes` and nothing
   else, and press **Install**.

## 4. Add it to your AI

- **Claude:** press the link on your 2mem page, then **Add**, then **Connect**. Your 2mem asks for your yes.
  Use a personal Claude account if you can. In a Team or Enterprise account only an owner can add it, under
  **Organization settings**, **Connectors**. Everyone in the account then sees it in their list, although only you can sign
  in to it. So each person who uses 2mem gets a connector of their own, named for them, such as "2mem Sam", with their own
  2mem address. Each person then presses **Connect** on their own one. Using Claude in two accounts, such as a personal one and
  one for work? Connect both: your 2mem asks whether it is the same account or another one, and keeps them apart.
- **Gemini:** on a computer, open **Settings**, then **Connected Apps**, and add a custom app with the address your
  2mem page shows. Google offers this to adults in the United States, in English, with a personal account.
- **ChatGPT** (not tried out yet)**:** on a computer, open [Plugins](https://chatgpt.com/plugins), press **+**, then **Add custom
  MCP server**. Name it 2mem, paste the address, choose **OAuth**, press **Create as a plugin** and install it.
- **Grok** (not tried out yet)**:** open [Connectors](https://grok.com/connectors), choose **New Connector**, then **Custom**, and
  paste the address.

Then go back to your 2mem page for a quick test. It gives you a sentence to send to your AI, and tells you when your
first note has arrived.

The first time, your AI may ask whether it may use each tool. You can always allow finding, reading, creating
and updating. Deleting is asked again on your own 2mem page, whatever you choose there. [What your AI may do, and how to
change it](permissions.md).

Does the page say **Congratulations**? Then everything works.

## Recommended, if you have not done it yet: two-step sign-in

Anyone who can sign in to your GitHub or Cloudflare account can read your notes. With two-step sign-in, a stolen password
is not enough: they would also need your phone or your fingerprint.

- [Turn it on for GitHub](https://github.com/settings/security), under **Two-factor authentication**.
- [Turn it on for Cloudflare](https://dash.cloudflare.com/profile/authentication), under **Authentication**. If you sign
  in there with GitHub, Cloudflare sends a code to your email first.
- Keep the backup codes they give you somewhere safe, away from your phone. They let you in if you lose it.

You are done. Next: [your first day](first-day.md).
