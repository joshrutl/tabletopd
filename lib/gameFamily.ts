/**
 * Telling "the same game, another edition" apart from a genuinely different game, by title alone.
 * Used by the Featured shelves so a row never shows Ticket to Ride three times.
 *
 *  - editionKey: the title with edition words removed ("Carcassonne: 20th Anniversary Edition",
 *    "Carcassonne Big Box 6" and "Carcassonne" all become "carcassonne"). Same key = same game.
 *  - familyKey: the game's name before any subtitle ("Ticket to Ride: Europe" -> "ticket to ride").
 *    One card per family in a row. Licensed franchises where the subtitle IS the game (Star Wars,
 *    Marvel, The Lord of the Rings ...) keep their full title.
 */

const EDITION_WORDS = new RegExp(
  "\\b(" +
    [
      "\\d+(?:st|nd|rd|th)? anniversary(?: edition)?",
      "anniversary(?: edition)?",
      "big box(?: \\d+)?",
      "(?:special|deluxe|collector'?s|collectors|revised|legendary|definitive|essential|ultimate|kickstarter|classic|new|retail|standard|international|english|german|second|third|fourth|2nd|3rd|4th|5th|\\d+(?:st|nd|rd|th)) edition",
      "edition",
      "remastered",
      "pocket",
      "travel",
      "master set",
      "complete (?:collection|edition)",
      "game of the year(?: edition)?",
      "collection",
    ].join("|") +
    ")\\b",
  "g",
);

const KEEP_SUBTITLE = new Set([
  "star wars",
  "marvel",
  "the lord of the rings",
  "lord of the rings",
  "dune",
  "the witcher",
  "game of thrones",
  "a game of thrones",
  "harry potter",
  "pokémon",
  "pokemon",
  "disney",
  "batman",
  "avengers",
  "dungeons & dragons",
  "star trek",
]);

const tidy = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^(the|a|an) /, "")
    .trim();

function stripEditions(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ") // "(Revised Edition)", "(Splendor: Pokémon)"
    .replace(EDITION_WORDS, " ");
}

export function editionKey(name: string): string {
  return tidy(stripEditions(name)) || tidy(name);
}

export function familyKey(name: string): string {
  const cleaned = stripEditions(name);
  const head = cleaned.split(/\s*(?::|–|—| - )\s*/)[0] ?? cleaned;
  const headKey = tidy(head);
  if (!headKey || KEEP_SUBTITLE.has(headKey) || KEEP_SUBTITLE.has(tidy(head).replace(/^the /, ""))) return editionKey(name);
  return headKey;
}
