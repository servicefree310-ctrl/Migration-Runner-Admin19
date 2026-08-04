/**
 * Order Placer Registry
 *
 * A tiny singleton that lets copy-engine.ts call placeSpotOrder() without
 * creating a circular import cycle (routes/orders.ts already imports copy-engine.ts).
 *
 * Usage:
 *   routes/orders.ts  → orderPlacer.register(placeSpotOrder)   (at module load)
 *   copy-engine.ts    → orderPlacer.place({ ... })              (at runtime)
 */

export interface CopyPlaceOpts {
  userId:      number;
  vipTier:     number;
  pairId:      number;
  side:        "buy" | "sell";
  type:        "market";
  qty:         number;
  isCopyTrade: true;
}

type PlaceFn = (opts: CopyPlaceOpts) => Promise<{ order: any; matched: number }>;

let _fn: PlaceFn | null = null;

export const orderPlacer = {
  register(fn: PlaceFn): void {
    _fn = fn;
  },
  async place(opts: CopyPlaceOpts): Promise<{ order: any; matched: number }> {
    if (!_fn) throw new Error("orderPlacer: placeSpotOrder not yet registered");
    return _fn(opts);
  },
};
