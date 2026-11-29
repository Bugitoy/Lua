import { useIsFocused } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { type LayoutChangeEvent, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CostumeShopSheet } from "@/components/achievements/CostumeShopSheet";
import { DevXpControls } from "@/components/achievements/DevXpControls";
import {
  LuaAvatarStage,
  STAGE_HEIGHT_RATIO,
  type LuaAvatarHandle,
} from "@/components/achievements/LuaAvatarStage";
import { ShopButton } from "@/components/achievements/ShopButton";
import { useAchievementSheets } from "@/components/achievements/spriteSheets";
import { ACH, formatXp, thousandsSeparator } from "@/components/achievements/theme";
import { lastUnlockedXp, nextStopXp, unlockedCountForXp } from "@/components/achievements/unlockRoute";
import { UnlockPath } from "@/components/achievements/UnlockPath";
import { Wardrobe } from "@/components/achievements/Wardrobe";
import { XpBar } from "@/components/achievements/XpBar";
import { Pixelify } from "@/constants/fonts";
import {
  isPlusCostumeId,
  ITEMS,
  PALETTE_SKINS,
  REWARDS,
  rewardI18nKey,
  type ItemId,
  type PaletteSkinId,
  type PlusCostumeId,
  type ShopCostumeId,
} from "@/constants/luaSprites";
import { MONETIZATION_ENABLED } from "@/constants/monetization";
import { useIsOnScreen } from "@/hooks/useIsOnScreen";
import {
  applySkin,
  getSeenXp,
  markShopOpened,
  setSeenXp,
  takeOffCostume,
  takeOffItem,
  useAchievements,
  wearCostume,
  wearItems,
  wearPlusCostume,
  type Equipped,
} from "@/lib/achievementsStore";
import { useIsPlus } from "@/lib/billing";
import { getAppLocale } from "@/lib/i18n/formatLocale";
import { useStatsXp, useXpLoaded } from "@/lib/xp";
import { useScreenLayout } from "@/lib/screenLayout";

const MAX_COLUMN_WIDTH = 430;
const SIDE_MARGIN = 16;
/** Space between the Lua pane and the milestones pane on landscape tablets. */
const PANE_GAP = 48;
/**
 * Spare room around each landscape pane so badges and shadows that poke past the
 * column (like the Shop's "NEW" tag) aren't clipped by the pane's scroll view.
 */
const PANE_BLEED = 12;
const COUNT_UP = { duration: 1100, easing: Easing.out(Easing.cubic) };
/** How far the white and bright-green tile flashes trail the counting XP. */
const FLASH_WHITE_MS = 140;
const FLASH_GREEN_MS = 420;
const UNLOCK_GAP_MS = 1000;
const SHOW_DEV_XP_CONTROLS = __DEV__ || process.env.EXPO_PUBLIC_DEV_XP_CONTROLS === "1";

function ownedOnly(equipped: Equipped, unlockedCount: number): Equipped {
  const cap = lastUnlockedXp(unlockedCount);
  const owned: Equipped = {};
  ITEMS.forEach((item) => {
    if (item.unlockXp <= cap && equipped[item.slot] === item.id) owned[item.slot] = item.id;
  });
  return owned;
}

