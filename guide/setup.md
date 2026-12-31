# Set up your 2mem

Four steps, about 15 minutes, on a computer. Most of it is pressing a button and waiting. You need an email address.

Your documents and your 2mem each need a home that belongs to you, so you will have two free accounts:

| Account | What it is for |
|---|---|
| **GitHub** | Keeps your documents, as files, with every earlier version |
| **Cloudflare** | Runs your 2mem, so your AI can reach the documents |

You sign in to Cloudflare with GitHub, so there is one password to remember.

**You will make two private repositories on GitHub.** A repository is a folder that keeps every earlier version. Both are yours, and
they need different names:

| Repository | What is in it | When | Name |
|---|---|---|---|
| **Your documents** | What your AI saves for you. It starts empty | Step 1 | Your choice, such as `my-docs` |
| **Your own copy of the 2mem program** | The program that lets your AI reach your documents. No documents | Step 2, made by Cloudflare | `2mem` |

They are in your own GitHub account, so their names cannot clash with those of anyone else who uses 2mem, also not when you share a
Claude Team account.

Steps 1 and 2 happen from this page. Step 2 makes **your own 2mem page**, at an address ending in `workers.dev`, and from then on
that page leads you through the rest. Each link to GitHub or Cloudflare opens in a new tab. Keep this page open, and come back to
it after each step.

## 1. Make a private place for your documents

