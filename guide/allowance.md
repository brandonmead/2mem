# The free daily allowance

2mem runs in your own Cloudflare account, on the free plan. Cloudflare gives each account a fixed amount of work a day, for everything in
it together. For most people that is far more than they need. 2mem keeps count, so that you hear about it before the day's share is gone.

## See how much is used

Open your 2mem page. It shows how much of today's allowance is used. Press that, and **Today's free allowance** shows:

| What is counted | Free each day |
|---|---|
| Rows read from the database, mostly by searches | 5,000,000 |
| Rows written to it, by saving documents | 100,000 |
| Requests | 100,000 |

It also says what took the most, and, after three days, what is usual for you.

It counts what **your 2mem** does. Other programs in the same Cloudflare account use the same allowance and are not in it, so the real
number can be higher. Cloudflare's own page shows everything together. Learning your documents by meaning has an allowance of its own at
Cloudflare, which 2mem cannot see.

## What 2mem does by itself

| Used today | What happens |
|---|---|
| Half | Your AIs tell you once. Nothing has to be done |
| Three quarters | Your AIs tell you once, and 2mem saves what is left. Searching and saving go on. Learning new documents by meaning, looking for possible links and the regular check wait for the new day |
| All of it | 2mem is paused until the new day. Changes that your AIs send are set aside, and saved after that. See [when 2mem is paused for the day](help.md#when-2mem-is-paused-for-the-day) |

While 2mem is paused, it keeps up to 50 changes from each connected AI, and up to 20 from an agent. An AI that sends more is told to send
the rest later.

The new day begins at midnight UTC. Your page says how long that is from now.

## When it is used up often

- **Look at what takes the most** on your 2mem page.
- **Searches:** a search in a large library reads more rows. With 1,000 documents about 1,200 searches fit in a day, with 3,000 about 400.
- **An agent that does too much:** [give it fewer calls an hour](agents.md#limits), or pause it.
- **Another program** in the same Cloudflare account: move it to an account of its own.
