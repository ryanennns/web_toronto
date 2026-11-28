import { toLocal } from "./coordinates.ts";
import type { TransitStation } from "./types.ts";

export function toTransitStation({
  id,
  name,
  location,
}: Omit<TransitStation, "point">): TransitStation {
  return { id, name, point: toLocal(location), location };
}
