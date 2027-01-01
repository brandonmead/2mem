# Make your own document types

Every document has a type, such as a decision, a procedure or a record. 2mem has ten of them, and most people never need another.
Make your own when you keep many documents of the same kind and want the same things in each: a recipe with its cooking time, a client
with a contact person, a plant with the day it was planted.

Your type can say:

- **which fields its documents have**, such as a date or a price, and which of them must be filled in
- **which states they go through**, such as ordered, delivered and returned
- **which steps are allowed**, so that nothing goes from ordered to returned by accident

2mem checks this on every save. An AI that leaves something out, or skips a step, gets a clear answer and corrects it.

## Only you can make them

The types are your rules, like your settings. An AI can read them and help you write them, and it cannot put them in place or change
them, not even with your yes. You do that yourself, on your 2mem page or on GitHub.

## Make one on your page

1. On your 2mem page, open **Settings**, and under **Document types** press **Make a document type**.
2. Give it a name, such as recipe, and say which question it answers.
3. Fill in the fields you want, such as a cooking time, and whether each one is always needed. If its documents go through steps, such as to
   try and tried, write those too.
4. Press **Make this type**. It counts at once: write one yourself, or ask your AI to. Does the folder of that name have files already? Then
   2mem asks once more, because they become documents that your AIs can read.

The names of the type and of its fields can only have the letters a to z and numbers.

To change a type afterwards, or for everything the form does not offer, such as rules about the steps, change its file on GitHub.

## Make one on GitHub

1. Ask your AI to write it: "Write me a 2mem document type for recipes. Look at https://2mem.org/own-types/ for how." Or start from the
   example below.
2. Open your documents on GitHub: your 2mem page has a link, under **Your documents**.
3. Press **Add file**, then **Create new file**.
4. As its name, type `_meta/types/recipe.md`, with your own word in place of `recipe`. Use lowercase, with hyphens between words.
5. Paste the text, and press **Commit changes**.
6. Ask your AI: "Which document types do I have in 2mem?" It should name the new one. If there is a mistake in it, your AI says which.

## An example

```
---
type: recipe
description: how do I cook this, and did we like it
fields:
  - {name: minutes, kind: number, required: true, about: from start to table}
  - {name: meal, values: [breakfast, lunch, dinner]}
  - {name: last_cooked, kind: date}
  - {name: vegetarian, kind: yes_no}
  - {name: ingredients, kind: list}
states: [to-try, liked, not-again]
moves:
  - {from: to-try, to: [liked, not-again]}
  - {from: liked, to: not-again}
---

Anything you write down here is for yourself and for your AI.
```

| Line | What it means |
|---|---|
| `type` | The same word as the file name |
| `description` | The question such a document answers. Your AI uses it to choose the type |
| `fields` | One on each line. Leave this out when the type has none of its own |
| `name` | Lowercase, with `_` between words |
| `kind` | `text`, `number`, `date`, `yes_no` or `list`. Without it, text |
| `values` | The only answers allowed, for a text or a list |
| `required` | `true` when every document must have it |
| `fixed` | `true` when it cannot be changed after the first save |
| `about` | A few words that help your AI fill it in |
| `states` | The first one is where a new document starts. Leave this out to use 2mem's own: draft, stable and deprecated |
| `start` | For a type with `moves`: the states a new document can start in, the usual one first. Leave this out to start only in the first state |
| `moves` | The only steps allowed, each with [conditions](#conditions) if you like. Leave this out to allow every step |
| `search_priority` | `lower` or `excluded` moves every document of this type down in searches, or out of them, such as all your archives at once. `higher` lifts them. Leave this out to find them like any other. A document's own search priority comes first, and so does [a line in your settings](use.md#what-comes-first-in-a-search), which also works for 2mem's own types |

Title, description, area, tags and everything else that each document has are there already, so you do not list them.

A few names are taken: `item`, `event`, `assignment`, `card`, `connection`, `approval`, `grant`, `log`, `process`, `suggestion`, `announcement` and `board`
belong to [2mem's own objects](objects.md). You can have at most 30 types of your own.

## Conditions

A step in `moves` can ask for something:

```
moves:
  - {from: to-try, to: liked, needs: [last_cooked]}
  - {from: liked, to: not-again, by: owner}
```

| Word | The step is only possible |
|---|---|
| `needs` | when these fields are filled in |
| `after` | when the day in this field has passed |
| `by: owner` | with your yes. Your AI gives you a link to your 2mem page |
| `approval: true` | when you gave [an approval](objects.md#approvals) for exactly this version of the document. Needs objects switched on |

## A process of your own

A process sets the steps for a type that you did not make yourself, such as tasks or decisions. It can hold everywhere, in one area,
or for one tag. It is a file too, in `_meta/processes/`, and you make it in the same way. This one is `_meta/processes/client-work.md`. It is
about tasks, so [switch objects on](objects.md#switch-them-on) first:

```
---
process: client-work
description: how work for a client gets done
type: item
area: work
moves:
  - {from: [suggested, queued], to: [queued, active, dropped]}
  - {from: active, to: waiting, needs: [next_move]}
  - {from: waiting, to: active}
  - {from: active, to: done, approval: true}
---
```

- `type` is the type it is for. `area` and `tag` are there only when it does not hold for all of them.
- The steps here take the place of the usual ones. What is not listed is not allowed. The states are those of the type.
- A new document starts in one of the usual states, except those that a step here asks something for. Add `start` to choose them yourself.
- When two processes hold for one document, a step has to be allowed by both.
- Taking a document out of a process that needs your yes or your approval, for example by giving it another area, needs your yes too.
- The steps of an approval and of a grant are fixed.

An AI cannot write or change a process. Delete the file, and the usual steps count again.

## Change one, or take it away

Edit the file on GitHub. 2mem reads it again the next time it is used, and looks at all documents of that type once more. Ask your AI
"which documents need fixing?" to see which no longer fit. They stay readable, and you can fix them one at a time.

- **A mistake in the file** changes nothing: the last good version keeps counting, and your AI tells you what is wrong.
- **If you delete the file** while there are documents of that type, they stay, and so do its rules. Delete or replace those documents
  first if you want the type to go.

## Good to know

- A document cannot change its type. Your AI can make a new one of the right type and delete the old one, with your yes.
- You can list documents by your own type and state: "which recipes are still to try?" You can also ask by your other fields, such as
  "which recipes are for dinner?"
- From version 2.0.5, lists also say since when a document is in its state. Writing in it, or giving it another name, does not change that
  day. So you can ask for what is stuck: "which recipes are still to try since before March?" Before you had version 2.0.5 these days were
  not kept: there 2mem counts from the last change, and says "or longer". A step made on GitHub counts from when 2mem sees it.
- If you [go back to a version before 1.3.0](help.md#going-back-to-the-version-before), documents of your own types are not found there.
  Nothing happens to them on GitHub, and they are back as soon as you [return to the newer version](help.md#going-back-to-the-version-before).
