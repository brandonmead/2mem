# When something goes wrong

Nothing here can lose your documents: they are on GitHub, with their history. If the answer is not on this page,
[ask for help](#asking-for-help).

## During setup

| What you see | What to do |
|---|---|
| The Cloudflare button gives an error, or nothing happens | [Do that step by hand](setup-by-hand.md) |
| "A repository with that name already exists", on Cloudflare's page | **Project name** has to be a new name, because Cloudflare makes a second repository for the program. Did you enter the name of your documents repository? Change it to `2mem`. Is `2mem` itself taken? Look in Cloudflare under **Workers & Pages** first. If `2mem` is there, it is already installed: open it and press **Visit**. If not, open your repository `2mem` on GitHub. If it holds your documents, or is empty because you made it for them in step 1, rename it to `my-docs` under **Settings**. If it is left over from an earlier try, rename it to `2mem-old`. Then start step 2 again |
| Cloudflare says the build failed | In Cloudflare, open **Workers & Pages**, then your 2mem, then its latest build, and press **Retry**. If the message mentions **D1**, **KV** or a missing permission, see below |
| The `workers.dev` page does not open | A new address can take a few minutes. Try again |
| "The setup took too long or was started in another browser" | Press **Try again**, and finish in the same browser |
| "2mem cannot see a repository yet" | On GitHub's page, choose **Only select repositories**, pick your documents, and press the green button. Did you do that already? Go back to your 2mem page and press **I have chosen it: look again** |
| "This is not your 2mem" | You are signed in to GitHub with another account than the one that set up this 2mem. Sign out of GitHub, sign in with that account, and open the page again. No longer have that account? Then delete this service in Cloudflare and set it up again |

**The build may not create the database.** In Cloudflare, open **Workers & Pages**, then your 2mem, then **Settings** and **Build**, and look
at **API token**. Open that token, add the permissions **D1: Edit** and **Workers KV Storage: Edit**, save, and retry the
build.

**"A KV namespace with this title already exists".** This can happen when you went back to an older version and then updated
again. In Cloudflare, open **Storage & databases**, then **Workers KV**. Look into `2mem-waiting`: anything there whose name
begins with `change:` is a change that still waits to be saved, so [ask for help](#asking-for-help) first. Otherwise delete
`2mem-waiting`, and retry the build. Your documents are not in there.

## Later

| What you see | What to do |
|---|---|
| Your AI says it cannot reach 2mem, or asks you to connect again | In the AI's settings, disconnect 2mem and connect it again |
| "GitHub no longer lets this service reach the documents" | Open your 2mem page, then **Help**, and follow the link to choose your documents repository again |
| "GitHub asks us to slow down" | Wait a few minutes |
| "2mem is paused for today" | Cloudflare's free plan allows a certain amount of database use a day, for everything in your Cloudflare account together, and it is used up. 2mem works again by itself after midnight UTC, and the message says how long that takes. Your documents are safe on GitHub. Until then nothing can be searched or read, but [changes wait and are saved afterwards](#when-2mem-is-paused-for-the-day). If it happens more than once, see what else in your Cloudflare account uses a database, and [tell us](#asking-for-help) |
| "2mem does not answer", or a Cloudflare page that says **Error 1102** | Cloudflare's free plan allows a small amount of computing time, and 2mem used more, most likely while reading many documents. Close your 2mem page, and try again in an hour. Nothing is lost, and 2mem goes on by itself |
| Search misses a document you can see on GitHub | Ask your AI "which documents are excluded from search?". If it is not one of those, open your 2mem page, then **Help**, and press **Read all documents again** |
| The document you want is not the first result, or another one keeps getting in its way | Ask your AI to add the words you use as other names of the document, or [change what comes first](use.md#what-comes-first-in-a-search) |
| "Search by meaning covers 99 of 100 documents so far" | Nothing. A document you just saved is found by its words at once, and by its meaning about a minute later |
| "Your documents repository is public" | On GitHub, open the repository's **Settings**, scroll to the end, and change its visibility to private. Then press **Check again** on your 2mem page |
| The AI does not look in your documents by itself | Say "look in 2mem". Check in the AI's settings that 2mem is switched on for that chat |

## When 2mem is paused for the day

Cloudflare's free daily allowance is new at midnight UTC. Until then your AIs can still send changes. 2mem sets them aside in
your own Cloudflare account, and your AI says **"waiting, not saved yet"**.

- **Afterwards 2mem saves them by itself,** one a minute, in the order in which they were sent. It does not matter which AI, app
  or chat they came from, or whether that chat is still open. The next AI you use tells you when all of them are saved.
- **The same checks apply.** What needs your yes waits for it on your 2mem page, for 24 hours.
- **Two new documents with the same name** are both kept. The second one gets the date and time in its name, and your AI tells you.
- **If a change no longer fits,** for example because another AI changed the same sentence first, it is not saved. Your 2mem page
  keeps its text under **Could not be saved**, until you throw it away.

An AI that says "not saved" instead of "waiting" could not set it aside. Then keep that chat, and ask it again the next day.

2mem warns you at half and at three quarters of the day's allowance. See [the free daily allowance](allowance.md).

## When 2mem found something

After every update, 2mem compares all your documents with how they were before, and the first AI you use tells you the
result. It also remembers every save until it has arrived. When something is wrong, your AI tells you, at most once an
hour, and your 2mem page lists it until you press **I have seen this**.

| What it says | What to do |
|---|---|
| "Gone since the update" | Somebody deleted it, or it got lost. If it should be there, tell your AI to restore it: the message says which version |
| "Deleted, or given another file name, but not through 2mem" | Nothing, if you did it on GitHub yourself. If not, ask your AI to bring it back, and look at what else can change your repository |
| "Still unfinished" | Ask your AI to send the rest of the text. If nothing is missing, ask it to set the status to draft |
| "Not saved" | A save broke off and nothing of it arrived. Your AI was told so too. Once it does that save again, and says that it is the same one, the message goes away by itself. If the message stays, ask the same AI whether it was done again. If it was sent while 2mem was paused, its text is on your 2mem page, under **Could not be saved** |
| "Saved under another name" | Two documents had the same name. Ask your AI to put them together, or to give one a name of its own |
| "Has the same id" or "the same title" | Both documents are fine, but links and searches can lead to the wrong one. Ask your AI to rename one, or to put them together. An id can only be changed on GitHub |
| "Cannot be read by 2mem" | Open the document on GitHub and look at the lines at the top, between the two `---`. Its history shows what it was like before |
| "You accepted ..., but it could not be saved" | The message says why. Most often the document was changed or deleted in the meantime. If you still want the change, ask your AI to make it |
| "Your yes was not carried out" | It broke off, and nothing was changed. Open the question again on your 2mem page, under **Waiting for your answer**, and say yes once more |
| "Files in the documents repository cannot be used" | Your 2mem page lists them, under **Your documents**. A file that is not meant for your AI can stay as it is. For the others, see [bringing in files](use.md#bringing-in-many-files-at-once) |
| "The type ... has a mistake" | Correct the file on GitHub: the message says what is wrong. Until then the last good version counts, if there was one. See [your own types](own-types.md#change-one-or-take-it-away) |
| "Could not be finished", about a check | Nothing. Your documents are safe on GitHub. If it says so again, [tell us](#asking-for-help) |
| "2mem's own copy was not right" | Nothing. 2mem reads those documents again from GitHub |
| "Cut off several times in a row" | Wait a day. If it says so again, [tell us](#asking-for-help) |

## Going back to the version before

An update never changes your documents, and everything 2mem adds for itself is left alone by older versions. So you can
always go back. **Do you have [agents](agents.md)?** Disconnect them first, because a version before 1.5.0 would treat them as your own AI.

Two things look different while an older version runs. Suggestions that wait for your answer can disappear after a week. And your
tasks and documents of [your own types](own-types.md) may be reported as gone, because the older version does not know those kinds.
They are still in your repository, and they are back when the newer version runs again.

1. In Cloudflare, open **Workers & Pages**, then your 2mem, then **Deployments**.
2. Next to the version from before the update, press the three dots and choose **Rollback**.
3. Open your 2mem page. It says which version is running.
4. If searches look wrong, open **Help** there and press **Read all documents again**.

Your AIs stay connected. Please [tell us](#asking-for-help) why you went back.

**To return to the newer version,** open **Deployments** again and choose **Rollback** next to that version. Not in the list? Then open
the latest build there and press **Retry**. **Update 2mem** on GitHub does nothing now, because your copy there already has that version. It
works again when a still newer version is out.

**If a document itself is wrong,** you do not need to go back. Tell your AI: "restore this document to the version from
before the update". Your 2mem page names the last save before it, under **The last update**.

**If you know your way around Cloudflare's command line,** you can also put 2mem's database back to any minute of the last
7 days (30 on a paid plan): `npx wrangler d1 time-travel restore`. This is rarely needed, because 2mem can make all of it
again from GitHub except your sign-ins and connected AIs.

## Asking for help

Tell us which step you were at, and the exact message you saw:

[Report a problem or ask a question](https://github.com/brandonmead/2mem/issues/new)

You use your GitHub account for this. What you write there is public, so leave out your address, your documents and anything
private. You can also [see what others have asked](https://github.com/brandonmead/2mem/issues?q=).
