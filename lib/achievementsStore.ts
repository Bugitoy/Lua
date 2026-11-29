import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import {
  COSTUMES,
  isPlusCostumeId,
  isShopCostumeId,
  ITEMS,
  PALETTE_SKINS,
  type CostumeId,
  type Item,
  type ItemId,
  type PaletteSkinId,
  type PlusCostumeId,
  type ShopCostumeId,
  type Slot,
} from "@/constants/luaSprites";

const EQUIPPED_STORAGE_KEY = "achievementsEquipped";
const LOOK_STORAGE_KEY = "achievementsLook";

export type Equipped = Partial<Record<Slot, ItemId>>;

type Look = {
  /** Colour skin in use, or the last one used while a costume is on. */
  skin: PaletteSkinId;
  costume: CostumeId | null;
  ownedCostumes: ShopCostumeId[];
  /** Hides the shop button's NEW tag once the shop has been opened. */
  shopOpened: boolean;
  /** Highest XP the achievements screen has shown; rewards past it go on without the unlock show. */
  seenXp: number;
};

type AchievementsState = Look & {
  equipped: Equipped;
  hydrated: boolean;
  /** Dev-only XP added on top of the stats-derived total. Always 0 in release builds. */
  devXpBonus: number;
};

const EMPTY_LOOK: Look = {
  skin: "classic",
  costume: null,
  ownedCostumes: [],
  shopOpened: false,
  seenXp: 0,
};

let state: AchievementsState = { ...EMPTY_LOOK, equipped: {}, hydrated: false, devXpBonus: 0 };
let loadPromise: Promise<void> | null = null;

type Listener = () => void;
const listeners = new Set<Listener>();

function notify() {
  listeners.forEach((l) => l());
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  void loadState();
  return () => {
    listeners.delete(listener);
  };
}

/** Loads persisted wardrobe/outfit state once. Safe to call repeatedly. */
export function startAchievements(): Promise<void> {
  return loadState();
}

/** Calls `listener` on every wardrobe/outfit change, e.g. for Cloud Sync. */
export function subscribeAchievements(listener: Listener): () => void {
  return subscribe(listener);
}

export type WardrobeCloudSnapshot = Look & {
  equipped: Equipped;
};

/** Synchronous snapshot of Lua's wardrobe, skin, costume, and owned shop costumes for Cloud Sync. */
export function getWardrobeSnapshot(): WardrobeCloudSnapshot {
  return {
    skin: state.skin,
    costume: state.costume,
    ownedCostumes: [...state.ownedCostumes],
    shopOpened: state.shopOpened,
    seenXp: state.seenXp,
    equipped: { ...state.equipped },
  };
}

/**
 * Merges a remote wardrobe snapshot into this device.
 * Owned shop costumes are always unioned and `seenXp` takes the max;
 * equipped outfit, skin, and active costume adopt remote when `preferRemoteLook` is true.
 */
export function applyCloudWardrobe(
  raw: unknown,
  options: { preferRemoteLook: boolean; isPlus: boolean },
): void {
  if (!raw || typeof raw !== "object") return;
  const record = raw as Record<string, unknown>;
  const remoteLook = sanitizeLook(record);
  const remoteEquipped = sanitizeEquipped(record.equipped);

  const ownedUnion = new Set<ShopCostumeId>([...state.ownedCostumes, ...remoteLook.ownedCostumes]);
  const mergedOwned = COSTUMES.map((c) => c.id).filter((id) => ownedUnion.has(id));
  const mergedShopOpened = state.shopOpened || remoteLook.shopOpened;
  const mergedSeenXp = Math.max(state.seenXp, remoteLook.seenXp);

  if (!options.preferRemoteLook) {
    const ownedChanged = mergedOwned.length !== state.ownedCostumes.length;
    if (!ownedChanged && mergedShopOpened === state.shopOpened && mergedSeenXp === state.seenXp) {
      return;
    }
    commit({
      ownedCostumes: mergedOwned,
      shopOpened: mergedShopOpened,
      seenXp: mergedSeenXp,
    });
    return;
  }

  let nextCostume = remoteLook.costume;
  if (nextCostume && isPlusCostumeId(nextCostume) && !options.isPlus) {
    nextCostume = null;
  } else if (nextCostume && isShopCostumeId(nextCostume) && !ownedUnion.has(nextCostume)) {
    nextCostume = null;
  }

  commit({
    skin: remoteLook.skin,
    costume: nextCostume,
    equipped: remoteEquipped,
    ownedCostumes: mergedOwned,
    shopOpened: mergedShopOpened,
    seenXp: mergedSeenXp,
  });
}

function getSnapshot(): AchievementsState {
  return state;
}

export const ITEM_BY_ID = Object.fromEntries(ITEMS.map((item) => [item.id, item])) as Record<
  ItemId,
  Item
>;

function sanitizeEquipped(raw: unknown): Equipped {
  const out: Equipped = {};
  if (!raw || typeof raw !== "object") return out;
  const record = raw as Record<string, unknown>;
  for (const item of ITEMS) {
    if (record[item.slot] === item.id) out[item.slot] = item.id;
  }
  return out;
}

function sanitizeLook(raw: unknown): Look {
  if (!raw || typeof raw !== "object") return EMPTY_LOOK;
  const record = raw as Record<string, unknown>;
  const ownedCostumes = Array.isArray(record.ownedCostumes)
    ? COSTUMES.map((c) => c.id).filter((id) => (record.ownedCostumes as unknown[]).includes(id))
    : [];
  // Keep a saved Luarly+ costume across cold-start until billing confirms entitlement.
  const costume: CostumeId | null = isPlusCostumeId(record.costume)
    ? record.costume
    : isShopCostumeId(record.costume) && ownedCostumes.includes(record.costume)
      ? record.costume
      : null;
  return {
    skin: PALETTE_SKINS.find((s) => s.id === record.skin)?.id ?? "classic",
    costume,
    ownedCostumes,
    shopOpened: record.shopOpened === true,
    seenXp: typeof record.seenXp === "number" && record.seenXp >= 0 ? record.seenXp : 0,
  };
}

