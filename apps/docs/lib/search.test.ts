import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createSearchIndex,
  scoreDocuments,
  search,
  splitWords,
  stem,
  type SearchDocument,
} from "./search";

// data/icons.json is generated; the test script runs generate-icons first
const iconsPath = path.resolve(__dirname, "../data/icons.json");
const icons: { kebabName: string; tags: string[]; aliases?: string[]; categories: string[] }[] =
  JSON.parse(fs.readFileSync(iconsPath, "utf8"));
const realIndex = createSearchIndex(
  icons.map((icon) => ({
    name: icon.kebabName,
    aliases: icon.aliases,
    tags: icon.tags,
    category: icon.categories[0],
  }))
);
const find = (query: string) => search(realIndex, query).map((i) => icons[i].kebabName);

describe("splitWords", () => {
  it("splits on case changes and punctuation", () => {
    expect(splitWords("ArrowRight")).toEqual(["arrow", "right"]);
    expect(splitWords("arrow-right_circle.svg")).toEqual(["arrow", "right", "circle", "svg"]);
    expect(splitWords("  Café  ")).toEqual(["cafe"]);
    expect(splitWords("HTMLElement")).toEqual(["html", "element"]);
  });
});

describe("stem", () => {
  it("folds common plurals", () => {
    expect(stem("arrows")).toBe("arrow");
    expect(stem("boxes")).toBe("box");
    expect(stem("batteries")).toBe("battery");
    expect(stem("glasses")).toBe("glass");
    expect(stem("status")).toBe("status");
    expect(stem("bus")).toBe("bus");
  });
});

describe("search on fixtures", () => {
  const documents: SearchDocument[] = [
    { name: "arrow-right", tags: ["direction", "next"], category: "arrows" },
    { name: "arrow-right-circle", tags: ["direction"], aliases: ["arrow-circle-right"], category: "arrows" },
    { name: "flow-split-arrow-right", tags: ["branch"], category: "development" },
    { name: "sign-in", tags: ["arrow right", "login", "enter"], category: "people" },
    { name: "x", tags: ["close", "dismiss"], category: "interface" },
    { name: "eye-closed", tags: ["hidden"], category: "interface" },
    { name: "bookmark", tags: ["save"], category: "files" },
    { name: "book-open", tags: ["read"], category: "files" },
  ];
  const index = createSearchIndex(documents);
  const names = (query: string) => search(index, query).map((i) => documents[i].name);

  it("returns everything in order for an empty query", () => {
    expect(names("  ")).toEqual(documents.map((d) => d.name));
  });

  it("ranks exact name, then name prefix, then name words, then tags", () => {
    expect(names("arrow right")).toEqual([
      "arrow-right",
      "arrow-right-circle",
      "flow-split-arrow-right",
      "sign-in",
    ]);
  });

  it("treats spacing, case and punctuation alike", () => {
    const expected = names("arrow right");
    for (const query of ["arrowright", "Arrow-Right", "ArrowRight", "arrow_right", "SiArrowRight", "<SiArrowRightBoldDuotone />"]) {
      expect(names(query)).toEqual(expected);
    }
  });

  it("only lets the last word be a prefix", () => {
    expect(names("arrow ri")[0]).toBe("arrow-right");
    // An earlier partial word still matches, but only in the weak in-word tier
    const whole = scoreDocuments(index, "arrow right")![0];
    const partial = scoreDocuments(index, "arr right")![0];
    expect(partial).toBeGreaterThan(0);
    expect(partial).toBeLessThan(whole / 4);
  });

  it("finds icons by their old names", () => {
    expect(names("arrow-circle-right")[0]).toBe("arrow-right-circle");
  });

  it("matches run-together and split tag words", () => {
    expect(names("log in")).toEqual(["sign-in"]);
    expect(names("signin")[0]).toBe("sign-in");
  });

  it("ranks a whole tag above a name that only starts with the word", () => {
    expect(names("close")).toEqual(["x", "eye-closed"]);
  });

  it("prefers a name prefix that ends on a word", () => {
    expect(names("book")).toEqual(["book-open", "bookmark"]);
  });

  it("tolerates typos only when nothing matches directly", () => {
    expect(names("arow")).toContain("arrow-right");
    expect(names("dismis")).toEqual(["x"]);
    expect(names("zzzz")).toEqual([]);
  });

  it("falls back to the category", () => {
    expect(names("development")).toEqual(["flow-split-arrow-right"]);
  });
});

// Real icons whose names are stable. If one is renamed, update the expectation
describe("search on the icon set", () => {
  it.each([
    ["arrow right", "arrow-right"],
    ["arrowright", "arrow-right"],
    ["ArrowRight", "arrow-right"],
    ["arrows", "arrow-up"],
    ["search", "search"],
    ["delete", "delete"],
    ["close", "x"],
    ["log in", "sign-in"],
    ["signin", "sign-in"],
    ["arrow-circle-right", "arrow-right-circle"],
  ])("%s -> %s first", (query, expected) => {
    expect(find(query)[0]).toBe(expected);
  });

  it("returns typo matches", () => {
    expect(find("arow right")).toContain("arrow-right");
    expect(find("notifcation")).toContain("bell");
  });

  it("stays fast enough to run on every keystroke", () => {
    const queries = ["a", "arrow right", "arowright", "notifcation", "sign in", "media", "zzzz"];
    for (const query of queries) search(realIndex, query); // warm up
    const start = performance.now();
    const rounds = 10;
    for (let round = 0; round < rounds; round++) {
      for (const query of queries) search(realIndex, query);
    }
    const perQuery = (performance.now() - start) / (rounds * queries.length);
    // Generous so slow CI machines don't flake; typical is about 1 ms
    expect(perQuery).toBeLessThan(10);
  });
});
