# Update your 2mem

You run your own copy of 2mem, so nobody can change it for you, and nothing updates by itself. An update is free, takes a few
minutes, and never changes your documents or settings. You need a web browser, signed in to GitHub.

## How you hear about a new version

- **In a chat.** Your 2mem looks for a new version every few hours. When there is one, your AI tells you the next time it uses your
  2mem. An AI can forget to pass it on, so you can also ask: "Is there a new version of my 2mem?"
- **On your 2mem page.** The first page says when a newer version is out, with the steps. **See what changed** opens the release notes.
  Which version you have is there too, and in **Settings**, under **Version**.
- **By email, if you like.** [Everyday use](use.md#updates) says how to switch it on.

## How to update

**Did you [set up by hand](setup-by-hand.md), with Create fork?** Then your way to update is this one: open your copy on GitHub and
press **Sync fork**. The rest of this page is for copies made with the Deploy button. You can tell them apart: a copy made by hand has a
`service` folder at its top.

**From version 1.2.4 on, your AI can bring you there.** Say "help me update my 2mem". It gives you a link to the right place on GitHub and
the steps, and an AI that can open pages in your browser can offer to do that. The last button is yours to press.

Or do it yourself:

1. On [GitHub](https://github.com), press your picture at the top right, then **Repositories**, and open **your own copy of the 2mem
   program**. It is probably named `2mem`. It is not the repository with your documents.
2. Press **Actions** at the top, then **Update 2mem** in the list on the left.
3. Press **Run workflow**, and then the green **Run workflow** button in the small window that opens.
4. Wait a few minutes. When there is a green check mark next to the run, Cloudflare puts the new version in place by itself.
5. Reload your 2mem page. It shows the new number.

You can skip versions: one update brings you to the newest.

## After the update

- **Your AI tells you the result.** 2mem compares all your documents with how they were before. The first AI you use says whether they are
  all in place.
- **Refresh the tools, if the release notes say so.** AI apps remember what 2mem can do. In your AI's settings, open the 2mem
  connector and refresh its tools. In Claude, that is in the settings of the connector. A button **Reconnect** inside a chat or session
  may not be enough. No way to refresh? Disconnect 2mem and connect it again. Afterward, look at the permissions of the tools: the
  refresh can set them back, so choose them again. See [What your AI may do](permissions.md).
- **Did you have version 1.2.5 or older?** From now on only you can change your settings, on your 2mem page, and no longer your AI. Your
  settings may still say "or by asking your AI". That is no longer true, so you can delete those words.

## When it does not work

| What you see | What to do |
|---|---|
| No **Update 2mem** under **Actions** | Check that you are in your copy of the 2mem program. A copy made with the Deploy button has `package.json` and a `src` folder at its top. In the right one, and still nothing? [Add the update button](#add-the-update-button). Is there a `service` folder at its top? Then it was made by hand: press **Sync fork** instead. The repository with your documents never has the button |
| A red cross next to the run | Open the run and press **Re-run jobs**. If it fails again, [ask for help](help.md#asking-for-help) |
| A green check mark, but still the old version after ten minutes | In Cloudflare, open **Workers & Pages**, then your 2mem, then its latest build, and press **Retry** |
| Something is wrong since the update | [Go back to the version before](help.md#going-back-to-the-version-before) |

## Add the update button

Cloudflare's Deploy button can leave the update button out of your copy of the 2mem program. Your copy has it when **Update 2mem**
is under **Actions**. If it is not, add it once. It then stays, and every update after that works with the steps above.

**Not for a copy made by hand** (a fork, with a `service` folder at its top). The button would break it. Press **Sync fork** instead.

1. Open [the update button's file](../service/.github/workflows/update.yml) and press
   **Copy raw file**, the two small squares above the text.
2. Open your own copy of the 2mem program on GitHub, as in step 1 of **How to update**. Press **Add file**, then **Create new file**.
3. As its name, type `.github/workflows/update.yml`, exactly like that. The slashes make the folders.
4. Paste the text into the large box. Press **Commit changes**, then **Commit changes** again in the small window.
5. Open **Actions**. If GitHub asks, allow workflows with the green button. **Update 2mem** is now in the list on the left.

Cloudflare builds your 2mem once more because of the new file. Nothing changes by that.
