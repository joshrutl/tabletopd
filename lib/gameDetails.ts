/** Extra facts shown in the game details popup (served by /api/bgg/game). */
export interface GameDetails {
  id: string;
  /** Overall BGG rank, when the game is ranked */
  rank: number | null;
  usersRated: number | null;
  /** BGG's Bayesian rating, 0-10 */
  geekRating: number | null;
  /** Readable game types from BGG sub-rankings: "Strategy Game", "Family Game"... */
  types: string[];
  /** The next four need BGG_API_TOKEN on the server; they are empty without it. */
  description: string | null;
  categories: string[];
  mechanics: string[];
  designers: string[];
  minAge: number | null;
  /** Complexity, 1 (light) to 5 (heavy) */
  weight: number | null;
  /** "bgg" when live BGG data was included, "local" when only the rankings file was used */
  source: "bgg" | "local";
}
