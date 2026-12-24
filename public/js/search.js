// Search-as-you-type for an add-track form. Choosing a result fills the field with the video's
// link and submits the page's own form, so adding follows exactly the same rules as pasting.

const DEBOUNCE_MS = 350;
const MIN_QUERY_LENGTH = 2;
const LINKISH = /youtu\.?be|youtube\.com|^https?:\/\/|^[A-Za-z0-9_-]{11}$/i;

export function looksLikeLink(text) {
  return LINKISH.test(text.trim());
}

const countSongs = (count) => (count === 1 ? "1 song" : `${count} songs`);

/** Whether a link carries a playlist, album or mix, alone or along with one song. */
export function hasPlaylist(text) {
  return looksLikeLink(text) && /[?&]list=[\w-]/.test(text);
}

/** The one song a playlist link points at, if any. */
function songIn(link) {
  const videoId = /(?:[?&]v=|youtu\.be\/|\/(?:shorts|embed|live|v)\/)([A-Za-z0-9_-]{11})/.exec(link)?.[1];
  return videoId ? { videoId, title: "The song in this link", channel: "Just this song" } : null;
}

/**
 * @param {{ form: HTMLFormElement, input: HTMLInputElement, queuedIds: () => Set<string>, playlistUrl: string, addPlaylist: (link: string) => void }} options
 *   playlistUrl says what a playlist link holds; addPlaylist adds all of its songs.
 */
