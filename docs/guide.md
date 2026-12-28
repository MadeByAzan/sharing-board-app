# Guide

The details behind the [README](../README.md).

## What it does

- **Notes.** Yellow sticky notes, up to 2,000 characters. Links in notes are clickable. Longer pasted text is saved as a text file.
- **Files.** Any type. You choose the size limit (see [Customise](#customise)). Drag them in, pick them, or paste them. Drop a whole folder and the browser zips it first.
- **Pictures.** Shown on the board as pictures. Click to open them full size.
- **Text, code and web files.** Open in a viewer window. A web page (HTML) can be shown as a page, inside a sealed frame, or as its code. The viewer is [PreviewPad](https://previewpad.azan.uk/?from=github), embedded in the board. It is a separate site by the same author.
- **Copy and download.** Copy a note's text, copy a picture as a picture, or copy a short download link to a file.
- **Share.** A QR code and the link, so the next device is one scan away.
- **A big board.** Pan and zoom. Items keep the same layout on every device, and nothing overlaps.
- **Phones and tablets.** Tap for options, hold to drag, pinch to zoom.
- **Keeps itself fresh.** The page checks for new items every 10 seconds, slows down when nothing changes, and stops while the tab is hidden.
- **An example board** at `/example`: read-only, to show what a full board looks like.

## How it differs from LocalSend and PairDrop

[LocalSend](https://localsend.org) and [PairDrop](https://pairdrop.net) are very good at what they do: they send straight from one device to the other. Nothing is stored on a server, and on the same network they are fast.

The catch is that both devices have to be on, and open, at the same moment.

Sharing Board works the other way round. It is a place, not a transfer. You leave something on the board now and collect it later, from any device with the link. The price is that your items sit on a server (your own Cloudflare account) until they expire.

| | LocalSend / PairDrop | Sharing Board |
| --- | --- | --- |
| Both devices on at the same time | Needed | Not needed |
| Where your things are stored | Nowhere, sent directly | Your Cloudflare account, until they expire |
| Install | LocalSend: an app. PairDrop: none | None |
| Setup | None | Deploy once |
| Best for | Sending something right now to a device next to you | Leaving things for later, or for other people |

If both devices are in front of you, use one of those. If they aren't, use this.

## Customise

You can make the board look and behave your way. The name, colours, timer, limits and switches are all in one file, `public/settings.js`. The server and the page both read it. Edit, deploy, done. There is no build step.

| Setting | Default | What it does |
| --- | --- | --- |
| `boardName` | `'Sharing Board'` | The name shown on the page and in the browser tab. |
| `expireAfterHours` | `24` | How long an item stays. `null` keeps items until someone deletes them. A change applies to newly added items only. |
| `anyoneCanDelete` | `false` | `true` lets anyone with the link delete anything. Otherwise only the browser that added an item can remove it. |
| `maxFileMB` | `100` | Largest single file, in megabytes. Change it to whatever you like. 100 is the advised setting: Cloudflare's free plan refuses anything bigger, so go higher only on a plan that allows it. |
| `maxTotalGB` | `2` | How much the whole board may hold at once. |
| `maxItems` | `200` | How many items the board may hold at once. |
| `maxNoteCharacters` | `2000` | Longest note. Longer pasted text is saved as a text file. The server's own ceiling is 100 KB a note. |
| `checkAdultContent` | `true` | Checks pictures and links for adult content before they are added. Runs in the visitor's browser. `false` skips both checks. |
| `checkForNewItemsEverySeconds` | `10` | How often an open page looks for new items. When nothing changes it slows to every 30 seconds, or to this number if it is higher. |
| `showCredit` | `true` | Shows a small credit and a "Get your own board" link on the page. |
| `colours` | | `background`, `text`, `accent` and `note`, as hex codes such as `'#2f6fed'`. |

The limits, the expiry and the delete rule are enforced by the server. A value that makes no sense (a negative number, text where a number belongs, a missing line) is ignored and the default is used instead.

### Style it your way

Change the look however you like in `public/style.css`, and the layout in `public/index.html`. All I ask is that you keep my name in the code. A few things to know:

- **Start at the top of `style.css`.** The colours, fonts and shadows are listed there once and used everywhere.
- **Four colours come from `settings.js`:** background, text, accent and note. If you change those there, they win over `style.css`.
- **Changing the size of notes or folder cards?** Change `NOTE_SIZE`, `FOLDER_WIDTH` and `FOLDER_HEIGHT` near the top of `public/app.js` to match, or new items can overlap.
- **Keep the `id` and `class` names in `index.html`.** The page's code finds things by them. Move and restyle them as much as you want.
- **Put styles in `style.css`,** not in the HTML, and put your own fonts and pictures in `public/`. The security rules block inline styles and files from other sites.
- **Check it on a computer and a phone** before you share it.

### Recipes

**Keep things forever**

```js
expireAfterHours: null,
anyoneCanDelete: true,
```

Without `anyoneCanDelete`, an item can only be removed from the browser that added it. Keep an eye on `maxTotalGB` and `maxItems`: with no expiry the board fills up and then refuses new items.

**Change the name and colours**

```js
boardName: 'Fridge',
colours: { background: '#fbfaf7', text: '#1b1b1f', accent: '#2f6fed', note: '#ffd93d' },
```

The fold and the writing on a note adjust themselves to the note colour. The toolbars, menus and file cards stay white, so pick a `text` colour that reads on white as well as on your background.

**Turn off the adult content check**

```js
checkAdultContent: false,
```

Neither pictures nor links are checked then, and the page never downloads the image model (about 5 MB, otherwise fetched the first time someone adds a picture).

**Change the web address**

Change `name` in `wrangler.jsonc` before the first deploy. It becomes the first part of your `workers.dev` link. If you already have a Worker called `sharing-board`, do this first, or deploying would replace it.

**Use your own domain**

The domain has to be on Cloudflare. Add this to `wrangler.jsonc` and deploy:

```jsonc
"routes": [{ "pattern": "board.example.com", "custom_domain": true }]
```

**Change the favicon**

Replace the files in `public/favicon/`, keeping the same file names.

## Costs and limits

Sharing Board is built to fit Cloudflare's free plan. These are the limits that matter (December 2026; check Cloudflare's pages for today's numbers).

| What | Free allowance | What uses it |
| --- | --- | --- |
| [Workers requests](https://developers.cloudflare.com/workers/platform/limits/) | 100,000 a day | Every check for new items, every upload and download. Loading the board itself doesn't count; the `/example` page does. |
| [Request size](https://developers.cloudflare.com/workers/platform/limits/) | 100 MB | The reason 100 is the advised file size limit. |
| [D1 database](https://developers.cloudflare.com/d1/platform/pricing/) | 5 million rows read and 100,000 rows written a day, 5 GB | The list of items. |
| [R2 storage](https://developers.cloudflare.com/r2/pricing/) | 10 GB, 1 million writes and 10 million reads a month, downloads free | The files. `maxTotalGB: 2` keeps you well inside it. |
| [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) | 100,000 requests a day | The rate limiter: one call per API request. |

Some sums:

- One open, active tab checks every 10 seconds: 360 requests an hour. It slows to every 30 seconds when nothing changes and stops while the tab is hidden.
- So 100,000 requests a day is roughly 270 hours of open tabs a day. Plenty for a person or a small team. A busy public board could run out.
- When a daily Workers or D1 allowance runs out, the board shows errors until it resets the next day. Nothing is charged for those on the free plan.
- R2 is the one part that can bill you: past its free allowance it charges the card you gave when switching it on. The board's own caps (`maxTotalGB`, `maxItems`, the rate limit) are there to keep you far below that.

Built-in limits, per visitor (by IP address): 120 changes and 600 reads a minute.

- Those limits stop one visitor flooding the board with files. They can't protect the daily allowance: every request counts towards it, refused ones too. Someone determined could use up a day's free requests and take your board offline until the reset. If that worries you, put a login in front (below).
- On Cloudflare's paid Workers plan, extra requests are billed instead of refused. Set up a billing notification if you use it.

## Security and privacy

Plainly:

- **Without a password, the link is the only key.** [Add a password](#add-a-password) if you want one. Until then, anyone who has the link can see everything on the board, download it and add to it. Don't put anything on the board that you wouldn't want every holder of the link to have.
- **"Only the browser that added it" is per browser, not per person.** The page keeps a random token in the browser's storage and the server checks it on every move, edit and delete. Clear your browser data and you can no longer change your own items; they still expire.
- **The checks run in the browser.** The adult content check and the check for explicit links happen in the visitor's browser before an upload. Someone who calls the API directly skips them. Treat them as a courtesy filter, not a guarantee.
- **The limits are enforced by the server.** File size, total size, item count, who may change what, and the rate limit are checked by the Worker. Small picture previews (up to 600 KB each) are not counted towards the total. If the rate limiter itself is unavailable, requests are let through.
- **Uploaded files can't run on your board's address.** Files that browsers could run (HTML, SVG, scripts) are sent as downloads with a locked-down policy, so opening one directly never runs it as part of your board.
- **Opened text and web files go through PreviewPad.** When a visitor opens a text, code or web file, the page loads a viewer from `previewpad.azan.uk` (PreviewPad, made by the same author as Sharing Board) in a frame, and the visitor's browser hands the file's contents to it. Your Worker sends nothing there; it happens inside the visitor's browser, and only for a file they open. A web page is run there in a sealed frame, away from your board's address, without access to the board. If the viewer doesn't answer, the built-in code view is used. Files are never uploaded to PreviewPad ([its documentation](https://previewpad.azan.uk/documentation?from=github)); the page that shows them comes from there. A web page you open can still contact other sites through its own code, as it would in any browser. It is part of the board and can't be switched off. To look at a file without it, use Download.
- **What is stored.** Items live in your own Cloudflare account: the text or file, its name, type, size, position, times, and the random browser token. IP addresses are used for the rate limit, in memory only, and are not written to the database. If you use a password, the number of recent tries is stored for up to an hour, without the address. Cloudflare's Worker logs are off by default. To see requests and errors in the dashboard, set `"observability": { "enabled": true }` in `wrangler.jsonc` and deploy; those logs include visitors' IP addresses and the addresses they requested.
- **Hidden from search engines.** Pages and downloads are sent with `noindex`. That is a request to search engines, not a lock.
- **The picture check can be wrong both ways.** See [how it works](#how-the-adult-content-check-works).

### How the adult content check works

It is there for moderation: a board anyone can post to needs something that keeps the obvious stuff off.

- **Pictures.** [NSFWJS](https://github.com/infinitered/nsfwjs), an open-source model by Infinite Red, looks at a small copy of each picture. It is a MobileNetV2 network, a kind made to be small enough for phones, and it runs with Google's TensorFlow.js. It gives the picture a score for each of five groups: drawing, neutral, and three adult ones. If the adult scores add up to half or more, the picture is refused.
- **Videos.** Ten frames spread across the video are checked the same way.
- **Pictures inside other files.** ZIP files, PDFs, office documents and web pages are opened and the pictures in them are checked, within limits.
- **Links.** Addresses in notes and text files are compared with a list of adult words, including common tricks such as swapping letters for numbers. The list is stored scrambled, so the words themselves aren't in the code.
- **Where it runs.** In the visitor's browser. Nothing is sent anywhere to be checked. The model (about 5 MB) is only fetched when someone adds a picture.

It isn't perfect. It can block innocent photos (beach and gym photos are the usual ones), it can miss things, and it only looks for adult content, not violence. Encrypted ZIPs, RAR and 7z files aren't opened. Someone who skips the page and calls the API directly skips the check. If it can't run, the upload goes through.

Set `checkAdultContent: false` to turn it off.

### Add a password

An extra layer of privacy. Without it, anyone with the link can open the board. With it, they need the password too.

In a terminal, in the project's folder:

```sh
npx wrangler@latest secret put BOARD_PASSWORD
```

Or in the Cloudflare dashboard: open your board's Worker, go to **Settings > Variables and Secrets**, add a **Secret** called `BOARD_PASSWORD` and deploy.

- **Pick a long one.**
- Each device asks once and remembers it for 90 days. On a shared computer, untick "Remember this device".
- Ten wrong tries block that connection for an hour.
- It covers the list, notes, files and short download links. The empty page, its name and the `/example` board stay visible.
- To change it, run the command again. That signs every device out. To remove it, run `npx wrangler@latest secret delete BOARD_PASSWORD`.
- The password is kept in your Cloudflare account, never in the code. Don't put it in `settings.js`; anyone can read that file.
- Everyone shares the same password, so you can't remove just one person. For that, use the login below.

### Put a login in front (Cloudflare Access)

For a workplace, where each person should have their own sign-in, put [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/) in front of it. Visitors then sign in (for example with a one-time code sent to an allowed email address) before they reach the board at all. That covers the page and the API. It is [free for up to 50 people](https://www.cloudflare.com/plans/zero-trust-services/).

1. In the Cloudflare dashboard, open **Workers & Pages** and select your board's Worker.
2. Find the Access setting for the Worker's addresses (under the Worker's domains settings, or the **Access** tab of Workers & Pages) and enable Cloudflare Access.
3. Edit the policy so that only the email addresses or email domain you choose are allowed.

Cloudflare moves these screens around; their [changelog entry](https://developers.cloudflare.com/changelog/post/2026-08-14-workers-access/) describes the current ones. Every device has to sign in once, so this trades some of the "just open the link" ease for privacy.

### Removing other people's items

Three ways, from simplest:

1. Wait, if items expire. With `expireAfterHours: null` nothing ever goes by itself, so use one of the next two.
2. Set `anyoneCanDelete: true`. Then anyone with the link can delete anything from the page.
3. Delete it yourself with `wrangler`, as the owner of the Cloudflare account. This works with or without an expiry:

```sh
# list what is on the board
npx wrangler@latest d1 execute DB --remote --command "SELECT id, kind, name, size FROM items"

# remove one item (use its id): this marks it as expired, whatever the expiry setting is
npx wrangler@latest d1 execute DB --remote --command "UPDATE items SET expires_at = 0 WHERE id = 'ITEM_ID'"
```

The item vanishes from the board at once. Its file is removed from storage by the next clean-up, which runs when someone opens the board (at most every 15 minutes).

## How it works

```mermaid
flowchart LR
  A[Browser on device A] -- add note or file --> W[Cloudflare Worker]
  B[Browser on device B] -- checks every 10 s --> W
  W --> D[(D1 database: list of items)]
  W --> R[(R2 bucket: files)]
  W --> L[Durable Object: rate limit]
  S[Static files: page, styles, script] --> A
  S --> B
```

- The page is plain HTML, CSS and JavaScript, served as static files.
- The Worker (`src/index.js`) is a small API: list, add, move, edit, delete, download.
- Notes and the list of items are rows in a D1 database. Files go to an R2 bucket. The Worker creates its table itself the first time it is used, so there is nothing to set up in the database.
- There are no live connections. Each open page asks "anything new?" every few seconds and gets a short "no change" answer most of the time.
- Text and web files are opened through a viewer on another site, embedded in the board (see [Security and privacy](#security-and-privacy)).
- Expired items stop being listed straight away. Their rows and files are deleted in the background when someone opens the board.

## Project layout

```text
src/index.js               the server: API, limits, rate limiter
wrangler.jsonc             Cloudflare configuration
AGENTS.md                  notes for coding agents
docs/                      this guide and the setup steps
public/
  settings.js              your settings (read by the server and the page)
  settings-safe.js         falls back to the default when a setting makes no sense
  index.html               the page
  style.css                the page's styles
  app.js                   the page's script
  explicit.js              the link and picture checks
  _headers                 security headers
  favicon/                 icons
  example/                 the read-only example board
  vendor/model/            the image model used by the picture check
```

## Credit

A [madebyazan](https://madebyazan.com/?from=github) project.

**Please leave my name in the code.** The `LICENSE` file has to stay; that is the one thing the licence asks for. The copyright notices in the code files keep it true when a file is copied on its own, so please leave those as well, along with the `author` tag and the `X-Made-By` header. The credit on the page itself (`showCredit`) is optional. Leaving it on is appreciated, and it helps other people find the project. It links to my site, and if someone clicks it, the link includes your board's name (`boardName`), so I can see which boards people come from. Nothing is sent unless they click. Set `showCredit: false` if you'd rather not.

The photo in the README's animation is from the [WordPress Photo Directory](https://wordpress.org/photos/photo/8316b1ef76/) (CC0).

The picture check uses third-party code (an image model library and TensorFlow.js). Their licences are in [`public/vendor/model/LICENSES.txt`](../public/vendor/model/LICENSES.txt) and must stay with the files.