function loadState(): Promise<void> {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    let equipped: Equipped = {};
    let look = EMPTY_LOOK;
    try {
      const [storedEquipped, storedLook] = await Promise.all([
        AsyncStorage.getItem(EQUIPPED_STORAGE_KEY),
        AsyncStorage.getItem(LOOK_STORAGE_KEY),
      ]);
      if (storedEquipped) equipped = sanitizeEquipped(JSON.parse(storedEquipped));
      if (storedLook) look = sanitizeLook(JSON.parse(storedLook));
    } catch {
      // fall back to a fresh Lua
    }
    if (state.hydrated) return;
    state = { ...state, ...look, equipped, hydrated: true };
    notify();
  })();
  return loadPromise;
}

function commit(next: Partial<Omit<AchievementsState, "hydrated" | "devXpBonus">>) {
  const prev = state;
  state = { ...state, ...next, hydrated: true };
  notify();
  if (state.equipped !== prev.equipped) {
    AsyncStorage.setItem(EQUIPPED_STORAGE_KEY, JSON.stringify(state.equipped)).catch(() => {});
  }
  const look: Look = {
    skin: state.skin,
    costume: state.costume,
    ownedCostumes: state.ownedCostumes,
    shopOpened: state.shopOpened,
    seenXp: state.seenXp,
  };
  if ((Object.keys(look) as (keyof Look)[]).some((key) => look[key] !== prev[key])) {
    AsyncStorage.setItem(LOOK_STORAGE_KEY, JSON.stringify(look)).catch(() => {});
  }
}

/**
 * Puts the items on in order, so a later item replaces an earlier one in the same slot.
 * Any costume comes off, so the clothes show.
 */
export function wearItems(ids: ItemId[]) {
  if (ids.length === 0) return;
  const equipped = { ...state.equipped };
  for (const id of ids) equipped[ITEM_BY_ID[id].slot] = id;
  commit({ equipped, costume: null });
}

export function takeOffItem(id: ItemId) {
  const { slot } = ITEM_BY_ID[id];
  if (state.equipped[slot] !== id) return;
  const equipped = { ...state.equipped };
  delete equipped[slot];
  commit({ equipped });
}

/** Switches to a colour skin, taking any costume off. */
export function applySkin(skin: PaletteSkinId) {
  commit({ skin, costume: null });
}

/** Puts on a shop costume the player owns. The clothes stay equipped underneath. */
export function wearCostume(id: ShopCostumeId) {
  if (!state.ownedCostumes.includes(id)) return;
  commit({ costume: id });
}

/** Puts on one of the 2 exclusive Luarly+ costumes (caller verifies active subscription). */
export function wearPlusCostume(id: PlusCostumeId) {
  commit({ costume: id });
}

export function takeOffCostume() {
  if (state.costume) commit({ costume: null });
}

/**
 * Automatically removes any equipped Luarly+ exclusive costume when a
 * subscription expires, reverting Lua cleanly to her owned skin & wardrobe.
 */
export function clearPlusCostumeIfEquipped() {
  if (isPlusCostumeId(state.costume)) commit({ costume: null });
}

export function addOwnedCostume(id: ShopCostumeId) {
  if (state.ownedCostumes.includes(id)) return;
  const owned = new Set([...state.ownedCostumes, id]);
  commit({ ownedCostumes: COSTUMES.map((c) => c.id).filter((c) => owned.has(c)) });
}

/**
 * Merges verified store-purchased costumes (from RevenueCat CustomerInfo / Restore Purchases
 * or Supabase entitlements) into the local wardrobe without overwriting existing items.
 * Awaits local hydration first so saved clothes/skins are never clobbered on cold start.
 * Works on both Free and Lua+ accounts.
 */
export function syncOwnedCostumesFromBilling(ids: readonly ShopCostumeId[]) {
  if (ids.length === 0) return;
  void loadState().then(() => {
    const current = new Set(state.ownedCostumes);
    let added = false;
    for (const id of ids) {
      if (!current.has(id)) {
        current.add(id);
        added = true;
      }
    }
    if (!added) return;
    commit({ ownedCostumes: COSTUMES.map((c) => c.id).filter((c) => current.has(c)) });
  });
}

/**
 * Marks a costume owned and immediately equips it after a verified store purchase completes.
 */
export function grantPurchasedCostume(id: ShopCostumeId) {
  void loadState().then(() => {
    const owned = new Set([...state.ownedCostumes, id]);
    commit({
      ownedCostumes: COSTUMES.map((c) => c.id).filter((c) => owned.has(c)),
      costume: id,
    });
  });
}

export function markShopOpened() {
  if (!state.shopOpened) commit({ shopOpened: true });
}

export function getSeenXp() {
  return state.seenXp;
}

export function setSeenXp(seenXp: number) {
  if (seenXp !== state.seenXp) commit({ seenXp });
}

/** Dev only: back to a fresh Lua with no clothes, skins or costumes. */
export function resetLook() {
  commit({ ...EMPTY_LOOK, equipped: {} });
}

export function setDevXpBonus(devXpBonus: number) {
  state = { ...state, devXpBonus };
  notify();
}

export function useAchievements() {
  return useSyncExternalStore(subscribe, getSnapshot);
}
