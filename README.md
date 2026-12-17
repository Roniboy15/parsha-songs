# Parasha Songs

Parasha Songs connects songs to the weekly Torah reading. Visitors can switch between German, English and Hebrew, browse 54 parashot, find approved songs, read their verses and submit new links. Hebrew uses a right-to-left layout. The calendar defaults to the Diaspora in Zurich time and can be switched to Israel in the footer.

## Development

Use Node.js 24. Install dependencies with `npm ci`. Run `npm test`, then `npm start` and open [the local site](http://localhost:3000). Use `npm run dev` for automatic server restarts.

Without `DATABASE_URL`, the server creates a local SQLite database in the working directory. A fresh database contains no songs. The integration test uses its own temporary database and disables all external notifications.

## Deployment

The existing Render web service runs the Node app and connects to Render Postgres via `DATABASE_URL`. The new interface uses the same tables and song IDs. Keep the existing database and environment settings. Build with `npm ci` and start with `npm start` or `node src/server.js`. The server listens on Render's `PORT`.

* Set `NODE_ENV` to `production`. Use a persistent, random `SESSION_SECRET` and an independent `ADMIN_TOKEN`. Without a configured session secret the server generates one per process and sessions expire on restart.
* Sign in at `/admin` to review submissions, remove associations, and view visit statistics. Public submissions stay pending until approved. The administration page has no navigation link and asks crawlers to skip indexing.
* Optional notifications use `NOTIFY_EMAIL` with Brevo (`BREVO_API_KEY` and `NOTIFY_FROM`) or SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` and `SMTP_PASS`). Alternatively configure `NOTIFY_WEBHOOK`.
* Add `parasha-songs.com` to the existing Render service. At Namecheap, set the `@` A record to `216.24.57.1` and the `www` CNAME to `parsha-songs.onrender.com`. Replace the default parking and forwarding entries for those hostnames and preserve unrelated records. Follow [Render's Namecheap instructions](https://render.com/docs/configure-namecheap-dns) and verify both names in Render.
* Once HTTPS is working, set `PUBLIC_BASE_URL` to `https://parasha-songs.com`. If configured, `APPROVAL_BASE_URL` takes precedence for email approval links.

## Data and services

* `GET /api/library?loc=diaspora` returns the calendar, portion metadata and one entry per approved song ID. Each entry contains `references` and `urls`. An individual song counts once in each matching parasha and once across a combined reading. The interface searches this small catalogue locally. Older Tanach chapter associations remain searchable.
* [Hebcal](https://hebcal.github.io/api/core/) supplies the weekly schedule and [leyning](https://hebcal.github.io/api/leyning/) supplies the verse ranges. Numeric positions map to existing IDs in `data/parshiot.json`. Holiday weeks advance to the next regular reading. Combined readings include both portions.
* `POST /api/links` accepts `song.title`, optional `song.external_url` and `song.urls`, and a `references` list. Each item specifies `parasha_id`, `target_kind` and `verse_ref`. Enter `45:3, 5-6, 48:16` for disjoint verses in Genesis or add a separate item for another book or haftarah. Torah passages are assigned to the portions they intersect. The limit is 40 references after splitting. To extend an existing recording, pass its approved `existing_link_id`. Additional URLs can be submitted on their own.
* A single submission is reviewed as a unit. On startup the server adds a nullable `links.extras` column for additional references and URLs in both Postgres and SQLite. The first reference stays in the original columns. Old records require no data conversion.
* `GET /api/passage/:id?lang=de&position=0` returns Hebrew and the requested translation for a published association. Take `id` and `position` from the individual reference. Substitute `en` or `he` for English or Hebrew only. The server supports individual verses and ranges such as `45:3-4`. It preserves older free-text references.
* The [Sefaria text API](https://developers.sefaria.org/reference/get-v3-texts) supplies Tanach with Nikkud, a German edition and JPS 1917. `data/passages.json` holds public-domain editions with their source metadata. New passages load on demand. To extend the offline set, run `node scripts/cache-passages.mjs https://parasha-songs.com/api/library`. The script skips complete entries and stops when rate limited.
* Spotify covers use [oEmbed](https://developer.spotify.com/documentation/embeds/reference/oembed). YouTube thumbnails are displayed from YouTube. The listening menu offers approved direct links, including Zing. For Spotify, Apple Music and YouTube track URLs, it also offers [MusicLink](https://musiclink.one/) and separate title searches.
* To display matched links inside the menu, set `MUSICLINK_API_KEY` in the Render web service environment using a [MusicLink API key](https://musiclink.one/dashboard/keys) and redeploy. Only published tracks are sent for [resolution](https://musiclink.one/docs). Results are cached for 24 hours per process. Matching depends on catalogue coverage. Zing links are entered manually. Without a key the external MusicLink lookup and title searches remain available. Fonts are served locally with their licences in `public/fonts`.
