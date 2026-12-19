# Your copy of 2mem

This is the program behind your 2mem. **Your documents are not here**; they are in your own documents repository.
You never need to open this again, except to update.

**To update:** open **Actions** above, choose **Update 2mem**, press **Run workflow**, and press the green
button. Cloudflare starts the new version a few minutes later. Your documents are not touched.

If you keep this copy, keep it private. Changes you make here yourself are replaced by the next update.

Help and questions: <https://github.com/brandonmead/2mem>

## For developers

- `npm ci` then `npm test` runs the quick tests. `npm run test:whole` runs the whole service in
  Cloudflare's own runtime with a stand-in for GitHub.
- `npm run dev` starts it on your computer, and `npm run deploy` puts it in your Cloudflare account.
- `src/note.js` and `src/yaml.js` hold the rules for a document. `src/github.js` reads and saves. `src/map.js` keeps
  the searchable map. `src/save.js` is the path every change takes. `src/tools.js` is what an AI sees.
