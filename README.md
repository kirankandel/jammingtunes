<p align="center"><img src="public/img/logo.svg" alt="JammingTunes" width="360"></p>

# JammingTunes

A shared music queue for everyone on your network. One computer plays the music; everyone else
adds YouTube songs from their phone or laptop, and the queue takes turns so nobody hogs it.

![The host deck: the song playing, the queue below it, and the QR code guests scan to join](docs/screenshots/host-deck.png)

<table>
  <tr>
    <td width="33%" valign="top"><img src="docs/screenshots/guest-room.png" alt="A guest's view on a phone: what's playing, when their song comes up, and the queue"></td>
    <td width="33%" valign="top"><img src="docs/screenshots/search.png" alt="Searching for a song by name, with the one already queued marked In queue"></td>
    <td width="33%" valign="top"><img src="docs/screenshots/join.png" alt="The join page: enter the session code and a name"></td>
  </tr>
  <tr>
    <td valign="top">Guests see what's playing and when their song is up.</td>
    <td valign="top">Search by name or paste a link.</td>
    <td valign="top">Join with the code on the host's screen.</td>
  </tr>
</table>

![TV mode: the video with a quiz question over it, the join code, and what's next](docs/screenshots/tv-mode.png)

## Run it

Download the file for your computer and run it. It opens the **host deck** in your browser; keep
that tab open — it's the speaker for the room.

| Computer | File |
| --- | --- |
| Mac with Apple silicon (M1 and later) | `jammingtunes-macos-arm64` |
| Mac with Intel | `jammingtunes-macos-x64` |
| Windows | `jammingtunes-windows-x64.exe` |
| Linux | `jammingtunes-linux-x64` or `jammingtunes-linux-arm64` |

The terminal shows the session code and the address guests open. The QR code guests scan is on the
host deck:

```
  Guests join at http://192.168.1.20:5001   (en0)
```

If your computer's IP address changes (for example after reconnecting to Wi-Fi), guests need the
new address and have to join again.

If the deck is on a TV or projector, press **TV mode** (or **T**). It hides the host controls and
leaves the video, what's playing, what's next and the join code. **Esc** goes back. On the deck,
**Space** pauses or plays and **N** skips.

The sun and moon button switches between light and dark. It's on every page, and each person's choice
stays on their own device.

### First launch

The files aren't signed with a paid developer certificate, so your computer warns you once.

- **macOS:** open Terminal in the download folder and run
  `chmod +x jammingtunes-macos-* && xattr -d com.apple.quarantine jammingtunes-macos-*`, then start it
  with `./jammingtunes-macos-arm64` (or `-x64`). Alternatively: try to open it, then go to
  *System Settings → Privacy & Security* and choose *Open Anyway*.
- **Windows:** on "Windows protected your PC", choose *More info → Run anyway*. When the firewall
  asks, allow access on **private networks** — guests can't reach you otherwise.
- **Linux:** `chmod +x jammingtunes-linux-*` and run it. If you use a firewall, allow the port
  (5001 by default).

### Options

```
--port <number>  Port to listen on (default 5001; if it's busy, the next free one is used)
--no-open        Don't open the host deck in the browser
-h, --help       Show help
```

The session (code, guests, invites, queue, settings) is saved between runs in your user data
folder. Set `JT_DATA_DIR` to keep it elsewhere.

### Song search

Guests and the host can type a song name instead of pasting a link. By default this reads
YouTube's public search page: nothing to set up, but it can stop working if YouTube changes that
page (pasting a link still works). For the official route, create a YouTube Data API key in
Google Cloud and start with `JT_YOUTUBE_API_KEY=<key>`; the free quota covers about 100
searches a day.

### Playlists and albums

Anyone can paste a YouTube playlist, album or mix link into **Add a song** and add all of its songs
(up to 100 are read). They count as that person's own: the first 4 go into Up next and up to 50 wait
in Saved for later, moving up as songs play. A link to a song inside a playlist offers both. Private
playlists and personal mixes can't be read. The API key above is used for playlists too.

## Fair play

The queue takes turns: one song per person each round. Everyone, the host included, can have up
to 4 songs waiting at a time; once one plays or is removed, they can add another. The host can
still move or remove any song, and guests can vote to skip the one playing. Guests can also ask
the host to pause, resume, or turn it up or down; the request shows on the deck, and the host
decides.

## Chat

Everyone in the room can chat from their phone; new messages also float over the host's video
for a few seconds. Messages are plain text, up to 300 characters, and disappear after 8 hours.
The host can delete any message, and blocking someone removes theirs.
Type **@** to mention someone: their name shows bold in their colour, and they see the message
highlighted.

Now and then the room teases someone, in chat and over the video. Anyone can earn it: by loving,
disliking or skipping their own song, adding 20 at once, playing the same one again, disliking
everything, loving everything, changing their mind about a song, writing in capitals, or sending 5
messages in a row. Songs earn it too, when they're voted off, or nobody notices them. The host also
gets it for skipping or pausing too much, or moving their own song up, and guests for voting to skip,
a quiz they'd rather forget, or being everywhere one day and silent the next (or the reverse). There
are 28 things to get caught at, with 15 lines for each, and none comes back until the rest have been
used. To add your own, edit `server/banter-lines.ts`.

Small things get at most one line a minute, and one every 5 minutes about the same guest. A song
voted off, the host skipping one people loved, and a quiz score worth teasing always get one. Under
**Banter** in the deck's settings, the host can turn off either kind.

Guests can tap **Didn't get it** on a banter line in chat, which sends it to the host. Under **Banter**
in the deck's settings, the host retires it, so it never comes back, or keeps it. Retired lines stay
listed there and can be brought back.

To compare days, JammingTunes keeps a count of how much each name did in each hour, for the last 5 days
the room was open. It never keeps what they wrote or played for this. The days can be far apart, so a
Monday compares with Friday, and a party with the one before.

## Quiz & polls

**Ask the room** starts one of three things. The host and co-hosts always can, and guests can too if
the host allows it. Only one is open at a time, apart from an open quiz (below). It shows over the host's video and in everyone's
**Quiz & polls** section, with the earlier ones listed below it.

- **Poll:** people can change their vote until it closes.
- **Question:** one option is right, with an optional explanation. Each person's first answer is
  final, and they see straight away whether it was right. The video shows the answer when the
  question closes.
- **Quiz:** 2 to 10 questions in a row, with 10, 15, 20 or 30 seconds for each. Play it live, everyone
  together, or leave it open for people to play when they like.

<p align="center"><img src="docs/screenshots/quiz.png" alt="A quiz on a guest's phone: the right answer marked, how the room answered, and the points so far" width="280"></p>

In a live quiz, a right answer is worth one point, and a tie goes to whoever answered faster. The answer
shows to everyone at once when the time is up, or as soon as everyone online has answered. Whoever
wrote the quiz can't play it. The host or a co-host can end it early, and the points so far count.
A live quiz that's still running when the app closes isn't kept.

An **open quiz** stays open for 10, 15 or 30 minutes, 1 or 2 hours, or until someone closes it. Each person
starts when they like and gets one try. Their clock starts when a question shows on their screen, and
the next question follows by itself once they answer or run out of time. If they leave the quiz, it
waits for them at the next question. When time is up nobody new can start, but
anyone in the middle of it can finish. They see their score at the end, but who won and the right
answers stay hidden until the quiz closes. Polls, questions and a live quiz can run alongside it, and
it's kept if the app restarts.

**Paste a whole quiz** in the quiz form takes up to 10 questions at once, written in a notes app or by
an AI. It lists each question with its right answer to check before you start. As text, put each
question on its own line with its options below, and mark the right one with a star or an answer line:

```
Who sang Tum Hi Ho?
A) Atif Aslam
B) Arijit Singh *
Why: It made him a star.

Largest planet?
A) Mars
B) Jupiter
Answer: B
```

JSON works too, and can set the times as well. `option` counts from 0, and `seconds`, `minutes` and
`explanation` can be left out:

```json
{
  "seconds": 15,
  "minutes": 10,
  "questions": [
    { "question": "Largest planet?", "options": ["Mars", "Jupiter"], "answer": { "option": 1, "explanation": "By far." } }
  ]
}
```

**Start from** in the quiz form brings back any of the last 10 quizzes started on that device, to play
again or change first. They're kept in that browser only.

**Copy link** on any of them gives a link that opens the room there. It doesn't include the session
code, so people who aren't in yet still join the usual way first.

## Who can join

The **Shared QR** switch on the host deck decides:

- **On:** anyone with the session code can ask to join; you let each person in from the deck.
- **Off:** invite only — the shared code stops working.

**Personal invites** (made on the deck, one per person, with their name locked in) always join
straight away. From the deck's People list you can rename, remove, suspend (15 min to 4 hours) or
ban anyone.

A personal invite's code can also be typed in by hand. It already carries the name, so only people
using the shared code are asked for one.

**Returning guests** skip the code: a phone that has joined before is remembered for 30 days and
comes straight back in under the same name, even after you start a new session. Removing,
suspending or banning someone forgets their device, and with **Shared QR** off only guests
whose personal invite still exists come back this way. If this computer's address changes (a different
Wi-Fi network), guests enter the code once more.

