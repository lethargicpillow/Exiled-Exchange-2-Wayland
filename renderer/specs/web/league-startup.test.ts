import { expect, it, vi } from "vitest";
import { shallowRef } from "vue";
import type { Config } from "@/web/Config";
import { useLeagues } from "@/web/background/Leagues";

const config = shallowRef<Pick<Config, "leagueId" | "realm"> | null>(null);
vi.mock("@/web/Config", () => ({
  AppConfig: () => config.value,
  poeWebApi: () => "https://www.pathofexile.com",
}));

it("league selection can be evaluated before the host config arrives", () => {
  const leagues = useLeagues();
  expect(leagues.selected.value).toBeUndefined();
  config.value = { leagueId: "Standard", realm: "pc-ggg" };
  expect(leagues.selected.value).toEqual({ id: "Standard", realm: "pc-ggg", isPopular: false });
});
