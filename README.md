# Parc Fermé (web)

A Gran Turismo 7 collection tracker that anyone can use. Every car in the game,
which ones you own, which ones you are missing, what each costs, and what it
would take to finish any collection you care about: a manufacturer, a class, a
region, or the whole game.

This is the public, multi-user rebuild of
[Parc Fermé](https://github.com/devinp-24/Parc-Ferme), the original single-owner
app with an Express server ([demo video](https://youtu.be/IC3AjvdyErU)). Same
design, same data, same maths. What changed is where things live:

| | Parc Fermé (original) | Parc Fermé (web) |
| --- | --- | --- |
| Who can use it | one owner; everyone else sees a read-only copy | everyone, each with their own garage |
| Your garage | a JSON file on the server | your own browser (no account) |
| Catalogue sync | the server, hourly | a GitHub Action, daily after the 00:00 UTC rotation |
| Photos | resized on request by the server | resized once at build time |
| Hosting | an always-on Node server | static files on Cloudflare Pages, free |

## How it works

```
GitHub Action (daily) ──> sync 3 sources ──> catalogue.json + history.json
                     └──> resize new photos ──> /img/*.webp
                     └──> vite build ──> Cloudflare Pages
Browser ──> static files + garage in localStorage
```

Nothing runs when someone opens the page. That is why it can be free, cannot
go to sleep, and does not mind a busy day on Reddit.

### Your garage

- Saved in your browser's `localStorage`. No sign-up, nothing sent anywhere.
- **Export / Import** in the footer give you a file to keep. Exports from the
  original server version import unchanged.
- **Copy a share link** puts the cars you own into the link itself
  (`#garage=…`, about 140 characters). Anyone who opens it sees your garage,
  read-only; on another device of yours, *Make this my garage* copies it over.
  Only ownership travels: shortlist, notes, price overrides and credits stay
  private. The part after `#` is never sent to a server.
- The cost of no accounts: a garage lives on one device, and clearing the
  site's data deletes it. The footer says so.

## Run it locally

Needs Node 20 or newer.

```bash
npm install
npm run data      # sync the sources, resize photos into app/public/ (first run: a few minutes)
npm run dev       # http://localhost:5177
```

`npm run data -- --no-photos` skips the photo pass (the page then shows
silhouettes). `npm run data:full` re-reads every source from scratch.
`npm run build && npm run preview` serves exactly what gets deployed.

## Deploy (one-time setup)

1. **Cloudflare.** Create a free account. Copy your **Account ID** (on the
   dashboard's account home, or in the URL). Then create an API token: *My
   Profile → API Tokens → Create Token → Custom token*, with the permission
   **Account · Cloudflare Pages · Edit**.
2. **GitHub.** In this repo, *Settings → Secrets and variables → Actions*:
   - Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`
   - Variables (optional):
     - `CF_PAGES_PROJECT`: the Pages project name, default `parc-ferme`
       (which becomes `parc-ferme.pages.dev` if that name is free)
     - `KOFI_URL`: turns on the tip jar: a "Found it useful? Buy me a coffee"
       link in the footer, and a one-time thank-you card at the first of three
       moments: closing a roll call with 10+ cars ticked, the garage reaching 25
       cars by any route, or a visit on a third different day (after 25 seconds
       on the page). Anyone who taps it is never asked again; "Maybe later"
       waits 30 days. Set your Ko-fi coffee price to $3 to match the wording.
     - `EXAMPLE_GARAGE_URL`: a share link to an example garage, offered to
       first-time visitors
3. **Run it.** *Actions → Daily build → Run workflow.* The first run creates the
   Pages project and downloads every photo once, so it takes several minutes.
   After that, a normal day takes about a minute and downloads one tarball.

To show visitor numbers, turn on **Web Analytics** for the project in the
Cloudflare dashboard. It is free and cookie-free.

### The daily build

[`.github/workflows/daily.yml`](.github/workflows/daily.yml) runs at 00:15 UTC,
and hourly until 04:15 in case gt7info publishes late. Runs that find nothing
new stop before deploying. A push to `main` or a manual run always deploys.

- The sync's working files and every resized photo are kept between runs with
  `actions/cache`, so each photo is downloaded from the official site once.
- If a sync loses prices for more than 15 cars (a source was down), the build
  refuses to publish and yesterday's site stays up.
- GitHub pauses scheduled workflows in a repository with no commits for 60
  days, and emails a warning first. One click on *Enable workflow* (or any
  commit) starts it again.

### Making the example garage link

On the original site, use *Export garage*. On this site, *Import a garage*
with that file, then *Copy a share link*, and put the link into the
`EXAMPLE_GARAGE_URL` variable. Run the workflow once to rebuild.

## Where the data comes from

No API key, no quota. Three public sources are merged by the game's own car ID:

| Source | Gives us | Refreshed |
| --- | --- | --- |
| [gt7info](https://github.com/ddm999/gt7info) (MIT-0) | every car ID, makers, Brand Central prices, rewards, roulette tickets, and every day's Used and Legend dealership stock since March 2022 | daily |
| [gran-turismo.com car list](https://www.gran-turismo.com/us/gt7/carlist/) | specs and Polyphony's photography | weekly, or as soon as gt7info lists a car it does not have |
| [Gran Turismo Wiki](https://gran-turismo.fandom.com/) (CC BY-SA) | current Brand Central prices for cars added after gt7info's price list was frozen, Power Pack DLC cars, other ways to obtain each car | every two weeks; new cars immediately |

Prices are resolved per car, and the app always says where a number came from:
list price, today's dealership price, the last price a car was seen at, or
your own override.

## Layout

```
shared/            pure logic + design tokens
  collection.js    filtering, sorting, grouping, the credits maths
  garage.js        the garage's rules (what a change may contain, import format)
pipeline/          the daily build's sync and photo pass (Node only)
  sync/            gt7info.mjs, official.mjs, wiki.mjs -> merge.mjs -> catalogue
  images.mjs       official photos -> WebP at 320 / 800 / 1600 px, logos -> monochrome
scripts/
  build-data.mjs   sync + photos -> app/public/data and app/public/img
app/               Vite + React
  src/lib/garage.js  the garage in localStorage
  src/lib/share.js   share links
  public/_headers    Cloudflare Pages caching rules
```

---

A free, fan-made tool with no ads. Not affiliated with Polyphony Digital or Sony
Interactive Entertainment. Car photography and logos are Polyphony's, taken from
their public car list. The car list, prices and dealership history are
gt7info's and the Gran Turismo Wiki's.
