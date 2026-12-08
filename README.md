# JammingTunes

A shared music queue for everyone on your network. One computer plays the music; everyone else
adds YouTube songs from their phone or laptop, and the queue takes turns so nobody hogs it.

## Run it

Download the file for your computer and run it. It opens the **host deck** in your browser; keep
that tab open — it's the speaker for the room.

| Computer | File |
| --- | --- |
| Mac with Apple silicon (M1 and later) | `jammingtunes-macos-arm64` |
| Mac with Intel | `jammingtunes-macos-x64` |
| Windows | `jammingtunes-windows-x64.exe` |
| Linux | `jammingtunes-linux-x64` or `jammingtunes-linux-arm64` |

The terminal shows the session code, a QR code, and the address guests open:

```
  Guests join at http://jammingtunes.local:5001
             or http://192.168.1.20:5001   (en0)
```

`jammingtunes.local` keeps working if your computer's IP address changes; the IP address is there
for devices that can't open `.local` names (some Android phones). The QR code uses the IP address.

### First launch

The files aren't signed with a paid developer certificate, so your computer warns you once.

- **macOS:** open Terminal in the download folder and run
  `chmod +x jammingtunes-macos-* && xattr -d com.apple.quarantine jammingtunes-macos-*`, then start it
  with `./jammingtunes-macos-arm64` (or `-x64`). Alternatively: try to open it, then go to
  *System Settings → Privacy & Security* and choose *Open Anyway*.
- **Windows:** on "Windows protected your PC", choose *More info → Run anyway*. When the firewall
  asks, allow access on **private networks** — guests can't reach you otherwise.
- **Linux:** `chmod +x jammingtunes-linux-*` and run it. If you use a firewall, allow the port
  (5001 by default) and UDP 5353 for `jammingtunes.local`.

### Options

```
--port <number>  Port to listen on (default 5001; if it's busy, the next free one is used)
--no-open        Don't open the host deck in the browser
-h, --help       Show help
```

The session (code, guests, invites, queue, settings) is saved between runs in your user data
folder. Set `JT_DATA_DIR` to keep it elsewhere.

## Who can join

The **Shared QR** switch on the host deck decides:

- **On:** anyone with the session code can ask to join; you let each person in from the deck.
- **Off:** invite only — the shared code stops working.

**Personal invites** (made on the deck, one per person, with their name locked in) always join
straight away. From the deck's People list you can rename, remove, suspend (15 min to 4 hours) or
ban anyone.

## Develop

Needs [Bun](https://bun.sh) 1.4 or later.

```sh
bun install
bun run dev          # restarts on changes; doesn't open the browser
bun test
bun run typecheck
bun run build        # executable for this computer, in dist/
bun run build:all    # all five platforms
```
