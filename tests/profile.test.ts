import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  fetchMyAnimeList,
  ProfileError,
  parseProfile,
  usernameInput,
} from "../src/profile";
import { State } from "../src/state";

const html = `<!doctype html><title>Example_User&#039;s Profile - MyAnimeList.net</title>
<div class="user-image"><img data-src="https://cdn.myanimelist.net/images/userimages/42.jpg"></div>
<div class="stats anime"><div class="di-tc"><span>Days: </span>42.5</div>
<ul class="stats-data"><li><span>Total Entries</span><span>15</span></li>
<li><span>Episodes</span><span>1,204</span></li></ul></div>
<div class="updates anime"><img data-src="https://cdn.myanimelist.net/r/80x120/images/anime/1/23.jpg?x=1&amp;y=2" alt="Spice &amp; Wolf"></div>`;

test("Parse the supported profile fields and decode text entities", async () => {
  const expected = {
    username: "Example_User",
    avatar: "https://cdn.myanimelist.net/images/userimages/42.jpg",
    days: "42.5",
    episodes: "1,204",
    anime: [
      {
        title: "Spice & Wolf",
        image:
          "https://cdn.myanimelist.net/r/80x120/images/anime/1/23.jpg?x=1&y=2",
      },
    ],
  };
  expect(await parseProfile(html, "example_user")).toEqual(expected);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < html.length; offset += 24) {
        controller.enqueue(encoder.encode(html.slice(offset, offset + 24)));
      }
      controller.close();
    },
  });
  expect(await parseProfile(new Response(stream), "example_user")).toEqual(
    expected,
  );
});

test("Reject a different profile rather than render another user's data", async () => {
  expect(parseProfile(html, "different_user")).rejects.toBeInstanceOf(
    ProfileError,
  );
});

test("A missing profile picture returns an actionable profile error", async () => {
  expect(
    parseProfile(
      html.replace(
        /<img data-src="https:\/\/cdn.myanimelist.net\/images\/userimages\/42.jpg">/,
        "",
      ),
      "Example_User",
    ),
  ).rejects.toMatchObject({ status: 422 });
});

test.each([
  "https://myanimelist.net/profile/user",
  "../user",
  "",
  "user?other=true",
])("Reject invalid username %s", (value) => {
  expect(() => usernameInput(value)).toThrow(ProfileError);
});

test("A download cut off partway defers only the profile that needed it", async () => {
  const server = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data(socket) {
        socket.end("HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\npartial");
      },
    },
  });
  const directory = await mkdtemp(join(tmpdir(), "malsignature-"));
  const state = new State(directory);
  try {
    const error = await fetchMyAnimeList(
      `http://127.0.0.1:${server.port}/cover.jpg`,
      "image",
    ).catch((reason) => reason);
    expect(error).toBeInstanceOf(ProfileError);
    expect(error.status).toBe(502);
    state.defer("interrupted", error);
    expect(state.retry("interrupted")).not.toBeNull();
    expect(state.retry("someone_else")).toBeNull();
  } finally {
    state.close();
    server.stop(true);
    await rm(directory, { recursive: true, force: true });
  }
});