export function attachSearch({ form, input, queuedIds, playlistUrl, addPlaylist }) {
  const list = document.createElement("ul");
  list.className = "search-results";
  list.id = `${input.id}-results`;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Search results");
  list.hidden = true;
  form.querySelector(".add-row").after(list);

  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", list.id);
  input.setAttribute("aria-expanded", "false");

  let results = [];
  let active = -1;
  let timer = null;
  let inflight = null;

  function close() {
    clearTimeout(timer);
    inflight?.abort();
    results = [];
    active = -1;
    list.hidden = true;
    list.replaceChildren();
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  function showNote(text) {
    list.replaceChildren(Object.assign(document.createElement("li"), { className: "search-note", textContent: text }));
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
  }

  // Songs already queued, and playlists there's no room for.
  const cannotAdd = (result) => (result.playlist ? result.playlist.fits === 0 : queuedIds().has(result.videoId));

  function actionLabel(result) {
    if (result.playlist) {
      const { fits, unowned } = result.playlist;
      if (unowned === 0) return "All added";
      return fits === 0 ? "No room" : `Add ${countSongs(fits)}`;
    }
    return cannotAdd(result) ? "In queue" : "Add";
  }

  function render() {
    list.replaceChildren(
      ...results.map((result, index) => {
        const disabled = cannotAdd(result);
        const item = document.createElement("li");
        item.className = "search-result";
        item.id = `${list.id}-${index}`;
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", String(index === active));
        item.setAttribute("aria-disabled", String(disabled));
        item.dataset.index = String(index);

        const thumb = Object.assign(document.createElement("img"), {
          className: "search-thumb",
          src: `https://i.ytimg.com/vi/${result.videoId}/default.jpg`,
          alt: "",
          loading: "lazy",
        });
        const text = document.createElement("div");
        text.className = "search-text";
        const meta = [result.channel, result.duration].filter(Boolean).join(" · ");
        text.append(
          Object.assign(document.createElement("div"), { className: "search-title", textContent: result.title }),
          Object.assign(document.createElement("div"), { className: "search-meta", textContent: meta }),
        );
        const action = Object.assign(document.createElement("span"), {
          className: "search-action",
          textContent: actionLabel(result),
        });
        item.append(thumb, text, action);
        return item;
      }),
    );
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    if (active >= 0) input.setAttribute("aria-activedescendant", `${list.id}-${active}`);
    else input.removeAttribute("aria-activedescendant");
  }

  /** Fetches rows for the list; toResults turns the answer into them, and fallback stands in when there's none. */
  async function load(url, { loading, failed, unreachable, none, toResults, fallback = null }) {
    inflight?.abort();
    const controller = new AbortController();
    inflight = controller;
    results = [];
    active = -1;
    const fail = (note) => {
      if (!fallback) return showNote(note);
      results = [fallback];
      render();
    };
    showNote(loading);
    try {
      const response = await fetch(url, { signal: controller.signal });
      const body = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) return fail(body.error ?? failed);
      results = toResults(body);
      if (results.length === 0) return showNote(none);
      render();
    } catch (error) {
      if (error.name === "AbortError") return;
      console.error(error);
      fail(unreachable);
    }
  }

  const runSearch = (query) =>
    load(`/api/search?q=${encodeURIComponent(query)}`, {
      loading: "Searching YouTube…",
      failed: "Search isn't working right now. Paste a YouTube link instead.",
      unreachable: "Couldn't reach the host to search. Paste a YouTube link instead.",
      none: `Nothing found for “${query}”.`,
      toResults: (body) => body.results,
    });

  function previewPlaylist(link) {
    const linkedSong = songIn(link);
    return load(`${playlistUrl}?link=${encodeURIComponent(link)}`, {
      loading: "Reading the playlist…",
      failed: "Couldn't read that playlist.",
      unreachable: "Couldn't reach the host to read that playlist.",
      none: "Couldn't find any songs in that playlist.",
      // Private lists and personal mixes can't be read, but the song still can be added.
      fallback: linkedSong && { ...linkedSong, channel: "Its playlist can't be read" },
      toResults: ({ title, count, unowned, fits, coverId, song }) => {
        const playlist = { videoId: coverId, title, channel: "Playlist", duration: countSongs(count), playlist: { link, fits, unowned } };
        // Links copied from YouTube often carry a mix nobody meant to add, so the song comes first.
        return linkedSong ? [{ ...linkedSong, title: song?.title ?? linkedSong.title }, playlist] : [playlist];
      },
    });
  }

  /** Says why Enter added nothing, under the rows it couldn't add. */
  function explainNothingToAdd() {
    const playlist = results.find((result) => result.playlist)?.playlist;
    let reason = "Already playing or in Up next.";
    if (playlist?.fits > 0) reason = "That song is already playing or in Up next. Choose the playlist to add its songs.";
    else if (playlist && results.length === 1) {
      reason = playlist.unowned === 0 ? "You already have every song in that playlist." : "Your lists are full. Add more once some songs have played.";
    }
    render();
    list.append(Object.assign(document.createElement("li"), { className: "search-note", textContent: reason }));
  }

  function pick(index) {
    const result = results[index];
    if (!result || cannotAdd(result)) return;
    if (result.playlist) {
      close();
      return addPlaylist(result.playlist.link);
    }
    input.value = `https://www.youtube.com/watch?v=${result.videoId}`;
    close();
    // Deferred: Enter reaches here from inside a submit event, and browsers ignore a submit
    // requested while one is still being dispatched.
    setTimeout(() => form.requestSubmit(), 0);
  }

  input.addEventListener("input", () => {
    clearTimeout(timer);
    const query = input.value.trim();
    if (hasPlaylist(query)) {
      // Enter mustn't pick from what the last search found while this link is being read.
      close();
      timer = setTimeout(() => previewPlaylist(query), DEBOUNCE_MS);
      return;
    }
    if (query.length < MIN_QUERY_LENGTH || looksLikeLink(query)) return close();
    timer = setTimeout(() => runSearch(query), DEBOUNCE_MS);
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !list.hidden) {
      event.preventDefault();
      close();
      return;
    }
    if (results.length === 0 || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    event.preventDefault();
    const step = event.key === "ArrowDown" ? 1 : -1;
    active = (active + step + results.length) % results.length;
    render();
    document.getElementById(`${list.id}-${active}`)?.scrollIntoView({ block: "nearest" });
  });

  // Runs before the page's own submit handler: plain words search instead of failing as a link,
  // and Enter on a highlighted result adds that result.
  form.addEventListener(
    "submit",
    (event) => {
      const query = input.value.trim();
      const playlist = hasPlaylist(query);
      if (looksLikeLink(query) && !playlist) return close();
      event.preventDefault();
      event.stopImmediatePropagation();
      if (active >= 0) return pick(active);
      // Beside a song, a whole playlist goes in only when it's chosen, never by default.
      if (results.length > 0) {
        const first = results.findIndex((result) => !cannotAdd(result) && (!result.playlist || results.length === 1));
        return first === -1 ? explainNothingToAdd() : pick(first);
      }
      clearTimeout(timer);
      // Tapping Add takes the focus, and losing it closes the list.
      input.focus();
      if (playlist) previewPlaylist(query);
      else if (query.length >= MIN_QUERY_LENGTH) runSearch(query);
    },
    true,
  );

  // mousedown, not click: it fires before the input's blur closes the list.
  list.addEventListener("mousedown", (event) => {
    const item = event.target.closest(".search-result");
    if (!item) return;
    event.preventDefault();
    pick(Number(item.dataset.index));
  });

  input.addEventListener("blur", () =>
    setTimeout(() => {
      if (document.activeElement !== input) close();
    }, 150),
  );
}
