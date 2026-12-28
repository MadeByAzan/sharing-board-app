# Set it up by hand

No AI, no coding. You copy a few commands and change a few words. Prefer one click? Use the button in the [README](../README.md#set-it-up).

## 1. Get ready

- A free [Cloudflare account](https://dash.cloudflare.com/sign-up). Confirm your email address, or the later steps fail.
- [Node.js](https://nodejs.org), the version marked LTS. Cloudflare's setup tool runs on it.
- A terminal: **Terminal** on a Mac, **PowerShell** on Windows.

Check that Node.js is there. This should print a version number:

```sh
node --version
```

## 2. Switch on file storage

In the [Cloudflare dashboard](https://dash.cloudflare.com), go to **Storage & databases > R2** and switch it on. Cloudflare may ask for a payment card. The free allowance is far more than the board uses with its normal settings.

## 3. Get the code

With [git](https://git-scm.com):

```sh
git clone https://github.com/madebyazan/sharing-board-app
cd sharing-board-app
```

Without git: on the project's GitHub page, press **Code > Download ZIP**, unzip it, then type `cd ` in the terminal, drag the folder in and press Enter.

## 4. Make it yours

Open `public/settings.js` in any text editor. Each setting has a line above it saying what it does. The ones most people change:

```js
boardName: 'Fridge',
expireAfterHours: 72,
```

- Keep the quote marks and the commas.
- `expireAfterHours` is how long things stay, in hours. A week is `168`. `null` keeps them forever.
- The web address comes from `name` in `wrangler.jsonc`. Use small letters, numbers and dashes. If you already have a Worker with that name, change it, or deploying will replace it.

Want a different look as well? Edit `public/style.css`: see [Style it your way](guide.md#style-it-your-way).

You can skip this step and change things later. Until you change the timer, things clear after 24 hours.

## 5. Put it online

Sign in. This opens your browser:

```sh
npx wrangler@latest login
```

Then deploy:

```sh
npx wrangler@latest deploy
```

If this is your first Worker, it may ask you to pick a `workers.dev` name. That becomes part of your link. It then makes the database and the storage for you and prints the link.

## 6. Check it works

1. Open the link and add a note.
2. Open the same link on your phone. The note should be there.
3. Go back to the device you added the note on and delete it there. Only the browser that added something can delete it, unless you set `anyoneCanDelete: true`.

## 7. Choose who gets in

Until you do this, anyone with the link can open the board.

- **Just you, family or friends:** [add a password](guide.md#add-a-password).
- **Work:** [give each person their own login](guide.md#put-a-login-in-front-cloudflare-access).

## Later on

**Change a setting:** edit `public/settings.js`, then run `npx wrangler@latest deploy` again. Your notes and files stay.

**Get the newest version:** if you used git, run `git pull`, then deploy again. If git says your settings clash, keep your own values. If you downloaded the ZIP, download the new one, copy your own `public/settings.js` and `wrangler.jsonc` into it (and `public/style.css` if you changed it), then deploy from the new folder.

**Use your own domain:** see the [guide](guide.md#recipes).

**Take it down:** run `npx wrangler@latest delete`. Then remove the board's database (D1) and bucket (R2) in the Cloudflare dashboard. That deletes everything on the board for good.

## If you used one click

Cloudflare made a copy of this project in your GitHub account and connected it to your board, so you don't need a terminal.

**Change a setting:**

1. Open your copy on GitHub, then `public/settings.js`.
2. Press the pencil, make your change, and press **Commit changes**.
3. Cloudflare puts it online again by itself. Give it a minute or two, then refresh the board.

If nothing happens, open your Worker in the Cloudflare dashboard and look at its builds.

**Add a password:** use the [dashboard way](guide.md#add-a-password).

**Get the newest version:** your copy doesn't update by itself. Upload the new files to it on GitHub, but keep your own `public/settings.js` and `wrangler.jsonc` (and `public/style.css` if you changed it).

## If something goes wrong

| What you see | What to do |
| --- | --- |
| `command not found: npx` | Install Node.js, then open a new terminal window. |
| An error that mentions R2 | Do step 2, then deploy again. |
| "You need to verify your email address" | Press the link in Cloudflare's email, then deploy again. |
| "Not authenticated", or it asks for a token | Run `npx wrangler@latest login` again. |
| The page loads but shows a red dot | Wait a minute and refresh. A new board can take a moment. |
| It still shows the old name or colours | Check you saved the file and deployed again, then refresh the page. |
| "Too many wrong passwords" | Wait an hour, or use another connection. |
| "Board is full" | Delete something, wait for things to expire, or raise the limits in the settings. |
