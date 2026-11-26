import * as Linking from "expo-linking";
import { router } from "expo-router";
import { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";

import { LUA_GREEN } from "@/constants/mapAssets";
import { completeAuthSessionFromUrl } from "@/lib/account";

/**
 * Fallback route for `lua://auth/callback` if Android dispatches the OAuth
 * redirect straight to Expo Router instead of resolving inside Chrome Custom Tabs.
 */
export default function AuthCallbackScreen() {
  const url = Linking.useURL();

  useEffect(() => {
    let active = true;
    async function finish() {
      const targetUrl = url ?? (await Linking.getInitialURL());
      if (targetUrl) {
        await completeAuthSessionFromUrl(targetUrl).catch(() => {});
      }
      if (active) router.replace("/(tabs)/profile");
    }
    void finish();
    return () => {
      active = false;
    };
  }, [url]);

  return (
    <View className="flex-1 items-center justify-center bg-neutral-100">
      <ActivityIndicator size="large" color={LUA_GREEN} />
    </View>
  );
}
