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

/** For the AI. `begun`: the tool had started, so a save may have arrived on GitHub before the database stopped answering. */
export const tellAi = (begun) => `NOT CONFIRMED. 2mem is paused for today. ${WHY} It works again by itself ${until()}. ${begun
  ? "If this was a change, it is not certain that it went through: look with read_doc then, before you try it again."
  : "Nothing was read, saved or changed."} Trying again before then does not help. The documents are safe in their GitHub repository.

Tell the person now, every time this happens, with the time in their own time zone. If this was a change, 2mem does not remember it: name each document that is not saved, keep its full text here in this chat, and not in a file or another app. Offer to save it after that time: by yourself if you can set a reminder or a scheduled task for this chat, otherwise when the person comes back here and says "save it now".`;

export const usedUpPage = () => message("2mem is paused for today", `${WHY} 2mem works again by itself ${until()}. Your documents are safe in your GitHub repository. What an AI tries to save before then is not saved.`, { status: 503 });

/** The answer to a request that 2mem could not even begin. `answerAi` answers an AI without looking anything up. */
export function sayUsedUp(request, answerAi) {
  const path = new URL(request.url).pathname;
  // The AI's sign-in cannot be checked now. It hears how 2mem works, which is no secret, and why nothing else does.
  if (path === "/mcp" && request.method === "POST" && !request.bodyUsed && /^Bearer ./i.test(request.headers.get("authorization") ?? "")) return answerAi(request);
  if (path === "/mcp" || path === "/token" || path.startsWith("/oauth/")) return Response.json({ error: "temporarily_unavailable", error_description: `${WHY} It works again ${until()}.` }, { status: 503 });
  return usedUpPage();
}
