# LINE mini app

> [!WARNING]
> The page is published by GitHub Actions to GitHub Pages, with your LIFF ID
> and API URL from the repository's variables. To use the mini app, fork or
> copy this repository to your own GitHub account first; it can't be used from
> this repository as it is.

The book inside LINE. The top page, `line/`, shows the app's name above four tabs:

| Page | Path | What it shows |
|---|---|---|
| Summary | `line/summary/` | A month's income, expenses, savings and left over, and expenses by category (tap one for its subcategories); ‹ › for other months |
| Transactions | `line/list/` | A month's transactions, newest first under a heading for each day, everyday ones or (switched at the top) recurring ones: memo (or category), category and amount, with recurring rows not yet confirmed marked 未確定 / Unconfirmed; ‹ › for other months |
| Add | `line/add/` | A form for one transaction: amount, category, account, date and memo |
| Receipt | `line/scan/` | Take or pick a photo of a receipt; Gemini reads the date, amount and shop into the Add form to check |

Rows get Source = LINE and Paid / received by = the member who added them. Each page
opens directly from its own link, e.g. `https://miniapp.line.me/<LIFF ID>/add`.

## How it works

```
LINE app ──opens──▶ mini app page (line/miniapp/, GitHub Pages)
                        │  POST <API URL>?client=line&action=…, { idToken, ... } as JSON
                        ▼
                    Apps Script web app (gas/src/Api.gs)
                        │  1. verify the ID token with LINE (gas/src/adapters/Line.gs)
                        │  2. look up the LINE user ID on the LINE settings tab
                        ▼
                    Transactions tab
```

