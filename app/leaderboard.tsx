import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FriendCompareModal, type FriendCompareTarget } from "@/components/friends/FriendCompareModal";
import { LeaderboardControls } from "@/components/leaderboard/LeaderboardControls";
import { LeaderRow, MyLeaderRow } from "@/components/leaderboard/LeaderRow";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import {
  isLeaderboardPeriod,
  isLeaderboardSortKey,
  rankLeaderboard,
  useFriendsLeaderboard,
  useLeaderValue,
  useMyLeaderEntry,
  type LeaderboardPeriod,
  type LeaderboardSortKey,
} from "@/lib/leaderboard";
import { useScreenLayout } from "@/lib/screenLayout";

type Row = { kind: "me" } | { kind: "player"; index: number };

/** The full friends leaderboard, with the player's own row pinned first. */
export default function LeaderboardScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { gutter } = useScreenLayout();
  const params = useLocalSearchParams<{ period?: string; sort?: string }>();
  const [period, setPeriod] = useState<LeaderboardPeriod>(
    isLeaderboardPeriod(params.period) ? params.period : "today",
  );
  const [sort, setSort] = useState<LeaderboardSortKey>(isLeaderboardSortKey(params.sort) ? params.sort : "goals");
  const [refreshing, setRefreshing] = useState(false);
  const [selectedFriend, setSelectedFriend] = useState<FriendCompareTarget | null>(null);

  const me = useMyLeaderEntry(period);
  const leaderValue = useLeaderValue();
  const { status, friends, refresh } = useFriendsLeaderboard(period);
  const board = useMemo(() => rankLeaderboard(friends, sort, me), [friends, sort, me]);
  const rows: Row[] = [{ kind: "me" }, ...board.players.map((_, index) => ({ kind: "player" as const, index }))];

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  }, [refresh]);

  const header = (
    <View>
      <Pressable
        onPress={() => router.back()}
        className="mb-5 flex-row items-center gap-1 self-start active:opacity-70"
        hitSlop={8}
        accessibilityRole="button"
      >
        <Ionicons name="chevron-back" size={22} color="#64748b" />
        <Text className="text-base" style={{ fontFamily: Pixelify.medium, color: "#94a3b8" }}>
          {t("common.back")}
        </Text>
      </Pressable>

      <LeaderboardControls period={period} onPeriodChange={setPeriod} sort={sort} onSortChange={setSort} />
    </View>
  );

  const footer =
    status === "signedOut" ? (
      <View className="mt-3 items-center rounded-2xl bg-white px-5 py-5">
        <Text className="text-center text-sm text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
          {t("stats.leaderboard.signInPrompt")}
        </Text>
        <Pressable
          onPress={() => router.push("/sign-in")}
          accessibilityRole="button"
          className="mt-3 rounded-xl px-5 py-2.5 active:opacity-80"
          style={{ backgroundColor: LUA_GREEN }}
        >
          <Text className="text-sm text-white" style={{ fontFamily: Pixelify.bold }}>
            {t("profile.rows.signIn")}
          </Text>
        </Pressable>
      </View>
    ) : status === "loading" && board.players.length === 0 ? (
      <ActivityIndicator className="my-6" color={LUA_GREEN} />
    ) : status === "error" && board.players.length === 0 ? (
      <View className="mt-3 items-center rounded-2xl bg-white px-5 py-5">
        <Text className="text-center text-sm text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
          {t("stats.leaderboard.loadError")}
        </Text>
        <Pressable
          onPress={() => void refresh()}
          accessibilityRole="button"
          className="mt-2.5 py-1 active:opacity-70"
        >
          <Text style={{ fontFamily: Pixelify.bold, fontSize: 13, color: LUA_GREEN }}>
            {t("stats.leaderboard.retry")}
          </Text>
        </Pressable>
      </View>
    ) : board.players.length === 0 ? (
      <View className="mt-3 items-center rounded-2xl bg-white px-5 py-5">
        <Text className="text-center text-sm text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
          {t("stats.leaderboard.emptyFriends")}
        </Text>
        <Pressable
          onPress={() => router.push("/friends")}
          accessibilityRole="button"
          className="mt-3 rounded-xl px-5 py-2.5 active:opacity-80"
          style={{ backgroundColor: LUA_GREEN }}
        >
          <Text className="text-sm text-white" style={{ fontFamily: Pixelify.bold }}>
            {t("stats.leaderboard.addFriends")}
          </Text>
        </Pressable>
      </View>
    ) : null;

  return (
    <View className="flex-1 bg-neutral-100">
      <FlatList
        data={rows}
        keyExtractor={(row) => (row.kind === "me" ? "me" : board.players[row.index].entry.id)}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={LUA_GREEN} />}
        contentContainerStyle={{
          paddingTop: insets.top + 12,
          paddingHorizontal: gutter(24),
          paddingBottom: insets.bottom + 32,
        }}
        showsVerticalScrollIndicator={false}
        initialNumToRender={12}
        renderItem={({ item, index }) => {
          const first = index === 0;
          const last = index === rows.length - 1;
          return (
            <View
              className="overflow-hidden bg-white"
              style={{
                borderTopLeftRadius: first ? 16 : 0,
                borderTopRightRadius: first ? 16 : 0,
                borderBottomLeftRadius: last ? 16 : 0,
                borderBottomRightRadius: last ? 16 : 0,
              }}
            >
              {item.kind === "me" ? (
                <MyLeaderRow entry={me} rank={board.myRank} value={leaderValue(me, sort)} showStreak />
              ) : (
                <LeaderRow
                  entry={board.players[item.index].entry}
                  rank={board.players[item.index].rank}
                  value={leaderValue(board.players[item.index].entry, sort)}
                  showDetails
                  onPress={() => {
                    const entry = board.players[item.index].entry;
                    setSelectedFriend({
                      id: entry.id,
                      displayName: entry.name,
                      username: entry.username,
                      look: entry.look,
                      streak: entry.streak,
                      isPlus: entry.isPlus,
                      ...(period === "today"
                        ? {
                            todayGoalsDone: entry.goalsDone,
                            todayGoalsTotal: entry.goalsTotal,
                            todayDistanceMiles: entry.distanceMiles,
                            todayWorkHours: entry.hoursStudied,
                          }
                        : {}),
                    });
                  }}
                />
              )}
              {!last && <View className="mx-4 h-px bg-neutral-100" />}
            </View>
          );
        }}
      />

      <FriendCompareModal
        friend={selectedFriend}
        onClose={() => setSelectedFriend(null)}
        onFriendRemoved={() => void refresh()}
      />
    </View>
  );
}
