// What a new notes repository starts with, and where new versions of 2mem come from.
import { TYPES, folderOf } from "./note.js";

export const PROJECT = "brandonmead/2mem";

/** A sentence of the usual settings from before 2.0.0, when an AI could still change them, and what stands there now. */
export const FORMERLY = ["Change the list to fit you, here or by asking\nyour AI. Add", 'Change the list to fit you, here or\nunder "Your settings" on your 2mem page. Add'];

export const STARTER = {
  "README.md": `# My documents

This private repository is the memory my AI uses through 2mem. Each document is a plain text file.

- **The easy way to change something** is to ask the AI: it saves small edits and keeps the history.
- **You can also edit here.** Open a file, press the pencil, and commit. 2mem notices the next time it is used.
- **Nothing is lost.** Every earlier version is under "History" on each file.
- **Keep this repository private.** 2mem stops saving if it ever becomes public.

**If you are an AI:** do not change anything here directly, through GitHub or git. Use the 2mem tools. They check every
change, ask the owner when needed, and protect confidential documents. Without those tools, stop and tell the owner.

Documents are kept in folders, by the question they answer. A folder appears when its first document is saved.

| Folder | Question |
|---|---|
${Object.entries(TYPES).map(([type, question]) => `| \`${folderOf(type)}\` | ${question} |`).join("\n")}

Your own settings, such as the areas of your life, are in \`_meta/settings.md\`. An AI can read what
is in \`_meta\`, and only you can change it.
`,
  "_meta/settings.md": `# Settings

## Areas

Every document belongs to one of these areas of your life. Change the list to fit you, here or
under "Your settings" on your 2mem page. Add "(confidential)" to keep a whole area out of ordinary answers.

- family: people, events and plans
- home: house, garden, car and things we own
- work: job, projects and clients
- interests: hobbies, learning, travel and ideas
- health (confidential): medical matters
- money (confidential): accounts, insurance and taxes

## Regular check

2mem compares all your documents on GitHub with its own copy, and tells you only when something is wrong.
The line below says how often. It can be daily, weekly, monthly or off.

- daily

## Search priority

Every type of document is normal. To move a whole type in searches, add a line such as "- record: lower" below. It can be
higher, normal, lower or excluded. What a document says itself comes first.

## Objects

For people who want to keep their tasks, approvals and connections here too, so that several AIs work from the same list.
Change the line below to "on".

- off
`,
};