export default function AchievementsScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { contentAreaWidth, isExpanded } = useScreenLayout();
  // Landscape tablets show Lua and the wardrobe side by side, one column each.
  const columnWidth = isExpanded
    ? Math.min((contentAreaWidth - 2 * SIDE_MARGIN - PANE_GAP) / 2, MAX_COLUMN_WIDTH)
    : Math.min(contentAreaWidth - 2 * SIDE_MARGIN, MAX_COLUMN_WIDTH);
  const scrollY = useSharedValue(0);
  const unlockPathTop = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y;
    },
  });
  const onUnlockPathLayout = useCallback(
    (e: LayoutChangeEvent) => {
      unlockPathTop.value = insets.top + 12 + e.nativeEvent.layout.y + 44;
    },
    [insets.top, unlockPathTop],
  );
  const locale = getAppLocale();
  const reduceMotion = useReducedMotion();
  const isFocused = useIsFocused();
  const onScreen = useIsOnScreen();
  const active = isFocused && onScreen;

  const { equipped, hydrated, devXpBonus, skin, costume: rawCostume, ownedCostumes, shopOpened } =
    useAchievements();
  const isPlus = useIsPlus();
  const costume = rawCostume && isPlusCostumeId(rawCostume) && !isPlus ? null : rawCostume;
  const sheets = useAchievementSheets();
  const statsXp = useStatsXp();
  const xpLoaded = useXpLoaded();
  const xp = Math.max(0, statsXp + devXpBonus);
  const targetCount = unlockedCountForXp(xp);

  /** Rewards whose unlock has played; trails `targetCount` while unlocks are queued. */
  const [unlockedCount, setUnlockedCount] = useState(targetCount);
  /** False until saved outfit is loaded, so the avatar mounts already dressed. */
  const [ready, setReady] = useState(false);
  const [shopOpen, setShopOpen] = useState(false);

  const xpCounter = useSharedValue(xp);
  const xpFlashWhite = useSharedValue(xp);
  const xpFlashGreen = useSharedValue(xp);
  const shownXp = useRef(xp);
  const reachedCount = useRef(targetCount);
  const unlockQueue = useRef<number[]>([]);
  const unlockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const avatar = useRef<LuaAvatarHandle>(null);

  useEffect(() => {
    // Wait for saved XP too, or the starting 0 would be recorded as the XP last seen.
    if (!hydrated || !xpLoaded || ready) return;
    // Rewards earned since the screen last showed XP go straight on, without the unlock show.
    const seen = getSeenXp();
    const newly = REWARDS.filter((reward) => reward.xp > seen && reward.xp <= xp);
    wearItems(newly.flatMap((reward) => (reward.kind === "item" ? [reward.id] : [])));
    const lastSkin = [...newly].reverse().find((reward) => reward.kind === "skin");
    if (lastSkin && lastSkin.kind === "skin") applySkin(lastSkin.id);
    setSeenXp(xp);
    setReady(true);
  }, [hydrated, xpLoaded, ready, xp]);

  useEffect(
    () => () => {
      if (unlockTimer.current) clearTimeout(unlockTimer.current);
    },
    [],
  );

  const playNextUnlock = () => {
    if (unlockTimer.current) return;
    const index = unlockQueue.current.shift();
    if (index === undefined) return;
    const reward = REWARDS[index];
    setUnlockedCount((count) => Math.max(count, index + 1));
    const name = t(rewardI18nKey(reward));
    if (reward.kind === "item") {
      avatar.current?.celebrateItem(reward.id, t("achievements.toast.unlocked", { item: name }));
      wearItems([reward.id]);
    } else {
      applySkin(reward.id);
      avatar.current?.celebrateLook(
        { type: "skin", id: reward.id },
        t("achievements.toast.unlocked", { item: name }),
      );
    }
    unlockTimer.current = setTimeout(() => {
      unlockTimer.current = null;
      playNextUnlock();
    }, UNLOCK_GAP_MS);
  };

  const onCountReached = (count: number) => {
    for (let i = reachedCount.current; i < count; i++) unlockQueue.current.push(i);
    reachedCount.current = Math.max(reachedCount.current, count);
    playNextUnlock();
  };

  // A reward unlocks the moment the counting XP passes its threshold.
  useAnimatedReaction(
    () => unlockedCountForXp(xpCounter.value),
    (count, previous) => {
      if (previous !== null && count > previous) runOnJS(onCountReached)(count);
    },
  );

  useEffect(() => {
    if (!ready || !active || xp === shownXp.current) return;
    const from = shownXp.current;
    shownXp.current = xp;
    setSeenXp(xp);

    if (xp < from) {
      // XP went down (only the dev reset does this now): jump to the new state, no count-down.
      cancelAnimation(xpCounter);
      cancelAnimation(xpFlashWhite);
      cancelAnimation(xpFlashGreen);
      xpCounter.value = xp;
      xpFlashWhite.value = xp;
      xpFlashGreen.value = xp;
      const count = unlockedCountForXp(xp);
      unlockQueue.current = unlockQueue.current.filter((i) => i < count);
      reachedCount.current = count;
      setUnlockedCount((current) => Math.min(current, count));
      return;
    }

    xpCounter.value = withTiming(xp, COUNT_UP);
    xpFlashWhite.value = reduceMotion
      ? withTiming(xp, COUNT_UP)
      : withDelay(FLASH_WHITE_MS, withTiming(xp, COUNT_UP));
    xpFlashGreen.value = reduceMotion
      ? withTiming(xp, COUNT_UP)
      : withDelay(FLASH_GREEN_MS, withTiming(xp, COUNT_UP));
  }, [xp, ready, active, reduceMotion, xpCounter, xpFlashWhite, xpFlashGreen]);

  // Stable between renders so the memoized avatar stage and wardrobe can skip re-rendering.
  const worn = useMemo(() => ownedOnly(equipped, unlockedCount), [equipped, unlockedCount]);
  const unlockedXp = lastUnlockedXp(unlockedCount);

  const onPressItem = useCallback((id: ItemId) => {
    const item = ITEMS.find((entry) => entry.id === id)!;
    if (item.unlockXp > unlockedXp) {
      avatar.current?.showToast(
        { type: "item", id, locked: true },
        t("achievements.toast.earnToUnlock", { xp: formatXp(item.unlockXp, locale) }),
      );
      return;
    }
    if (worn[item.slot] === id) {
      if (costume) takeOffCostume();
      else takeOffItem(id);
      return;
    }
    wearItems([id]);
  }, [worn, unlockedXp, costume, locale, t]);

  const onPressSkin = useCallback((id: PaletteSkinId) => {
    const palette = PALETTE_SKINS.find((entry) => entry.id === id)!;
    if (palette.unlockXp > unlockedXp) {
      avatar.current?.showToast(
        { type: "skin", id, locked: true },
        t("achievements.toast.earnToUnlock", { xp: formatXp(palette.unlockXp, locale) }),
      );
      return;
    }
    if (!costume && skin === id) return;
    applySkin(id);
    avatar.current?.celebrateLook();
  }, [unlockedXp, costume, skin, locale, t]);

  const onPressCostume = useCallback((id: ShopCostumeId) => {
    if (costume === id) return;
    wearCostume(id);
    avatar.current?.celebrateLook();
  }, [costume]);

  const onSelectPlusCostume = useCallback(
    (id: PlusCostumeId) => {
      if (!isPlus) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        router.push("/luarly-plus");
        return;
      }
      if (costume === id) {
        void Haptics.selectionAsync();
        takeOffCostume();
        return;
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      wearPlusCostume(id);
      avatar.current?.celebrateLook(
        { type: "costume", id },
        t("achievements.toast.costumeOn", { name: t(`achievements.costumes.${id}`) }),
      );
    },
    [costume, isPlus, t],
  );

  const openShop = useCallback(() => {
    markShopOpened();
    setShopOpen(true);
  }, []);

  const openXpBreakdown = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    router.push("/xp-breakdown");
  }, []);

  const closeShop = useCallback(() => {
    setShopOpen(false);
  }, []);

  const onPurchasedCostume = useCallback((_id: ShopCostumeId) => {
    setShopOpen(false);
    avatar.current?.celebrateLook();
  }, []);

  const onUseCostume = useCallback((id: ShopCostumeId) => {
    wearCostume(id);
    setShopOpen(false);
    avatar.current?.celebrateLook();
  }, []);

  const wornNames = ITEMS.filter((item) => worn[item.slot] === item.id).map((item) =>
    t(`achievements.items.${item.id}`),
  );
  const headline =
    unlockedCount === 0
      ? t("achievements.headline.none")
      : unlockedCount === REWARDS.length
        ? t("achievements.headline.all")
        : t("achievements.headline.some");
  const nextReward = REWARDS[targetCount];
  const [amountPrefix = "", amountSuffix = ""] = t("achievements.xpAmount", {
    xp: "\u0001",
  }).split("\u0001");

  const avatarLabel = costume
    ? t("achievements.a11y.avatarCostume", { name: t(`achievements.costumes.${costume}`) })
    : wornNames.length > 0
      ? t("achievements.a11y.avatarWearing", { items: wornNames.join(", ") })
      : t("achievements.a11y.avatar");

  // Landscape tablets: opening Wardrobe or Skins scrolls the Lua pane so the grid is in view.
  const luaPaneScroll = useRef<ScrollView>(null);
  const wardrobeY = useRef(0);
  const onWardrobeLayout = useCallback((e: LayoutChangeEvent) => {
    wardrobeY.current = e.nativeEvent.layout.y;
  }, []);
  const revealWardrobe = useCallback(() => {
    // Wait a frame for the grid to render so the pane has room to scroll.
    requestAnimationFrame(() => {
      // The pane's content starts below its top padding (insets.top + 12); keep a 12 dp margin.
      luaPaneScroll.current?.scrollTo({ y: wardrobeY.current + insets.top, animated: true });
    });
  }, [insets.top]);

  // Built once, then placed in one column (phones, portrait tablets) or two panes.
  const luaPane = (
    <>
      <View className="mb-4 flex-row items-center justify-between gap-3">
        <Text
          className="min-w-0 flex-1 text-3xl"
          style={{ fontFamily: Pixelify.bold, color: ACH.text }}
        >
          {t("achievements.title")}
        </Text>
        {/* The free build sells nothing, so it has no Costume Shop. */}
        {MONETIZATION_ENABLED ? (
          <ShopButton
            showNew={!shopOpened}
            active={active}
            reduceMotion={reduceMotion}
            onPress={openShop}
            label={t("achievements.shop.button")}
            newLabel={t("achievements.shop.new")}
            accessibilityLabel={t("achievements.a11y.shop")}
            accessibilityHint={t("achievements.a11y.shopHint")}
          />
        ) : null}
      </View>

      <Pressable
        onPress={openXpBreakdown}
        accessibilityRole="button"
        accessibilityLabel={t("achievements.xpBarLabel", {
          xp: formatXp(xp, locale),
          next: formatXp(nextStopXp(xp), locale),
        })}
        accessibilityHint={t("xpBreakdown.openHint")}
        className="active:opacity-85"
        style={{ zIndex: 2 }}
      >
        <XpBar
          width={columnWidth}
          xp={xpCounter}
          separator={thousandsSeparator(locale)}
          amountPrefix={amountPrefix}
          amountSuffix={amountSuffix}
          accessibilityLabel={t("achievements.xpBarLabel", {
            xp: formatXp(xp, locale),
            next: formatXp(nextStopXp(xp), locale),
          })}
        />
      </Pressable>

      {ready ? (
        <LuaAvatarStage
          ref={avatar}
          width={columnWidth}
          sheets={sheets}
          skin={skin}
          equipped={worn}
          costume={costume}
          scrollY={isExpanded ? undefined : scrollY}
          active={active}
          reduceMotion={reduceMotion}
          accessibilityLabel={avatarLabel}
          accessibilityHint={t("achievements.a11y.avatarHint")}
        />
      ) : (
        <View style={{ height: Math.round(columnWidth * STAGE_HEIGHT_RATIO) }} />
      )}

      <Text
        className="mb-2 text-center text-2xl"
        style={{ fontFamily: Pixelify.bold, color: ACH.text }}
      >
        {headline}
      </Text>
      <Text
        className="mb-5 text-center text-sm leading-relaxed"
        style={{ fontFamily: Pixelify.regular, color: ACH.textSecondary }}
      >
        {nextReward ? (
          <Trans
            i18nKey="achievements.nextUnlock"
            values={{
              xp: formatXp(nextReward.xp - xp, locale),
              item: t(rewardI18nKey(nextReward)),
            }}
            components={{
              bold: <Text style={{ fontFamily: Pixelify.bold, color: ACH.text }} />,
            }}
          />
        ) : (
          t("achievements.allUnlocked")
        )}
      </Text>
    </>
  );
  const wardrobe = (
    <View onLayout={onWardrobeLayout}>
      <Wardrobe
        width={columnWidth}
        icons={sheets.icons}
        iconsLocked={sheets.iconsLocked}
        skinIcons={sheets.skinIcons}
        costumeStills={sheets.costumeStills}
        unlockedCount={unlockedCount}
        equipped={worn}
        skin={skin}
        costume={costume}
        ownedCostumes={ownedCostumes}
        onPressItem={onPressItem}
        onPressSkin={onPressSkin}
        onPressCostume={onPressCostume}
        onOpenTab={isExpanded ? revealWardrobe : undefined}
      />
    </View>
  );
  const milestonesPane = (
    <>
      <View onLayout={onUnlockPathLayout}>
        <UnlockPath
          width={columnWidth}
          sheets={sheets}
          skin={skin}
          isPlus={isPlus}
          equippedCostume={costume}
          onSelectPlusCostume={onSelectPlusCostume}
          unlockedCount={unlockedCount}
          xp={xpCounter}
          xpFlashWhite={xpFlashWhite}
          xpFlashGreen={xpFlashGreen}
          scrollY={scrollY}
          sectionTop={unlockPathTop}
          viewportHeight={windowHeight}
          active={active}
          reduceMotion={reduceMotion}
        />
      </View>

      {SHOW_DEV_XP_CONTROLS ? <DevXpControls statsXp={statsXp} devXpBonus={devXpBonus} /> : null}
    </>
  );

  return (
    <View className="flex-1 bg-white">
      <StatusBar style="dark" />
      {isExpanded ? (
        <View
          className="flex-1 flex-row justify-center"
          style={{ paddingHorizontal: SIDE_MARGIN - PANE_BLEED, gap: PANE_GAP - 2 * PANE_BLEED }}
        >
          {/* Left: everything about Lua's look. Right: the milestones path, full height. */}
          <ScrollView
            ref={luaPaneScroll}
            style={{ flexGrow: 0, width: columnWidth + 2 * PANE_BLEED }}
            contentContainerStyle={{
              paddingTop: insets.top + 12,
              paddingBottom: 32,
              paddingHorizontal: PANE_BLEED,
            }}
            showsVerticalScrollIndicator={false}
          >
            <View>
              {luaPane}
              {wardrobe}
            </View>
          </ScrollView>
          <Animated.ScrollView
            style={{ flexGrow: 0, width: columnWidth + 2 * PANE_BLEED }}
            onScroll={onScroll}
            scrollEventThrottle={16}
            contentContainerStyle={{
              paddingTop: insets.top + 12,
              paddingBottom: 32,
              paddingHorizontal: PANE_BLEED,
            }}
            showsVerticalScrollIndicator={false}
          >
            {/* Wrapped so the milestones path measures its offset as in the single column. */}
            <View>{milestonesPane}</View>
          </Animated.ScrollView>
        </View>
      ) : (
        <Animated.ScrollView
          className="flex-1"
          onScroll={onScroll}
          scrollEventThrottle={16}
          contentContainerStyle={{
            paddingTop: insets.top + 12,
            paddingBottom: 32,
            paddingHorizontal: SIDE_MARGIN,
            alignItems: "center",
          }}
          showsVerticalScrollIndicator={false}
        >
          <View style={{ width: columnWidth }}>
            {luaPane}
            {wardrobe}
            {milestonesPane}
          </View>
        </Animated.ScrollView>
      )}

      {MONETIZATION_ENABLED ? (
        <CostumeShopSheet
          visible={shopOpen}
          costumeStills={sheets.costumeStills}
          ownedCostumes={ownedCostumes}
          using={costume}
          onClose={closeShop}
          onPurchased={onPurchasedCostume}
          onUse={onUseCostume}
        />
      ) : null}
    </View>
  );
}
