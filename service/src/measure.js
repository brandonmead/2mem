// Measurements for the owner's own monitoring tool: one line for each request, with numbers and fixed words only. Off until
// the owner names a destination when they build their copy (cloudflare.config.ts); Cloudflare then sends the lines there.
// Never a title, a text, a path or an address: what leaves this account cannot be taken back.
import pkg from "../package.json" with { type: "json" };

/**
 * While measurements go out, so does everything else that is written to the log. The words of an error can name a document,
 * and those of the sign-in library an address, so only 2mem's own fixed words are left of them.
 */
export function hush(log = console) {
  if (log.hushed) return;
  log.hushed = true;
  for (const k of ["warn", "error"]) {
    const say = log[k].bind(log);
    log[k] = (what) => say(/^[a-z][a-z -]{0,80}$/i.test(what) ? what : "a message was left out");
  }
}

/** One request, or one piece of work in the background. `agent` is the short name the owner gave a connection that works alone. */
export function measured(use, ms, result) {
  console.log(JSON.stringify({ version: pkg.version, what: use.kind, result: use.result ?? result, ...(use.agent && { agent: use.agent }),
    ms, rows_read: use.read, rows_written: use.written, ...(use.size !== undefined && { characters: use.size }) }));
}

/** An error nobody caught goes to the log with its own words. This one has none of them. */
export const unnamed = () => new Error("2mem could not finish this");
