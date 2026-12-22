import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, stat, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { retainRecentFiles } from "../scripts/build";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

test("Published files expire by their own age, however often they are carried over", async () => {
  const root = await mkdtemp(join(tmpdir(), "malsignature-build-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const day = 86_400_000;
  const start = Date.now();
  const write = async (path: string, text: string, age: number) => {
    await Bun.write(join(root, path), text);
    const modified = new Date(start - age);
    await utimes(join(root, path), modified, modified);
  };
  // The directories themselves are new, as they are after every build.
  await write("first/assets/old.css", "old", 4 * day);
  await write("first/assets/site.css", "previous", day);
  await write("first/assets/recent.css", "recent", day);
  await write("first/ranking/search/old/aa.json", "old", 4 * day);
  await write("first/ranking/search/recent/aa.json", "recent", day);
  await write("second/assets/site.css", "current", 0);

  await retainRecentFiles(join(root, "first"), join(root, "second"), start);
  const text = (path: string) => Bun.file(join(root, path)).text();
  const exists = (path: string) => Bun.file(join(root, path)).exists();
  expect(await exists("second/assets/old.css")).toBe(false);
  expect(await exists("second/ranking/search/old/aa.json")).toBe(false);
  expect(await text("second/assets/recent.css")).toBe("recent");
  expect(await text("second/ranking/search/recent/aa.json")).toBe("recent");
  expect(await text("second/assets/site.css")).toBe("current");
  expect(
    (await stat(join(root, "second/ranking/search/recent/aa.json"))).mtimeMs,
  ).toBeCloseTo(start - day, -2);

  await retainRecentFiles(
    join(root, "second"),
    join(root, "third"),
    start + 2.5 * day,
  );
  expect(await exists("third/ranking/search/recent/aa.json")).toBe(false);
  expect(await exists("third/assets/recent.css")).toBe(false);
  expect(await text("third/assets/site.css")).toBe("current");

  await retainRecentFiles(join(root, "missing"), join(root, "third"), start);
});