1. **[Open GitHub with the form filled in](https://github.com/new?name=my-docs&visibility=private&description=The%20documents%20my%20AI%20remembers)**.
   Sign in, or choose **Create an account** first and then press this link again.
2. This repository is only for your documents. You may change the **Repository name** and the **Description**, but do not name it
   `2mem`: the program gets that name in step 2. Leave everything else as it is, and check it against this list:

   | Setting | Should be |
   |---|---|
   | Owner | Your own account, the one you want to use for 2mem, and not an organization. Is it someone else's, or one from work? Sign out of GitHub, sign in to your own, and press the link again |
   | Visibility | **Private** |
   | Template | No template |
   | Add README, .gitignore, license | All off, or None |
   | Hash algorithm, if it asks | SHA-1 |

3. Press **Create repository**. You see an almost empty page. That is right. Close that tab and come back here.

## 2. Start your own 2mem

Cloudflare now makes your second repository, your own copy of the 2mem program, and starts it. Your documents stay in the first one.

1. Press this button:

   [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/brandonmead/2mem/tree/main/service)

2. Cloudflare opens.

   - **Not signed in to Cloudflare yet?** Choose **Continue with GitHub**, and agree. This signs you in. If you have no account
     yet, it makes a free one.
   - **Already signed in?** Then Cloudflare skips that screen. Before you go on, **make sure it is your own account, and the one
     you want to use**, not one from work, a client, or someone else who uses this computer. [Your Cloudflare
     profile](https://dash.cloudflare.com/profile) shows the email address you are signed in with. If it is the wrong one, sign
     out there, close the Cloudflare tabs, and press the button above again.

   If Cloudflare asks which account to use, choose your own.
3. You see **Create an app** and **Set up your application**. This is the right page, even though it does not say 2mem: the
   commands on it are already filled in. Fill in the rest like this:

   | On the page | What to do |
   |---|---|
   | **Git account** | Open the list and choose your GitHub account. If it offers **New GitHub connection** instead, press it: a **second** GitHub screen opens. That is expected. The first one signed you in, and this one lets Cloudflare put a copy of the 2mem program in your GitHub. Choose **All repositories** there, because Cloudflare needs it to make the copy (step 5 narrows it afterwards), and press **Install & Authorize**. |
   | **Create private Git repository** | Tick it. |
   | **Project name** | It says `service`. Change it to `2mem`. This names the **new** repository for the program, so do not enter the name of your documents repository. |
   | Build, deploy and preview commands, and the two switches | Leave them as they are. |

   **Does it say "A repository with that name already exists"?** If you entered the name of your documents repository, change it to
   `2mem`. If it says this about `2mem` itself, [see what to do](help.md#during-setup) before you press Deploy.

4. Press **Deploy**, and wait until it says it is finished. This can take five minutes. Do not press Deploy a second time, and
   do not start again from the button: each time makes another copy. You now have two repositories on GitHub, and that is right: your documents,
   from step 1, and the 2mem program, usually named `2mem`, which holds no documents. Keeping them apart means Cloudflare never
   needs your documents, and updates never touch them.
5. Now take back what Cloudflare does not need. Open [your GitHub apps](https://github.com/settings/installations), press
   **Configure** next to **Cloudflare Workers and Pages**, choose **Only select repositories**, pick the 2mem copy it just
   made, named `2mem`, and press **Save**. Leave your documents repository out: Cloudflare does not need it. Your own 2mem gets
   access to it in step 3, in another way.
6. Open your new `2mem` repository on GitHub and press **Actions**. Is there no **Update 2mem** on the left? Then
   [add the update button](update.md#add-the-update-button) now, so you can update 2mem later. It takes two minutes.
7. Back on Cloudflare, press the address it shows, which ends in `workers.dev`. **This is your own 2mem page. Bookmark it now:**
   the rest of the setup happens there, and later you change your settings there.

Did the button fail? [Do this step by hand](setup-by-hand.md).

## 3. Connect your documents

The buttons for this step are on **your own 2mem page**, the `workers.dev` address from step 2, not on this page. It leads you
through, and remembers where you stopped.

**The page counts its own steps, 1 to 4.** Its steps 1 and 2 are the two below, both part of this guide's step 3. Its steps 3
(add it to your AI) and 4 (try it) are this guide's step 4.

**Lost your 2mem page?** Do not press the Deploy button again: that starts a second copy. If you already added 2mem to your AI, look
at the address of that connector and leave out `/mcp` at the end: that is your 2mem page. Otherwise open the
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

- **Claude:** press the link on your 2mem page, then **Add**, then **Connect**. Your 2mem asks for your yes. **No Connect button?** Claude
  can hide it: open [your connectors](https://claude.ai/customize/connectors), choose your 2mem, and look under the **Tool
  permissions** tab.
  Use a personal Claude account if you can. In a Team or Enterprise account an owner or admin adds it, under
  **Organization settings**, **Connectors**. Everyone in the account then sees it in their list, although only you can sign
  in to it. So each person who uses 2mem gets a connector of their own, named for them, such as "2mem Sam", with their own
  2mem address. Each person then presses **Connect** on their own one, and says yes on their own 2mem page. [More about 2mem in a team](teams.md). Using Claude in two accounts, such as a personal one and one for work? Connect both with the same address: your 2mem asks whether it is the same
  account or another one, and keeps them apart.
- **Gemini:** on a computer, open **Settings**, then **Connected Apps**, and add a custom app with the address your
  2mem page shows. Google offers this to adults in the United States, in English, with a personal account.
- **ChatGPT** (not tried out yet)**:** on a computer, open [Plugins](https://chatgpt.com/plugins), press **+**, then **Add custom
  MCP server**. Name it 2mem, paste the address, choose **OAuth**, press **Create as a
  plugin** and install it.
- **Grok** (not tried out yet)**:** open [Connectors](https://grok.com/connectors), choose **New Connector**, then **Custom**, and
  paste the address.

### Try it

1. Open a **new chat** in your AI and send this:

   ```
   Save this to my 2mem: today I set up my 2mem.
   ```

2. Go back to **your own 2mem page**, your bookmark from step 2, and reload it. It is the address you gave your AI, without `/mcp`
   at the end. It tells you when your first document has arrived.

**Does it still say "Step 3 of 4"?** Then your AI is not connected yet. Adding 2mem to your AI and connecting it are two things: in your
AI's settings, press **Connect** for 2mem, and then **Yes, connect it** on the page from your own 2mem. In Claude, the button can be
under the **Tool permissions** tab of [your connector](https://claude.ai/customize/connectors). Then reload your 2mem page, and send
the sentence again in a new chat.

The first time, your AI may ask whether it may use each tool. You can always allow finding, reading, creating
and updating. Deleting is asked again on your own 2mem page, whatever you choose there. [What your AI may do, and how to
change it](permissions.md).

Does the page say **Congratulations**? Then everything works. At its end, press **Finish and go to my management page**. From
then on, the same address opens the page where you manage your 2mem, instead of the setup.

**Now fill it.** [Your first day](first-day.md) has prompts to copy that bring over what your AI already knows about you, find what is
worth keeping in old conversations, or let your AI interview you.

**And remind your AI to use it.** [Help your AI use 2mem well](instructions.md) has a short text to paste once into your AI's own
instructions, so it looks in your 2mem without being asked.

## Where to change things later

| What | Where |
|---|---|
| Whether an AI may ask for confidential documents | Your 2mem page, under **AIs**: **Let it ask me** or **Never let it ask**, next to each AI. Sign in with GitHub to see it |
| Lock or unlock a document | Ask your AI, such as "lock my budget document". Unlocking, or changing a locked document, waits for your yes on your 2mem page, under **Waiting for your answer** |
| Your areas, which are confidential, and which types come first in searches | Your 2mem page, under **Settings**. An AI cannot change them |
| Connect another AI, or the same AI in another account | Your 2mem page, under **AIs**, then **Connect another AI or another account** |
| Disconnect an AI | Your 2mem page, under **AIs** |
| Whether your AI's app asks before using 2mem | That app's own settings. [How, for each AI](permissions.md) |
| Update 2mem | Your 2mem page says when a new version is out, with the steps |

## Recommended, if you have not done it yet: two-step sign-in

Anyone who can sign in to your GitHub or Cloudflare account can read your documents. With two-step sign-in, a stolen password
is not enough: they would also need your phone or your fingerprint.

- [Turn it on for GitHub](https://github.com/settings/security), under **Two-factor authentication**.
- [Turn it on for Cloudflare](https://dash.cloudflare.com/profile/authentication), under **Authentication**. If you sign
  in there with GitHub, Cloudflare sends a code to your email first.
- Keep the backup codes they give you somewhere safe, away from your phone. They let you in if you lose it.

You are done. Next: [your first day](first-day.md).
