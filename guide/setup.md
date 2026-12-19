# Set up your 2mem

Four steps, about 15 minutes, on a computer. Most of it is pressing a button and waiting. You need an email address.

Your documents and your 2mem each need a home that belongs to you, so you will have two free accounts:

| Account | What it is for |
|---|---|
| **GitHub** | Keeps your documents, as files, with every earlier version |
| **Cloudflare** | Runs your 2mem, so your AI can reach the documents |

You sign in to Cloudflare with GitHub, so there is one password to remember.

Steps 1 and 2 happen from this page. Step 2 makes **your own 2mem page**, at an address ending in `workers.dev`, and from then on
that page leads you through the rest. Each link to GitHub or Cloudflare opens in a new tab. Keep this page open, and come back to
it after each step.

## 1. Make a private place for your documents

1. **[Open GitHub with the form filled in](https://github.com/new?name=my-docs&visibility=private&description=The%20documents%20my%20AI%20remembers)**.
   Sign in, or choose **Create an account** first and then press this link again.
2. You may change the **Repository name** and the **Description**. Leave everything else as it is, and check it against this list:

   | Setting | Should be |
   |---|---|
   | Owner | Your own account, not an organization |
   | Visibility | **Private** |
   | Template | No template |
   | Add README, .gitignore, license | All off, or None |
   | Hash algorithm, if it asks | SHA-1 |

3. Press **Create repository**. You see an almost empty page. That is right. Close that tab and come back here.

## 2. Start your own 2mem

1. Press this button:

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/brandonmead/2mem/tree/main/service)

2. Cloudflare opens. Choose **Continue with GitHub**, and agree. This signs you in to Cloudflare. If you have no account yet,
   it makes a free one.
3. You see **Create an app** and **Set up your application**. This is the right page, even though it does not say 2mem: the
   commands on it are already filled in. Fill in the rest like this:

   | On the page | What to do |
   |---|---|
   | **Git account** | Open the list and choose your GitHub account. If it offers **New GitHub connection** instead, press it: a **second** GitHub screen opens. That is expected. The first one signed you in, and this one lets Cloudflare put a copy of the 2mem program in your GitHub. Choose **All repositories** there, because Cloudflare needs it to make the copy (step 5 narrows it afterwards), and press **Install & Authorize**. |
   | **Create private Git repository** | Tick it. |
   | **Project name** | It says `service`. Change it to `2mem`. |
   | Build, deploy and preview commands, and the two switches | Leave them as they are. |

4. Press **Deploy**, and wait until it says it is finished. This can take five minutes. Do not press Deploy a second time, and
   do not start again from the button: each time makes another copy. You now have two repositories on GitHub, and that is right: your documents,
   from step 1, and the 2mem program, usually named `2mem`, which holds no documents. Keeping them apart means Cloudflare never
   needs your documents, and updates never touch them.
5. Now take back what Cloudflare does not need. Open [your GitHub apps](https://github.com/settings/installations), press
   **Configure** next to **Cloudflare Workers and Pages**, choose **Only select repositories**, pick the 2mem copy it just
   made, named `2mem`, and not your documents, and press **Save**.
6. Back on Cloudflare, press the address it shows, which ends in `workers.dev`. Keep it as a bookmark: it is your 2mem page.

Did the button fail? [Do this step by hand](setup-by-hand.md).

## 3. Connect your documents

The buttons for this step are on **your own 2mem page**, the `workers.dev` address from step 2, not on this page. It leads you
through, and remembers where you stopped.

**Lost your 2mem page?** Do not press the Deploy button again: that starts a second copy. Instead open the
[Cloudflare dashboard](https://dash.cloudflare.com), choose **Workers & Pages** (under **Compute** in newer menus), press the one
named **2mem**, and press **Visit**, or copy the address ending in `workers.dev`. Sign in with GitHub there, and you are back where
you stopped.

1. Press **Connect my GitHub**. GitHub shows a form that is already filled in. Press its green button.
   The name is only for you. If GitHub says it is taken, add your own name to it.
2. Press **Choose my documents repository**. GitHub starts with **All repositories** chosen. **Change it to Only select
   repositories**, open **Select repositories**, pick the documents repository you made in step 1 and nothing else, and
   press **Install**. 2mem turns away access to more than one repository.

## 4. Add it to your AI

Your 2mem page shows the address to give your AI. It ends in **workers.dev/mcp**, and
has a **Copy address** button. Use that one, not the address of the page itself.

- **Claude:** press the link on your 2mem page, then **Add**, then **Connect**. Your 2mem asks for your yes.
  Use a personal Claude account if you can. In a Team or Enterprise account an owner or admin adds it, under
  **Organization settings**, **Connectors**. Everyone in the account then sees it in their list, although only you can sign
  in to it. So each person who uses 2mem gets a connector of their own, named for them, such as "2mem Sam", with their own
  2mem address. Each person then presses **Connect** on their own one, and says yes on their own 2mem page. Using Claude in two
  accounts, such as a personal one and one for work? Connect both with the same address: your 2mem asks whether it is the same
  account or another one, and keeps them apart.
- **Gemini:** on a computer, open **Settings**, then **Connected Apps**, and add a custom app with the address your
  2mem page shows. Google offers this to adults in the United States, in English, with a personal account.
- **ChatGPT** (not tried out yet)**:** on a computer, open [Plugins](https://chatgpt.com/plugins), press **+**, then **Add custom
  MCP server**. Name it 2mem, paste the address, choose **OAuth**, press **Create as a plugin** and install it.
- **Grok** (not tried out yet)**:** open [Connectors](https://grok.com/connectors), choose **New Connector**, then **Custom**, and
  paste the address.

Then go back to your 2mem page for a quick test. It gives you a sentence to send to your AI, and tells you when your
first document has arrived.

The first time, your AI may ask whether it may use each tool. You can always allow finding, reading, creating
and updating. Deleting is asked again on your own 2mem page, whatever you choose there. [What your AI may do, and how to
change it](permissions.md).

Does the page say **Congratulations**? Then everything works.

## Where to change things later

| What | Where |
|---|---|
| Whether an AI may ask for confidential documents | Your 2mem page, under **Connected AIs**: **Let it ask me** or **Never let it ask**, next to each AI. Sign in with GitHub to see it |
| Lock or unlock a document | Ask your AI, such as "lock my budget document". Unlocking, or changing a locked document, waits for your yes on your 2mem page, under **Waiting for your answer** |
| Your areas, and which are confidential | Ask your AI to change your settings, and say yes on your 2mem page |
| Connect another AI, or the same AI in another account | Your 2mem page, under **Connect another AI or another account** |
| Disconnect an AI | Your 2mem page, under **Connected AIs** |
| Whether your AI's app asks before using 2mem | That app's own settings. [How, for each AI](permissions.md) |
| Update 2mem | Your 2mem page, under **Version** |

## Recommended, if you have not done it yet: two-step sign-in

Anyone who can sign in to your GitHub or Cloudflare account can read your documents. With two-step sign-in, a stolen password
is not enough: they would also need your phone or your fingerprint.

- [Turn it on for GitHub](https://github.com/settings/security), under **Two-factor authentication**.
- [Turn it on for Cloudflare](https://dash.cloudflare.com/profile/authentication), under **Authentication**. If you sign
  in there with GitHub, Cloudflare sends a code to your email first.
- Keep the backup codes they give you somewhere safe, away from your phone. They let you in if you lose it.

You are done. Next: [your first day](first-day.md).
