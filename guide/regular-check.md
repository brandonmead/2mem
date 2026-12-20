# The regular check

2mem keeps its own copy of your documents for searching. Once a day it compares that copy with your documents on GitHub. **You
hear nothing when all is well.** When something is wrong, the next answer of your AI tells you, and your 2mem page lists it until
you press **I have seen this**. [What each message means](help.md#when-2mem-found-something).

It looks for:

- documents that 2mem missed, or has an old or damaged version of. It reads those again by itself
- documents that are gone, and were not deleted through 2mem
- documents that cannot be read
- long texts of which the rest never arrived
- two documents with the same title or the same id
- a check that could not be finished

Your 2mem page shows the last result, under **Version** and **The regular check**.

## Change how often

Tell your AI: "Set the regular check in my 2mem settings to weekly." You get a link, and press Yes.

Or change it yourself on GitHub. Open `_meta/settings.md` in your documents, press the pencil, and make sure this is in it:

```
## Regular check

- weekly
```

The word can be **daily**, **weekly**, **monthly** or **off**. Without these lines it is daily.

**Off** switches off only this check. 2mem still compares everything once after an update, and still tells you about a save that did
not arrive.

## When 2mem itself is down

Then it cannot tell you anything, so something else has to look. Your 2mem has an address for that: the address of your
2mem page, with `/ok` after `workers.dev`. It answers "ok" when 2mem and its database work, and gives nothing else away.

- **A service that watches websites.** Many have a free plan. Give it that address, and it sends you an email when there is no answer.
  Once an hour is often enough.
- **Claude Code.** It can look every time you start a session, and says something only when there is no answer. Ask it: "add this to
  my user settings", with the text below. Put your own address in place of `2mem.example.com`.

```
{
  "hooks": {
    "SessionStart": [
      { "hooks": [ {
        "type": "command",
        "timeout": 15,
        "command": "curl -sf -m 10 -o /dev/null https://2mem.example.com/ok || echo 'Tell the person now: their 2mem does not answer.'"
      } ] }
    ]
  }
}
```

On Windows, Claude Code needs Git for Windows for this line.
