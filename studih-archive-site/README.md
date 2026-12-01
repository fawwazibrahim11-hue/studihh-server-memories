# The Studih Archives — Discord-style message viewer

A read-only website for browsing the server's exported message history. It looks and behaves like Discord's desktop client (dark theme), but has no message box, no login and no connection to Discord.

## What's in here

```
data/the_studih_archives.csv      the original export (source of truth)
tools/build_data.py               CSV → site/data/messages.json importer
site/index.html                   the website
site/assets/app.css               Discord dark theme
site/assets/app.js                viewer: rendering, search, profiles, navigation
site/data/messages.json           generated data (one message per line)
dist/studih-archive-offline.html  single-file version: double-click to open, no server
```

## Opening it

* **Easiest:** open `dist/studih-archive-offline.html` in any browser.
* **Folder version:** browsers won't load `data/messages.json` from a `file://` page, so serve the folder:
  `cd site && python3 -m http.server 8000`, then visit http://localhost:8000. Any static host (GitHub Pages, Netlify, Vercel) works too.

## Updating with a new export

```
python3 tools/build_data.py data/the_studih_archives.csv site/data/messages.json \
        --server "The Studih" --channel general \
        --standalone dist/studih-archive-offline.html
```

The importer keeps every row (empty fields are fine), copies content, attachments and reactions byte-for-byte, and sorts chronologically with a stable sort so equal timestamps keep their CSV order. It asserts that the output message count equals the CSV row count.

## Search syntax

| Filter | Example |
|---|---|
| words (all must appear) | `minecraft server` |
| exact phrase | `"this is nice"` |
| author | `from:shazayk`, `from:"name with spaces"`, or an Author ID |
| content type | `has:attachment` `has:image` `has:video` `has:audio` `has:file` `has:link` `has:embed` `has:reaction` |
| dates | `before:2026-09-01` `after:2026-10-10` `during:2026-09-15` `during:2026-09` (whole month) |

Filters combine: `from:raregamer0967 has:link during:2026-10`.

Shortcuts: `Ctrl/⌘+F` or `/` focuses search, `Ctrl+Home` / `Ctrl+End` jump to the first / latest message, `Esc` closes popups. Every message has a copyable link (`#m-<number>`).

## Themes

Click the cog next to **Archive viewer** (or the palette icon in the left rail) to choose Discord's **Light**, **Ash**, **Dark** or **Onyx** theme, or **Sync** to follow your computer's light/dark setting. Onyx is the default. Your choice is saved in the browser.

## Notes

* The CSV doesn't name the channel, so it's shown as **#general**. Change it with `--channel`.
* Attachments are Discord CDN links that expired on 16 Oct 2026. They appear as file cards showing the expiry date. If a link still works where the site is hosted, the image is shown inline.
* Link previews (YouTube, Tenor/Klipy GIFs, Spotify, TikTok…) are built from the URL alone. No page titles or thumbnails are fetched, so nothing is invented.
* Avatars are Discord-style default colours with initials, because the export contains no avatar images.
