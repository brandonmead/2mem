# When something goes wrong

Nothing here can lose your notes: they are on GitHub, with their history. If the answer is not on this page,
[ask for help](#asking-for-help).

## During setup

| What you see | What to do |
|---|---|
| The Cloudflare button gives an error, or nothing happens | [Do that step by hand](setup-by-hand.md) |
| Cloudflare says the build failed | Open your service in Cloudflare, then its latest build, and press **Retry**. If the message mentions **D1** or a missing permission, see below |
| The `workers.dev` page does not open | A new address can take a few minutes. Try again |
| "The setup took too long or was started in another browser" | Press **Try again**, and finish in the same browser |
| "2mem cannot see a repository yet" | On GitHub's page, choose **Only select repositories**, pick your notes, and press the green button |
| "This is not your 2mem" | You are signed in to GitHub with another account. Sign out there, sign in with the right one, and try again |

**The build may not create the database.** In Cloudflare, open your service, then **Settings** and **Builds**, and look
at **API token**. Open that token, add the permission **D1: Edit**, save, and retry the build.

## Later

| What you see | What to do |
|---|---|
| Your AI says it cannot reach 2mem, or asks you to connect again | In the AI's settings, disconnect 2mem and connect it again |
| "GitHub no longer lets this service reach the notes" | Open your 2mem page, then **Help and troubleshooting**, and follow the link to choose your notes repository again |
| "GitHub asks us to slow down" | Wait a few minutes |
| Search misses a note you can see on GitHub | Open your 2mem page, then **Help and troubleshooting**, and press **Read all notes again** |
| "Your notes repository is public" | On GitHub, open the repository's **Settings**, scroll to the end, and change its visibility to private. Then press **Check again** on your 2mem page |
| The AI does not look in your notes by itself | Say "look in 2mem". Check in the AI's settings that 2mem is switched on for that chat |

## Asking for help

Tell us which step you were at, and the exact message you saw:

[Report a problem or ask a question](https://github.com/brandonmead/2mem/issues/new)

You use your GitHub account for this. What you write there is public, so leave out your address, your notes and anything
private. You can also [see what others have asked](https://github.com/brandonmead/2mem/issues?q=).
