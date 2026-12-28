# Contributing

Made it better? Send it back and I'll add your name.

## What's welcome

- Bug fixes, with the steps that showed the bug.
- Small improvements to how the board looks or feels.
- Fixes for a browser or device where something is off.
- Translations of the text on the page.
- Clearer wording in the README or the guide.

For anything bigger, open an idea issue first, so nobody builds something that can't be merged.

## Run it locally

You need Node.js, only so that `npx` can run Cloudflare's `wrangler`. No Cloudflare account is needed for local work.

```sh
npx wrangler dev --local
```

That starts the board on your machine and prints its address. The board creates its own database table on the first request. Local data lives in `.wrangler/`, which git ignores.

Opening a text or web file loads the viewer from [PreviewPad](https://previewpad.azan.uk/?from=github), so that part needs an internet connection. Without it, the built-in code view takes over after a few seconds.

If the local server stops answering after an upload was refused, restart it. That is a quirk of `wrangler dev`, not of the board.

## Rules

- Plain JavaScript, HTML and CSS. No packages, no frameworks, no build step, no `package.json`.
- Match the code around you: two spaces, single quotes and lines of about 100 characters. `npx prettier@3 --single-quote --print-width 100` gets you most of the way.
- Use whole words for names, and keep a function to one job.
- Comments say why, not what. If the code already explains itself, leave the comment out.
- British spelling, in the code and on the page.
- One change per pull request.
- Say how you tested it: which browsers and devices, and what you did.
- Settings people might want to change go in `public/settings.js`, with a one-line comment, a default that keeps today's behaviour, and a matching rule in `public/settings-safe.js`. A limit must be enforced in `src/index.js`, not only in the page.
- A change to the database table goes into the `SCHEMA` list in `src/index.js` as a statement that is safe to run again (`IF NOT EXISTS`).
- Keep the board inside Cloudflare's free plan.
- Leave the copyright notices in the code and `public/vendor/model/LICENSES.txt` as they are.

## Ideas for a first contribution

- **Dark colours.** The page is light only. A dark set of colours that follows the device's setting.
- **Scheduled clean-up.** Expired items are only cleaned up when someone opens the board. `src/index.js` already has a `scheduled()` handler; it needs a cron trigger in `wrangler.jsonc` and a test.
- **Video thumbnails.** Videos show as plain file cards. A still frame on the card, made in the browser the way picture previews are.
- **Translations.** Move the page's text into one place so it can be translated.
