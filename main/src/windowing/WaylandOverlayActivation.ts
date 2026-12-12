export type ActiveWindowRole = "game" | "overlay" | "other";
export type ActivationState = "closed" | "opening" | "open";

// Inventory snapshots are not user focus changes. In particular, game focus
// reported while the compositor is still mapping the overlay must not dismiss it.
export function observeActivation(
  state: ActivationState,
  role: ActiveWindowRole,
  snapshot: boolean,
): ActivationState {
  if (state === "closed") return state;
  if (role === "overlay") return "open";
  if (snapshot) return state;
  if (role === "other") return "closed";
  if (state === "open" && role === "game") return "closed";
  return state;
}
