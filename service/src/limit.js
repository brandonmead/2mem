// Cloudflare's free plan lets one account read and write only so much in its databases each day. Once that is used up, 2mem
// cannot even look up who is asking. These are the words for that moment, so nobody has to guess what is wrong.
import { message } from "./pages.js";

/** Did this fail because the day's free allowance is used up? Everything in the account shares it, not only 2mem. */
export const usedUp = (e) => /exceeded D1.*daily|daily row (read|writ)/i.test(String(e?.message ?? e));

/** Cloudflare starts a new day at midnight UTC. How long that is from now is right in every time zone. */
export function until(at = Date.now()) {
  const minutes = Math.ceil((86_400_000 - (at % 86_400_000)) / 60_000);
  return `in about ${minutes < 90 ? `${minutes} minute${minutes === 1 ? "" : "s"}` : `${Math.round(minutes / 60)} hours`} (midnight UTC)`;
}

const WHY = "Cloudflare's free plan allows a certain amount of database use a day, for everything in the account together, and today's is used up.";

const paused = () => `2mem is paused for today. ${WHY} It works again by itself ${until()}.`;
const TELL = "Tell the person now, every time this happens, with the time in their own time zone.";
const CHANGES = "Changes can still be sent with the usual tools: 2mem sets them aside and saves them by itself after that.";
const few = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** For the AI: what became of its call. */
export const tellPaused = {
  /** It wanted to read. `all` and `own` count the changes that wait: from every AI, and from this connection. */
  read: ({ all, own }) => `NOTHING WAS READ. ${paused()} Trying again before then does not help. The documents are safe in their GitHub repository.\n\n${TELL} ${CHANGES}${all ? ` ${few(all, "change")} ${all === 1 ? "waits" : "wait"} already${own ? `, ${own === all ? (all === 1 ? "sent" : "all sent") : `${own} of them sent`} through this connection` : ""}.` : ""}`,

  waits: (title, again) => `WAITING, NOT SAVED YET: "${title}". ${paused()} This change ${again ? "was set aside before, and is still" : "is"} set aside in the person's own Cloudflare account. 2mem saves it by itself after that, in the order in which changes were sent, and with the usual checks.

${TELL} Say that it waits and is not saved yet. Do not send it again, set a reminder for it, or keep a copy somewhere else.

- If a check refuses it then, its text stays on their 2mem page, and the next AI they use tells them.
- More can be sent now, also the next parts of a long text: append to the same title, without a version.
- Nothing can be searched or read until then, so write down what you are not sure about instead of guessing what a document says.`,

  /** Set aside it is not, and sending it again now does not help. */
  held: (why) => `NOT SAVED, and not set aside. ${why} ${paused()} Tell the person that.`,

  refused: (why) => `NOT SAVED, and not set aside. ${why.replace(/^Nothing was (?:saved|changed)\. /, "")}\n\nPut this right and send it again. ${paused()} ${CHANGES} Tell the person that.`,

  /** It could not be set aside either, or 2mem cannot tell who is asking. */
  lost: (change) => (change ? `NOT SAVED. ${paused()} This change could not be set aside either, so 2mem does not remember it. Nothing was changed, and trying again now does not help.

${TELL} Name each document that is not saved, and keep its full text here in this chat, not in a file or another app. Offer to save it after that time: by yourself if you can set a reminder or a scheduled task for this chat, otherwise when the person comes back here and says "save it now".`
    : `NOTHING WAS READ. ${paused()} Trying again before then does not help. The documents are safe in their GitHub repository.\n\n${TELL}`),

  saved: (title) => `SAVED: "${title}". It is in the person's GitHub repository. Do not send it again. Right after that, the daily allowance ran out: ${paused()} Until then nothing can be searched or read. ${TELL}`,
};

/** `path`: where the owner was. After an answer nobody knows yet whether it was carried out, so that is what the page says. */
export const usedUpPage = (path = "") => message("2mem is paused for today", `${WHY} 2mem works again by itself ${until()}. Your documents are safe in your GitHub repository. ${/^\/(?:approve\/|suggestions$)/.test(path)
  ? "If you have just answered a question here, do not count on it that this was done. When 2mem works again, it looks whether the change was saved. If not, it does it again, or the question is on your 2mem page again."
  : /^\/(?:objects|ledger|new|settings|types|grants|links)$/.test(path) ? "If you have just saved or changed something here, do not count on it that this was done. When 2mem works again, look on this page whether it is there, and do it again if it is not. Changes that your AIs send before then are set aside, and saved after that."
  : "Changes that your AIs send before then are set aside, and saved after that."}`, { status: 503 });

/** The answer to a request that 2mem could not even begin. `answerAi` answers an AI without the database. */
export function sayUsedUp(request, answerAi) {
  const path = new URL(request.url).pathname;
  if (path === "/mcp" && request.method === "POST" && !request.bodyUsed && /^Bearer ./i.test(request.headers.get("authorization") ?? "")) return answerAi(request);
  if (path === "/mcp" || path === "/token" || path.startsWith("/oauth/")) return Response.json({ error: "temporarily_unavailable", error_description: `${WHY} It works again ${until()}.` }, { status: 503 });
  return usedUpPage(path);
}
