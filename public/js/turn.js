// What the banner at the top of the guest page says about this person's turn. The page adds
// their name after the title.
import { displayTitle } from "./titles.js";

export function describeTurn(room, seatId) {
  const isMine = (track) => track.addedBy.seatId === seatId;

  const playing = room.nowPlaying?.track;
  if (playing && isMine(playing)) return { state: "playing", title: "Your song is on", detail: displayTitle(playing.title) };

  const ahead = room.queue.findIndex(isMine);
  if (ahead === -1) return { state: "none", title: "Pick a song", detail: "Search for one or paste a YouTube link" };

  const song = displayTitle(room.queue[ahead].title);
  if (ahead === 0) return { state: "next", title: "You're up next", detail: song };
  return { state: "waiting", title: "You're up soon", detail: `${song} plays after ${ahead} ${ahead === 1 ? "song" : "songs"}` };
}