## Co-hosts

The host can share the work: **Make co-host** in the deck's People list gives that guest the
host's controls on their own phone — pause, resume, skip, volume, song limit, moving or removing
any song, deleting chat, answering requests, letting people in, and renaming, removing or
blocking guests.

A few things stay with the host: starting a new session, choosing hosts and co-hosts, and
acting on a host or another co-host. A co-host's own songs follow the same rules as everyone else's.

There are always 2 co-host slots, and one more for every 5 people online beyond 10 (3 slots at
15, 4 at 20). Co-hosts are ranked in the order they were chosen; if people leave and there are
fewer slots, the last-chosen co-hosts are paused, and they get their controls back when people
return. Removing or blocking a co-host, or starting a new session, ends their role. Co-hosts
see names only, not guests' devices or addresses, and personal invites stay with the host.

## Hosting from another device

On the computer that runs JammingTunes, the host deck just opens. That computer is only
ever the host: it can't also join as a guest, and its join page leads to the deck. To host from a
phone or another laptop as well, or to let someone else host:

1. They join the room as usual.
2. Press **Make host** by their name in the deck's People list.
3. Their room page now shows **You're a host. Open the host deck**.

They can do everything the host can, including making other hosts. The music keeps playing from the
host's computer. While someone has the deck open on another device, every deck says who it is, by
the name they joined with.

**End host** takes it back, and so does removing them from the room. They're still a host after a
restart, but a new session clears it.

It belongs to the browser they joined with, not just their name or address. If they switch phones
or clear their cookies, press **Make host** again.

## Develop

Needs [Bun](https://bun.sh) 1.4 or later.

```sh
bun install
bun run dev          # restarts on changes; doesn't open the browser
bun test
bun run typecheck
bun run smoke        # throwaway server; walks the main flows over HTTP and WebSockets
bun run e2e          # host deck and a guest phone in headless Chrome
bun run build        # executable for this computer, in dist/
bun run build:all    # all five platforms
```

The host's computer can't join as a guest. To try the guest pages on it while developing, start with
`JT_ALLOW_HOST_AS_GUEST=1 bun run dev`; `smoke` and `e2e` set this themselves.

`smoke` and `e2e` need a network connection, because songs come from YouTube. `e2e` also needs
Google Chrome; set `CHROME` to its path if it isn't in the usual place.

## License

Copyright 2026 Kiran Kandel. Licensed under the [Apache License 2.0](LICENSE).
