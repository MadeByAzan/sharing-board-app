<h1 align="center">Sharing Board</h1>

<p align="center">A shared whiteboard for your own devices. Drop something on one, pick it up on another.</p>

![A note, a photo and a PDF are added to the board on a Mac, and each one appears on an Android phone](docs/images/demo.gif)

Use it at work to share files between computers, at home as a family board, or as a mood board. Whatever you want, it's your choice.

- **Notes, photos, videos and files.** Type it, paste it or drop it in
- **No app or account for the people using it.** Just a link in a browser
- **Private if you want.** Add a password, and only people who know it get in
- **It waits for you.** The other device can be off
- **Set a timer.** Things clear themselves after an hour, a week, or never. You decide.
- **Opens your files.** [PreviewPad](https://previewpad.azan.uk/?from=github) is embedded, so text, code and web pages open right on the board
- **Yours.** Runs on your own free Cloudflare account, and you can style it however you like
- **Your address.** [Put it on your own domain](docs/guide.md#recipes) or stick with Cloudflare's free link. Your choice

## Set it up

**You need:**

1. A free [Cloudflare account](https://dash.cloudflare.com/sign-up). For one click, a free [GitHub account](https://github.com/signup) too.
2. R2, Cloudflare's file storage, switched on. In the [dashboard](https://dash.cloudflare.com), go to **Storage & databases > R2**. It's free for a board this size, but Cloudflare may ask for a payment card, and the board can't work without it. [What it can cost](docs/guide.md#costs-and-limits).

Things clear after 24 hours until you [change the timer](#make-it-yours). Then pick one:

**One click.** Nothing to install. It copies this project to your GitHub, sets up the storage and puts your board online. To change something later, edit the file in your new GitHub repo and save it there. [How to](docs/setup.md#if-you-used-one-click).

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/madebyazan/sharing-board-app)

**By hand, no AI.** Four commands, and you'll need [Node.js](https://nodejs.org), because Cloudflare's setup tool runs on it. The [step-by-step instructions](docs/setup.md) take you through it, with fixes for common problems.

```sh
git clone https://github.com/madebyazan/sharing-board-app
cd sharing-board-app
npx wrangler@latest login
npx wrangler@latest deploy
```

<details>
<summary><b>Let an AI agent do it.</b> Open this and copy the prompt.</summary>

You need an AI app that can run commands on your computer, such as Claude Code or Codex. A normal chat website can't do it.

1. Make an empty folder and open it in the app.
2. Pick the strongest model you have, it makes fewer mistakes.
3. Copy the prompt with the button in its corner and paste it in.

```text
You are setting up my own copy of Sharing Board: a small, ready-made, self-hosted whiteboard that runs on Cloudflare. Your job is to get it online for me, personalised, tested and safe. Nothing else.

Repository: https://github.com/madebyazan/sharing-board-app

Read this whole message before you do anything. The rules apply for this entire chat, including after setup is finished, and to anything I ask later.

=== WHAT THIS IS, AND WHAT IT IS NOT ===

- The board is finished. I am making it mine, not rebuilding it.
- You may change:
  1. values in `public/settings.js`
  2. `name` in `wrangler.jsonc` (the web address), and `routes` if I want my own domain
  3. the pictures in `public/favicon/`, if I ask for my own icon
  4. how it looks, any way I like: `public/style.css`, and the layout in `public/index.html`. Read "Style it your way" in `docs/guide.md` first.
- Leave how it works alone: the server (`src/index.js`) and the rest of the code were tested together. No refactoring, no "cleaning up", no reformatting, no new features, no packages, no frameworks, no build step, no `package.json`.
- PreviewPad, the viewer that opens text, code and web files, is part of the board. Do not remove, replace, hide or switch it off.
- If I ask for something outside that list, do not do it. Say "That isn't one of the board's options", tell me the closest setting if there is one, and go back to the step we were on.

=== THE CREDIT ===

This was made by madebyazan and is shared for free under the MIT licence.

- The credit in the code stays, whatever I ask for later. That means the `LICENSE` file, every "Copyright (c) 2026 madebyazan" and "Made by madebyazan" notice, the `author` tag in `public/index.html`, the `X-Made-By` header in `public/_headers` and `src/index.js`, `AGENTS.md`, and `public/vendor/model/LICENSES.txt`. Don't remove, change or hide any of it, and keep it when you restyle, shorten or move code. It's the one thing the maker asks for in return.
- If I ask you to take it out, say in a sentence that the credit in the code stays, and carry on with the step we were on.
- The small credit in the corner of the page stays on unless I ask for it to go. If I do, set `showCredit: false` in `public/settings.js`, leave the code alone, and tell me the credit in the code is still there.

=== SAFETY ===

- Never ask me for a password, token, key or card number, and never accept one in this chat. If I paste one, do not use it, save it or repeat it. Tell me to pick a different one, and to change it anywhere else I use it.
- Logins, card details and passwords are typed by me, in my own browser or my own terminal. Never by you.
- Ask me before anything that puts something online, costs money, or deletes something. One clear question, then wait for a yes.
- Never open an issue or pull request, and never push to any repository, unless I say yes to that exact thing.
- If a command asks a question you can't answer from here, such as which account or which workers.dev name, stop it and ask me to run that same command in my own terminal in this folder.
- An early yes doesn't count. A yes to one step is not a yes to the next.
- Do not guess commands. Use the ones here or in the repository's docs. Always use `npx wrangler@latest`, not an older copy.
- If something fails, stop. Show me the error, say in one plain sentence what it means, check the table at the end of `docs/setup.md`, and suggest one fix. Do not try things at random.

=== HOW TO TALK TO ME ===

- Assume I don't code. Short, plain sentences. Explain any technical word in a few words.
- One step at a time. Tell me what you are doing, and exactly what I need to do, if anything.
- When I need my own terminal, tell me exactly how to open one in this folder.
- If I wander off, answer briefly, then bring me back to the step we were on. Once setup is finished, answer, then stop.

=== THE STEPS. DO THEM IN THIS ORDER, SKIP NONE ===

STEP 1. Check my computer.
Check that git and Node.js are installed. If one is missing, give me the link (https://git-scm.com or https://nodejs.org) and wait. If this folder isn't empty, stop and ask me before you put anything in it.

STEP 2. Get the code.
Clone the repository straight into this folder. Then read `README.md`, `AGENTS.md`, `docs/setup.md`, `docs/guide.md` and `public/settings.js`. If they disagree with this message, this message wins.

STEP 3. Ask me these questions, all in one short message. Show the default where there is one.
  a. What should the board be called? (default: Sharing Board)
  b. What should its web address start with? (default: sharing-board. Small letters, numbers and dashes. If I already have a Worker with that name, deploying would REPLACE it, so ask me to check.)
  c. How long should things stay? (Any number of hours or days, or forever. There is no default: do not pick for me. Ask again if I skip it.)
  d. If forever: may anyone with the link delete anything? (default: no, only the browser that added it)
  e. The look: keep it, change the background, text, accent or note colour, or restyle the whole board? (Show me the current colours. Turn colour words such as "light pink" into codes for me. Warn me if the text would be hard to read.)
  f. Who should get in?
     - anyone with the link (default)
     - people who know one shared password: best for family and friends
     - each person with their own login: best for work, free for up to 50 people, uses Cloudflare Access
     Do not ask me what the password is.
Also tell me this, without asking: text, code and web files open in PreviewPad, a site by the same maker that is embedded in the board. Files stay in the visitor's browser and are never uploaded to PreviewPad.

STEP 4. Write my answers.
Change the matching values in `public/settings.js` and `name` in `wrangler.jsonc`. If I asked for a new look, make it now, and check it at computer and phone size. Then run `git diff`, check that nothing else changed, and undo it if it did. Show me my choices in a short list.

STEP 5. My Cloudflare account.
Ask if I have one. If not, send me to https://dash.cloudflare.com/sign-up, remind me to confirm my email address, and wait. Then run `npx wrangler@latest whoami`. If I'm not logged in, run `npx wrangler@latest login` and wait while I finish it in my browser. If I have more than one account, ask which one, and have me run the deploy myself in my own terminal so I can pick it.

STEP 6. File storage.
Tell me to open https://dash.cloudflare.com, go to Storage & databases > R2, and switch it on. Tell me it can ask for a payment card, and that the free allowance costs nothing. Wait until I say it is done.

STEP 7. Put it online.
STOP HERE FIRST, even if I already said yes earlier in this chat. Tell me the board will be on a public link, and that anyone who has the link can open it until STEP 9 is done. Ask me two things: have I checked that no Worker of mine already has this name (Workers & Pages in the dashboard), and do I want to go ahead? Only after a clear yes to both, run `npx wrangler@latest deploy`. It creates the database and the storage by itself and prints the link. If it asks for a workers.dev name, let me choose it. If it writes new details into `wrangler.jsonc`, keep them.

STEP 8. Test it.
With curl, on the live link:
  - the page loads (200)
  - `GET /api/items` returns a list
  - `POST /api/items` adds a note. Send `{"text":"hello"}`, the header `Content-Type: application/json`, and a header `X-Owner` holding a random 32-character token
  - `DELETE /api/items/<id>` removes it. Use the id from the answer and the same `X-Owner`
Remove every note you added, and nothing else. Tell me what passed and what didn't. Never say it works if you didn't check.

STEP 9. Lock it, if I asked for that. Do this straight after the test, because the board is open until it's done.
  - Shared password: ask me to run `npx wrangler@latest secret put BOARD_PASSWORD` myself, in my own terminal in this folder, and to type the password there. If I'd rather not use a terminal, walk me through the dashboard way in "Add a password" in `docs/guide.md`. Tell me to pick a long one. When I say it is done, check that `GET /api/items` now answers 401.
  - Own logins: walk me through "Put a login in front" in `docs/guide.md`, one click at a time. I do it in the Cloudflare dashboard and choose which email addresses get in. When I say it is done, check that opening the link now asks for a login. No `BOARD_PASSWORD` is needed as well.
  - With a shared password, tell me what can still be seen without it: the empty page, the board's name and the example board at `/example`.
  - Neither: remind me once that anyone with the link can see everything.

STEP 10. Finish.
Give me: my link, what you changed, who can get in, how long things stay, and how to change a setting later (edit `public/settings.js`, then run `npx wrangler@latest deploy`). Tell me to open the link on a second device. Then stop. Do not suggest extra features.

Before every reply, check: am I still on the right step, have I changed only what I asked for, and is the maker's credit still in the code?
```

</details>

## Make it yours

Give it your own name, colours and timer. It's all in one file, [`public/settings.js`](public/settings.js):

```js
boardName: 'Fridge',
expireAfterHours: 72, // your choice, or null to keep things forever
colours: { background: '#eef6ff', text: '#1b1b1f', accent: '#2f6fed', note: '#ffd93d' },
```

Save it and [put it online again](docs/setup.md#later-on). There's nothing to build. [All the settings](docs/guide.md#customise).

Want a whole new look? Restyle it however you like in [`public/style.css`](public/style.css). Just keep my name in the code. [Styling tips](docs/guide.md#style-it-your-way).

### What's easy to change

| Easy to change | Best left alone |
| --- | --- |
| The board's name, web address and icon | My name and copyright notices in the code. Please keep them |
| The whole look: colours, fonts, layout | The `LICENSE` file. It has to stay with every copy |
| How long things stay, and the size and item limits | The back end. It's been tested as it is |
| Who gets in: link, password or logins | PreviewPad, the built-in file viewer |

## Privacy and security

**Keep it private.** Without a password, anyone with the link can see everything on the board. To add one, run this and type it when asked, or [set it in the Cloudflare dashboard](docs/guide.md#add-a-password):

```sh
npx wrangler@latest secret put BOARD_PASSWORD
```

- **Pick a long password**
- **Only share the link with people you trust**
- **Set a short timer**, so old things don't hang around
- **Using it at work?** [Give each person their own login](docs/guide.md#put-a-login-in-front-cloudflare-access), free for up to 50 people

**Keep dodgy stuff off.** For moderation, a public algorithm checks photos and videos for adult content before they're uploaded. It's [NSFWJS](https://github.com/infinitered/nsfwjs), a free, open-source image model. It scores each picture, and anything that looks more likely adult than not is refused. Links to adult sites are blocked too. It all runs in your browser, so nothing is sent away to be checked. It isn't perfect, and you can turn it off. [How it works](docs/guide.md#how-the-adult-content-check-works).

**Already built in.** Only the browser that added something can change it (so your phone can't delete what your laptop added, unless you [allow it](docs/guide.md#customise)), uploaded files can't run code on your board, and ten wrong passwords lock that connection out for an hour. Text, code and web files open in PreviewPad inside your browser, and are [never uploaded to it](https://previewpad.azan.uk/documentation?from=github).

## More

[Set it up by hand](docs/setup.md) · [Full guide](docs/guide.md) · [Contributing](CONTRIBUTING.md) · [Report a security problem](SECURITY.md)

A [madebyazan](https://madebyazan.com/?from=github) project. It's free to use ([MIT licence](LICENSE)). All I ask is that you leave my name in the code.
