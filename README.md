# Video Link Extractor Pro (v7.3)

A browser extension for **Chromium-based browsers** (Chrome, Edge, Brave, Opera, Vivaldi, ...) that finds the video and audio links a page uses, shows them in its popup, and lets you play, copy, export or download them.

![Video Link Extractor Pro Screenshot](screenshot-new.png)

- [Install](#-install)
- [The popup](#-the-popup)
- [⬇ Download in the browser](#-download-in-the-browser)
- [⚙ Settings](#-settings)
- [What it finds](#-what-it-finds)
- [DRM and encryption](#-drm-and-encryption)
- [Privacy](#-privacy)
- [For developers](#-for-developers)

---

## 📥 Install

1. Clone or download this repository.
2. Open `chrome://extensions/` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this folder.

Chrome does not update an unpacked extension by itself: the version shown in `chrome://extensions` tells you which build is loaded.

---

## 🎬 The popup

Open a page with a video, then click the extension's icon. Each link the page used is a **card**.

### The list
- **One list per page.** When the tab goes to another page, the list starts over; going **Back** brings the old list back (the last 3 pages of each tab are kept). **Clear** empties the tab.
- **Live.** While the popup is open, new links appear as they are found, and the popup follows the tab to its next page. A ▶ Play preview keeps playing.
- **📌 Side panel.** The popup closes when you click the page. **📌** opens the same list in Chrome's side panel instead: it stays open while you use the page and shows the list of the tab you are on. The last 5 tabs keep their ticks, filter and search; a ▶ Play preview ends when you leave its tab. (Chrome 116 or newer.)
- **One card per video.** A stream fetched as many numbered pieces is one **🧩 segments** card, not hundreds. A master playlist lists its qualities under **📶 N tracks**.
- **Filters:** All, 🎬 Streams (HLS / DASH), 🎥 Videos, 🎵 Audio, ⏱ Short (up to a minute, or under 500 KB: UI sounds, previews, ads), 💬 Subs, 🧩 Embeds, 🔒 DRM. Plus **search** (URL, domain, file name) and **sort** (quality, newest, oldest).
- **⭐ Best only:** when a video comes in several qualities, only the best one is ticked, so Copy and the exports give one link per video. The pieces of a file that is listed whole (**📦 Whole file**) are unticked too. Boxes you tick by hand stay as you set them.

### Card buttons

| Button | What it does |
| :--- | :--- |
| **▶ Play** | Plays the link in the popup (hls.js for HLS), or in a tab of its own (see *Settings*) |
| **⬇ Save** | Saves the file through the browser's downloads (on a 🧩 card: **⬇ .m3u8**, a playlist of every piece for ffmpeg) |
| **⬇ Download** | On HLS, DASH and 🧩 cards: downloads the whole stream as one file, in the browser (see below) |
| **📱 QR** | A QR code of the link, to open it on a phone |
| **Copy** | `URL` |
| **+ Ref** | `URL\|Referer` |
| **+ Name** | `URL\|Referer\|Name` |
| **yt-dlp** | A complete `yt-dlp --add-header ... "URL"` command (on a 🧩 card: **ffmpeg**, the command that joins the exported .m3u8) |

The **name** is the one the page gives that video (structured data naming the file, the video's label or caption, the text of a link to it, or the title a music player gives the system media controls), else the page's own name, else the file name. A card you copied gets **✓ Copied**.

### What a card shows
- The kind, the best quality (`1080p`), the length (`🕒 42:10`, or `🔴 Live`), the file size, and for signed links the time left (`⏳ 5 h left`).
- Where it was found when it was not the network itself: `🔎 By content`, `🔗 On page`, `🔓 Hidden link`, `🎞 Player list`, `🧪 Player buffer`, `🪟 Blank frame`, `📡 Message`, ...
- Formats: `🎞 HEVC · HDR10 · Atmos · E-AC-3`; ads stitched into the stream (`📢 N ad breaks`); low-latency HLS, content steering.
- Panels that open on a click: **📶 N tracks** (each quality / audio / subtitle track, with its own Copy, + Ref, + Name), **🔐 N headers** (the headers the page sent, with yt-dlp / curl commands that send them too), **🎚 N DASH tracks** (each track's file or segment list), **🧰 More** (how it was requested, I-frame and thumbnail playlists, session data).
- **🔍 Resolve** on a Vimeo, JW Player, Wistia, Dailymotion, Streamable, Brightcove or Kaltura embed: asks that player's own service for its streams, only when you press it.

### Above the list
- **🌐 This page is supported by yt-dlp**: on a video page of a site yt-dlp has an extractor for, the page's own address in the card formats, with the site as Referer.
- **⏯ N players wait for a click**: players that load nothing until clicked, with **Show**, **▶ Click** (clicks it in the page, so its video is found) and **Copy** when its address is known.
- Banners for DRM playback on the page, and for media that is not a file at all (WebRTC, WHEP, WebSocket, WebTransport, WebCodecs).

### Toolbar
- **Copy (N)** copies the ticked links; **Export** saves them as a **yt-dlp batch** (`.txt`, each Referer noted above its link), a **VLC / mpv playlist** (`.m3u`), **JSON**, or a **HAR** file of their requests (cookies and tokens left out).
- **📱 Mobile** reads the page again as an iPhone, for sites that give phones a direct MP4 (automatic when nothing is found in 5 s: see *Settings*).
- **🔎 Deep** scrolls the page (and its frames) to the end and back, hovers its players and wakes lazy ones, so videos that load only on scroll or hover are found (up to 15 s).
- **🕘** lists your last 20 copies, with **📋 Remember copies** on.

---

## ⬇ Download in the browser

**⬇ Download** on an HLS, DASH or 🧩 card opens a download tab next to the page. Pick the quality (plus audio and subtitle tracks, when offered), then **Start**. The tab fetches every piece itself, with the page's Referer and the headers the page sent (cookies, tokens), strips spoofed image headers on disguised MPEG-TS segments, and saves one file per track:

| Stream | Saved as |
| :--- | :--- |
| HLS with TS pieces (AES-128 too: decrypted with the key the stream serves; spoofed image headers stripped) | one `.ts` file (plays in VLC / mpv; the tab gives the ffmpeg command for an `.mp4`) |
| HLS with fMP4 pieces, byte ranges | `.mp4` (plus `.m4a` audio and merged `.vtt` subtitles when present) |
| DASH (SegmentTemplate, SegmentTimeline, SegmentList, one file per track) | `.mp4` video + `.m4a` audio (+ `.vtt` / `.ttml` subtitles), with the ffmpeg command that joins video + audio |
| 🧩 segmented stream | the pieces the popup lists, joined |
| Live HLS | recorded until you press **⏹ Stop and save** |

- 6 pieces at a time, each retried; the tab shows progress, speed and time left.
- **Write into a folder as it downloads** (ticked for you above about 1.5 GB): nothing is kept in memory, for long videos.
- DRM-protected streams (SAMPLE-AES, FairPlay, Widevine, PlayReady, encrypted DASH) are refused, and their cards have no ⬇ Download.
- Video and audio are saved as separate files, as the stream delivers them: joining them takes the ffmpeg command the tab shows. Live DASH streams are not supported (use yt-dlp on the manifest).

---

## ⚙ Settings

The **⚙** button next to the sort selector. Kept in this browser (`chrome.storage.local`); each one starts as the extension always worked.

| Setting | Choices |
| :--- | :--- |
| **🌐 Language** | **Auto** (default: the browser's language, else English), English, Español, Português, Français, Deutsch, Italiano, Русский, 中文 (简体), 日本語, 한국어. The popup, the player and the download tab. Links, names and everything copied or exported stay exactly as they are. |
| **▶ Play opens** | **In the popup** (default) or **In a new tab**: a player tab with the link's own Referer, so it keeps playing whatever you open next. |
| **📱 Mobile scan** | **⚡ Smart** (default: when nothing is found in 5 s), **🔄 Always**, **⏸ Off** (only when you press 📱 Mobile). |
| **📌 Toolbar icon opens** | **The popup** (default) or **The side panel**. |
| **🔢 Count on the toolbar icon** | On (default) / off. |
| **📋 Remember copies** | Off (default) / on: keep the last 20 copies (🕘) and the ✓ Copied marks after the browser closes. Off deletes them. |
| **🚫 Don't scan this site** / **Sites not scanned** | Empty by default. A listed site (`example.com` also covers its subdomains) gets no scanning at all; the popup says **⏸ Not scanning this site** with a button to take it off the list. |
| **🎯 Also list addresses matching** | Empty by default. One pattern per line: `*` stands for any text (`example.com/api/*/stream`), or a `/regular expression/` whose `( )` groups, if it has any, give the address to list (`/(.*\/clip\.bin)\?part=\d+/` lists `clip.bin` without `?part=`). Lines starting with `#` are notes. Checked on every request of the pages you visit; links found this way say **🎯 Your pattern**. |
| **🙈 Hide links matching** | Empty by default. The same patterns: matching links are left out of the popup's list, its copies and its exports. They are still collected, and come back when you remove the pattern. |

---

## 🔍 What it finds

| Where | What |
| :--- | :--- |
| **Network** | Every request whose address, type or `Content-Disposition` says media; requests of the site's service worker; playlists recognised by their content at addresses that do not say so; a file fetched in byte ranges named in its address (`bytestart=` / `byteend=`, `bytes=0-1023`) also as **📦 Whole file**, the address without them. |
| **In the page** | Hooks on `fetch`, `XMLHttpRequest`, hls.js, `<video>` / `<audio>` sources, also inside Shadow DOM and in frames without an address (`about:blank`, `srcdoc`); media URLs in JSON answers, inline scripts and messages (WebSocket, `postMessage`, workers, server events), also escaped, percent-encoded, base64 or relative; HLS playlists the page makes itself instead of loading them from an address (in an API answer, a `blob:` or `data:` address), as **📝 In-memory playlist**. |
| **Page markup** | Download links, `og:video` / `og:audio` tags, `data-*` player settings, frames and objects showing a file; embedded players of the big video platforms (listed as 🧩 Embeds, for yt-dlp). |
| **Players** | JW Player and video.js playlists, including items not loaded yet; streams a player builds itself (Media Source Extensions) traced back to their pieces; whole files played from memory (`blob:`, Web Audio) traced back to their address. |
| **Manifests** | Qualities, audio / subtitle tracks, length, codecs, HDR, ads, low latency and steering of HLS, DASH, Smooth Streaming and HDS; `.pls` / `.asx` / `.xspf` playlists, Icecast / SHOUTcast radio, RSS / Atom podcast feeds. |

Formats: HLS (`.m3u8`, also served as `application/mpegurl` or `application/octet-stream-m3u8`), DASH (`.mpd`), Smooth Streaming, HDS; video `.mp4 .webm .mkv .mov .avi .flv .m4v .ogv .wmv .3gp .mpg .mpeg .asf`; audio `.mp3 .aac .flac .wav .ogg .opus .m4a .wma .weba`, and `application/ogg`; subtitles `.vtt .srt .ttml .ass .ssa .sbv .scc`.

**What no extension can find:** videos the site does not send to your browser, such as locked posts of accounts you have not paid for. The server sends only a preview there, so there is no link to find.

### Streams in pieces
Players that fetch a stream as many numbered pieces (`seg_0001.m4s`, ...) get one **🧩 segments** card, with its init file. Pieces are grouped only when at least 3 requests share folder, name pattern and query, exactly one number changes at a steady step, and the page's player code fetched them (so a gallery of `clip1.mp4`, `clip2.mp4` stays separate videos). Raw `.ts` / `.m4s` chunks are never listed one by one. **⬇ .m3u8** exports a playlist of every piece for ffmpeg; **⬇ Download** joins them in the browser. A 📝 playlist the page made in memory gets a 🧩 card too: **⬇ .m3u8** saves the page's own playlist, keys included.

---

## 🔒 DRM and encryption

Encrypted streams are listed like any other and labelled, so you can tell them apart:

- **🔒 DRM**: found from browser DRM playback (EME: key system, key IDs), DRM tags in HLS / DASH / Smooth manifests (Widevine, PlayReady, FairPlay), `pssh` boxes in MP4 headers, license-server requests, and known DRM audio hosts. The 🔒 DRM filter lists only confirmed ones.
- **🔑 AES-128**: plain HLS encryption whose key is served openly. Not DRM: yt-dlp, ffmpeg and ⬇ Download handle it.

> **Detection and labelling only.** The extension does not decrypt DRM, obtain licenses or bypass any protection. A DRM-protected link needs a DRM-capable player.

---

## 🔐 Privacy

Everything happens in your browser. There is no server, no account, no analytics, and no code loaded from the internet: everything the extension runs is in this folder.

- **Nothing is sent to the developer or anyone else.** Links stay in your browser until you copy, export, save, play or download them.
- **What it keeps:** each tab's links (and the request headers the page sent for them), in session storage, gone when the tab closes, on **Clear**, or when the browser closes; your settings, in local storage on this computer (no Chrome sync); with **📋 Remember copies** on, your last 20 copies, until you turn it off.
- **Exports** (JSON, HAR) leave out cookies, `Authorization` and token headers. Only the 🔐 panel's buttons copy them, when you press one.
- **Requests it makes itself** go only to sites the page already uses, for links that page requested or named: reading a playlist (or a file's first 64 KB) once, a `HEAD` request for a file's size, the page again as an iPhone for 📱 Mobile (without cookies), thumbnails, the media when you press **▶ Play** or **⬇ Download**, and **🔍 Resolve** when you press it.
- **What it looks at:** your tabs' requests (addresses and headers) and what pages load, only to pick out media links and their names. That is what `<all_urls>`, `webRequest` and `scripting` are for. `declarativeNetRequest` sets the Referer (and, for ⬇ Download, the page's headers) on the extension's own requests only, never on the pages you browse, and those rules end with their tab or the browser.
- **🔎 Deep** and **▶ Click** act on the page only when you press them.

---

## 🛠 For developers

### Files
The original detection lives in `background.js`, `content.js`, `inject.js` and `popup.js`. Everything added later is an **add-on file** that only adds links (or information about them) and calls straight through to the browser's own functions, so what the earlier layers find never changes:

| Files | Adds |
| :--- | :--- |
| `drm-streams.js` | DRM detection and the 🧩 segment grouping |
| `addon-*.js` | playlists by content, links in the markup, embedded players, service-worker requests, the player buffer (modules 1-5) |
| `addon2-*.js` | hidden links, player lists, blob / Web Audio sources, blank frames, messages, media-session names (modules 6-11) |
| `addon3-*.js` | request headers, WebRTC / WebSocket / WebTransport / WebCodecs, Smooth / HDS, ads, playlists and radio, formats, HLS extras, DASH tracks, 🔍 Resolve, HAR (modules 12-22) |
| `addon4-popup.js` | the page link for yt-dlp |
| `addon5-popup.js` | 🔎 Deep, players waiting for a click, ✓ Copied, 🕘 Recent |
| `addon6-*.js`, `download.html`, `download.js` | ⬇ Download and its tab |
| `addon7-*.js` | the whole file of byte-range pieces, more formats and types, playlists made in memory, your patterns to list / hide (modules 23-26) |
| `addon8-*.js`, `panel.html`, `panel.js` | the 📌 side panel: one `popup.html?tab=<id>` view per tab |
| `addon9-*.js` | decrypted JS configs & in-memory DASH, disguised magic-byte media/segments, outbound Worker messages, Closed Shadow DOM / Blob / Audio / modern player APIs, PerformanceResourceTiming & CacheStorage recovery, `<noscript>` / HTML-entity / JSON-LD / lazy-embed markup, HTTP 206 magic-byte sniffing & extra subtitles, HTTP redirect chains & Cloudflare/Mux/Bunny/PeerTube/Loom/Vidyard resolvers (modules 27-34) |
| `player*.js`, `player.html` | the player tab |
| `i18n.js`, `locales/` | the languages: `locales/keys.js` holds the English texts, each `locales/<code>.js` the same texts in the same order. New texts go at the end of all of them. With English, `i18n.js` does nothing. |

### Tests
The `tests` folder is not part of the extension.

**Prerequisites:**
- **Node.js 18+** and **git** (plus `tar`, built into Windows 10/11, macOS and Linux, used by `run.js`, `perf.js` and `sites.js` to compare against `git HEAD`).
- **Chromium:** Playwright's Chromium (`npx playwright install chromium`), or set `VLE_CHROME` to an existing Chrome / Edge binary.
- **ffmpeg / ffprobe** on `PATH` (only needed for `tests/x6.js`).
- Local test pages bind port `8765` by default; set `VLE_PORT` (e.g. `18765`) if port `8765` is busy or reserved on Windows.

**Quick start:**
```powershell
# Windows PowerShell
node tests/unit.js
$env:VLE_PORT='18765'; node tests/run.js
$env:VLE_PORT='18765'; node tests/x9.js
$env:VLE_PORT='18765'; node tests/sites.js --embeds
```
```bash
# macOS / Linux / Git Bash
node tests/unit.js
VLE_PORT=18765 node tests/run.js
VLE_PORT=18765 node tests/x9.js
VLE_PORT=18765 node tests/sites.js --embeds
```

**Suites:**
- `node tests/unit.js`: the manifest / playlist readers, `addon9` helpers, your patterns, and that every language file lines up with `locales/keys.js` (no browser needed).
- `node tests/run.js`: the committed version (`git HEAD`, or `VLE_OLD=<folder>`) against this folder on `tests/pages`: every old link stored with identical fields, every old card shown the same, every old JSON field kept, the add-on modules find what the pages hold, no script errors.
- `node tests/perf.js`: the same page work timed with the old and new version.
- `node tests/x5.js`: Deep scan, waiting players, ✓ Copied, Remember copies.
- `node tests/x7.js`: modules 23-26: 📦 whole files, the extra formats and types, 📝 playlists made in memory (`blob:`, `data:`, an API answer; a copy of a web playlist not listed twice), 🎯 your patterns and 🙈 hidden links.
- `node tests/x8.js`: ⭐ Best only with files fetched in pieces, and the 📌 side panel (Chrome's real one): following the tabs, kept ticks, a narrow panel, the toolbar icon setting.
- `node tests/x9.js`: modules 27-34: decrypted configs & in-memory DASH, LL-HLS deduplication, HTTP 206 magic-byte sniffing & `.ass`/`fmt=json3` subtitles, disguised HLS/MPEG-TS segments, outbound `Worker.postMessage`, HTTP redirect chain panel (`↪ Redirected`), `PerformanceResourceTiming` & `CacheStorage` recovery, `<noscript>` / HTML-entity / JSON-LD / Closed Shadow DOM, ABR rendition splitting, and extra embed resolvers.
- `node tests/exclude.js`: 🚫 Don't scan this site / excluded host matching across worker restarts.
- `node tests/fixes.js`: things that once went wrong: answers the page streams are not kept in memory, nothing is lost when Chrome stops the idle worker, media that comes late over a WebSocket, padded playlists in an API answer.
- `node tests/x6.js`: ⬇ Download and ▶ Play on real streams made with ffmpeg (TS + AES-128, fMP4 with separate audio, byte ranges, DASH download & in-browser ▶ Play, token-gated ▶ Play & download, disguised PNG-header TS stripping, HLS/DASH subtitle tracks, 🧩 pieces, live, DRM refused), checked with ffprobe.
- `node tests/i18n.js`: the popup, player and download tab in every language, with every copied text identical to English.
- `node tests/sites.js [url ...]`: real sites (needs the internet), old against new. Pass `--embeds` to run only the live 🔍 Resolve embed checks (`tests/pages/embeds.html`), or pass one or more URLs to test specific pages.

### Updating vendored players (hls.js / dash.js)
`hls.min.js` (hls.js **1.7.5**) plays HLS and `dash.all.min.js` (dash.js **5.3.0**, loaded on demand) plays DASH (`.mpd`) in the popup and the player tab. Manifest V3 requires both to be bundled rather than loaded remotely, so update them with the zero-dependency scripts when needed ([hls.js releases](https://github.com/video-dev/hls.js/releases), [dash.js releases](https://github.com/Dash-Industry-Forum/dash.js/releases)):

```bash
node scripts/update-hls.js --check   # check installed vs latest hls.js on npm
node scripts/update-hls.js           # download, verify SHA-512, replace hls.min.js, update README
node scripts/update-hls.js 1.7.5     # pin hls.js to a specific version

node scripts/update-dash.js --check  # check installed vs latest dash.js on npm
node scripts/update-dash.js          # download, verify SHA-512, replace dash.all.min.js, update README
node scripts/update-dash.js 5.3.0    # pin dash.js to a specific version
```

Then reload the extension and press **▶ Play** on an HLS and a DASH stream to verify playback.

---

## 📄 License
Open source under the MIT license.
