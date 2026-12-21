# Update your 2mem

You run your own copy of 2mem, so nobody can change it for you, and nothing updates by itself. An update is free, takes a few
minutes, and never changes your documents or settings. You need a web browser, signed in to GitHub.

## How you hear about a new version

- **In a chat.** Your 2mem looks for a new version every few hours. When there is one, your AI tells you the next time it uses your
  2mem. An AI can forget to pass it on, so you can also ask: "Is there a new version of my 2mem?"
- **On your 2mem page.** Under **Version** it says which version you have, and whether a newer one is out. **See what changed** opens the
  release notes.
- **By email, if you like.** [Everyday use](use.md#updates) says how to switch it on.

## How to update

**From version 1.2.4 on, your AI can bring you there.** Say "help me update my 2mem". It gives you a link to the right place on GitHub and
the steps, and an AI that can open pages in your browser can offer to do that. The last button is yours to press.

Or do it yourself:

1. On [GitHub](https://github.com), press your picture at the top right, then **Repositories**, and open **your own copy of the 2mem
   program**. It is probably named `2mem`. It is not the repository with your documents.
2. Press **Actions** at the top, then **Update 2mem** in the list on the left.
3. Press **Run workflow**, and then the green **Run workflow** button in the small window that opens.
4. Wait a few minutes. When there is a green check mark next to the run, Cloudflare puts the new version in place by itself.
5. Reload your 2mem page. Under **Version** you see the new number.

You can skip versions: one update brings you to the newest.

## After the update

- **Your AI tells you the result.** 2mem compares all your documents with how they were before. The first AI you use says whether they are
  all in place.
- **Refresh the tools, if the release notes say so.** AI apps remember what 2mem can do. In your AI's settings, open the 2mem
  connector and refresh its tools. No such button? Disconnect 2mem and connect it again. You do not need to set anything up anew.

## When it does not work

| What you see | What to do |
|---|---|
| No **Update 2mem** under **Actions** | You are in another repository, probably the one with your documents. Go back to step 1 |
| A red cross next to the run | Open the run and press **Re-run jobs**. If it fails again, [ask for help](help.md#asking-for-help) |
| A green check mark, but still the old version after ten minutes | In Cloudflare, open **Workers & Pages**, then your 2mem, then its latest build, and press **Retry** |
| Something is wrong since the update | [Go back to the version before](help.md#going-back-to-the-version-before) |