| Part | Where | What it does |
|---|---|---|
| Page | `miniapp/index.html`, `app.js`, `style.css` | One page app: signs in with LIFF, shows the page for the path, calls the API |
| Wording | `miniapp/i18n.js` | The page's texts in English and Japanese, shown in the book's language (the phone's until the first answer). The API sends only error codes. Tests in `line/test/` |
| Config | `miniapp/config.js` (not in git) | `window.CONFIG = { liffId, apiUrl }`, written by the Pages workflow from repository variables. See `miniapp/config.example.js` |
| API | `gas/src/Api.gs` | The general web API: the query string `?client=line&action=…` names the client and the action: `init` (dropdown choices, your member name), `add` (one transaction), `summary` (a month's summary), `transactions` (a month's transactions) or `scan` (reads a receipt with `gas/src/Receipt.gs`) |
| LINE client | `gas/src/adapters/Line.gs` | The API's `line` client: checks the ID token with LINE's verify endpoint and finds the caller on the LINE settings tab. Also the *Set up LINE mini app* menu item |
| Publishing | `.github/workflows/line-miniapp.yml` | Copies `miniapp/` to GitHub Pages, under `/line/`, with a copy of `index.html` in `summary/`, `list/`, `add/` and `scan/`, on every push that changes it |

**Who can use it.** Every request carries the ID token LINE gave the page. The
script asks LINE to confirm it was issued for your channel and has not expired,
before reading or writing anything. The LINE user ID in the token must then be
on the **LINE settings** tab, column B, next to a member's name. Anyone else
gets nothing but their own ID, so they can ask to be added. The page holds no
data and no secrets; the API URL and the LIFF ID are kept out of the
repository anyway.

## Set up (once)

You need: the book already set up with clasp (see the [main README](../README.md)),
a LINE account, and your own copy of this repository on GitHub (see the note
at the top).

1. **Create the channel.** In [LINE Developers](https://developers.line.biz/),
   create a provider, then a **LINE MINI App** channel in it. The channel has
   three copies of the app, *Developing*, *Review* and *Published*, each with
   its own LIFF ID. Use **Developing** only: it works without LINE's review,
   and only people with a role on the channel can open it, which suits a
   private app. Review is for LINE's reviewers, and Published gets your
   settings only after the app passes the review. Note two values:
   - **Channel ID**: *Basic settings*.
   - **LIFF ID** of **Developing**: *Web app settings*.
2. **Deploy the script as a web app.** In the Apps Script editor (`npm run
   open:script`): **Deploy → New deployment → Web app**, *Description*:
   `Web API`, *Execute as: Me*, *Who has access: Anyone*. "Anyone" is needed
   because LINE's users are not signed in to Google; step 1 of *Who can use
   it* protects the data. Note the **Web app URL** (it ends in `/exec`): that
   is the **API URL**. You can always find it again in **Deploy → Manage
   deployments**. Make this deployment once and give it new versions after
   that (see *After changing the code*), so the URL never changes.
3. **Connect the script to the channel.** In the sheet: **App → Set up LINE
   mini app…**, paste the Channel ID. It also adds the **LINE settings** tab
   (LINE設定), with a row for each member.
4. **Publish the page.** On GitHub, in your copy's settings (a fork has
   Actions off until you turn them on in its Actions tab):
   - *Pages → Source*: **GitHub Actions**.
   - *Secrets and variables → Actions → Variables*: add `LINE_LIFF_ID` and
     `LINE_API_URL` (the Web app URL from step 2).

   Then run **Actions → Publish LINE mini app → Run workflow**. The page is
   published at `https://<user>.github.io/<repository>/line/`.
5. **Point the channel at the page.** In *Web app settings* for
   **Developing**, set the **Endpoint URL** to that page and select the
   **openid** scope (the ID token needs it). There is nothing to publish, and
   the *Review request* tab is not needed.
6. **Register each member.** Add the other members as **Testers** of the
   channel (*Roles* in LINE Developers); they accept the invitation in LINE.
   Then each member opens the mini app in LINE:
   `https://miniapp.line.me/<Developing LIFF ID>` (send the link in a chat,
   or use the QR code in LINE Developers). The first time, it shows their
   LINE ID. Put it on the **LINE settings** tab, column B, next to their name;
   then they open the mini app again.
7. **Receipts (optional).** The Receipt tab uses the Gemini API key the sheet
   uses: run **App → Import receipts…** once to save it (see the
   [main README](../README.md#importing-receipts)). Photos are sent to
   Gemini to be read and are not kept.

## Optional: an official account to open it from

Members can add a LINE Official Account as a friend and open the mini app from
its chat.

- Create it in [LINE Official Account Manager](https://manager.line.biz/),
  linked to an organization in [LINE Business Manager](https://business.line.biz/)
  (required for new accounts). Turn off the auto-reply and greeting messages.
- Put `https://miniapp.line.me/<Developing LIFF ID>` in its profile or chat.
  Members still need the **Tester** role (step 6).
- If you turn on the Messaging API, pick the MINI App channel's provider:
  LINE user IDs differ per provider.

## After changing the code

- **Script** (`gas/src/`): `npm run push` updates the code, but the web app
  keeps running the version you deployed. Update it in **Deploy → Manage
  deployments → Edit → Version: New version**. The URL stays the same, so
  nothing else changes.
- **Page** (`line/miniapp/`): pushing to `main` publishes it again. The page
  shows at once from the last `init` answer and this month's summary saved on
  the phone; if you change what it reads from them (or an answer changes
  shape), bump
  `CACHE.version` in `app.js` so old copies are ignored. A new page needs its
  name in `PAGES` in `app.js` and in the workflow's `for page in …` list.
  Wording changes in `i18n.js` need only this push, not the script.

## Trying the page locally

Copy `miniapp/config.example.js` to `miniapp/config.js` (git-ignored), fill in
the LIFF ID and the API URL, and serve the folder over HTTPS. LIFF only signs
in on the channel's Endpoint URL, so for real requests either add a second LIFF
app for your local URL or test on the published page.

## Troubleshooting

| You see | Check |
|---|---|
| A 404 page when opening the mini app | The link and `LINE_LIFF_ID` use the **Developing** LIFF ID (Published points at LINE's placeholder page until a review), and its Endpoint URL is the page from step 4 |
| A member cannot open the mini app | They are a **Tester** of the channel and have accepted the invitation |
| 「LINEのログインを確認できませんでした」 / "Could not confirm your LINE login" | *Executions* in the Apps Script editor shows LINE's reason under `doPost` (*LINE verify …*). `Invalid IdToken Audience`: save the Channel ID of **Developing** with *App → Set up LINE mini app*. No ID token: turn on the `openid` scope. `IdToken expired`: close and reopen the mini app |
| Your LINE ID and "not a member" | Put that ID on the LINE settings tab, column B, next to your name |
| The page loads but nothing happens | `config.js` was published (the workflow needs both variables), and the API URL ends in `/exec` |
| Google's "page not found" at the API URL | `LINE_API_URL` is the Web app URL from *Deploy → Manage deployments* (an active deployment, *Who has access: Anyone*), then run the workflow again |
| "Something went wrong" | *Executions* in the Apps Script editor shows the error of `doPost` |
| "Receipt reading is not set up" | Save the Gemini API key with *App → Import receipts…* in the sheet (step 7) |
| `line/summary/`, `line/list/`, `line/add/` or `line/scan/` shows a 404 | Run the workflow again: those folders are made by it |
| An old version answers | Deploy a new version of the web app (see *After changing the code*) |
