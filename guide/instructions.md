# Help your AI use 2mem well

2mem tells every connected AI how to use it. Some AIs follow that closely, and others forget it halfway through a chat. A short text in
your AI's own instructions helps, because the AI reads those in every new chat, before it does anything else. You do this once for
each AI.

## Copy this text

```
My long-term memory is 2mem, a connector you can use.
- At the start of a topic, search 2mem before answering from your own memory. If they disagree, 2mem is right.
- When I decide something, or we finish something worth keeping, save it to 2mem. If you are not sure, ask me.
- Add to a document that already exists instead of making a similar one.
- Keep what I decided apart from what you only suggested.
- Do not give me a file to download, or keep it only in your own memory, when it belongs in 2mem.
- If 2mem cannot be reached or a save fails, tell me.
- Do not use 2mem in incognito or temporary chats unless I ask.
```

Change it as you like. Would you rather decide each time what is saved? Then replace the line that begins with "When I decide
something" by: "Save to 2mem only when I ask you to."

## Paste it here

Do you already have instructions there? Leave them, and add this text below them.

| Your AI | Where |
|---|---|
| **Claude** | **Settings**, then **Your Claude** (**Account** in the older layout), under **Instructions**. [Anthropic's page about it](https://support.claude.com/en/articles/10185728-understanding-claude-s-personalization-features) |
| **Claude Code** | The file `CLAUDE.md` in the folder `.claude` in your home folder. It counts for all your projects. Make the file if it is not there |
| **ChatGPT** | **Settings**, then **Personalization**, then **Custom instructions**. [OpenAI's page about it](https://help.openai.com/en/articles/8096356-chatgpt-custom-instructions) |
| **Gemini** | **Settings**, then **Personal context** (**Personal Intelligence** for some people), under **Your instructions for Gemini**. Not everyone has it: that depends on your country and your plan. [Google's page about it](https://support.google.com/gemini/answer/16598625) |
| **Grok** | **Settings**, then **Customize**. We have not been able to confirm this with Grok's own help pages |

These menus change now and then. Cannot find it? Ask the AI itself: "Where do I put instructions that count for every chat?"

## See if it works

Start a new chat and ask about something that is in your 2mem, without naming 2mem. Your AI should search there by itself. Does it
not? Check that 2mem is switched on for that chat, and that the text was saved.

## What this text does not do

It is a request, not a lock. An AI can still forget it. What must never go wrong is therefore kept by 2mem itself: deleting a
document, changing a locked one, and opening confidential documents always wait for your yes, whatever an AI was told.
[What your AI may do, and how to change it](permissions.md).
