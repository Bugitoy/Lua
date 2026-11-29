import { Ionicons } from "@expo/vector-icons";
import * as Linking from "expo-linking";
import { router, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MySpriteAvatar } from "@/components/profile/SpriteAvatar";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { useKeyboardAwareScroll } from "@/hooks/useKeyboardAwareScroll";
import {
  completeAuthSessionFromUrl,
  parseAuthParamsFromUrl,
  updatePassword,
  type AccountError,
} from "@/lib/account";
import { showAppNotice } from "@/lib/appAlert";
import { supabase } from "@/lib/supabase";
import { useScreenLayout } from "@/lib/screenLayout";

const MIN_PASSWORD = 8;

type Stage = "verifying" | "ready" | "invalid";

export default function ResetPasswordScreen() {
  const insets = useSafeAreaInsets();
  const { gutter } = useScreenLayout();
  const { t } = useTranslation();
  const liveUrl = Linking.useURL();
  const params = useLocalSearchParams<{
    code?: string;
    token_hash?: string;
    type?: string;
    access_token?: string;
    refresh_token?: string;
    error?: string;
  }>();

  const [stage, setStage] = useState<Stage>("verifying");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const verifiedUrlRef = useRef<string | null>(null);
  const { scrollProps, keyboardHeight, reveal } = useKeyboardAwareScroll();
  const passwordFieldRef = useRef<View>(null);
  const confirmFieldRef = useRef<View>(null);

  useEffect(() => {
    let active = true;

    async function verify() {
      // Build a candidate URL from the live/initial deep link or Expo Router search params.
      const rawUrl = liveUrl ?? (await Linking.getInitialURL());
      let candidateUrl = rawUrl;

      if (!candidateUrl || !hasRecoveryParams(candidateUrl)) {
        const qs = new URLSearchParams();
        if (typeof params.code === "string") qs.set("code", params.code);
        if (typeof params.token_hash === "string") qs.set("token_hash", params.token_hash);
        if (typeof params.type === "string") qs.set("type", params.type);
        if (typeof params.access_token === "string") qs.set("access_token", params.access_token);
        if (typeof params.refresh_token === "string") qs.set("refresh_token", params.refresh_token);
        if (typeof params.error === "string") qs.set("error", params.error);
        const query = qs.toString();
        if (query) candidateUrl = `lua://reset-password?${query}`;
      }

      if (candidateUrl && hasRecoveryParams(candidateUrl)) {
        if (verifiedUrlRef.current === candidateUrl) return;
        verifiedUrlRef.current = candidateUrl;
        const result = await completeAuthSessionFromUrl(candidateUrl);
        if (!active) return;
        setStage(result.ok ? "ready" : "invalid");
        return;
      }

      // If Supabase already established a session (e.g. PASSWORD_RECOVERY event), allow reset.
      if (supabase) {
        const { data } = await supabase.auth.getSession();
        if (!active) return;
        if (data.session) {
          setStage("ready");
          return;
        }
      }
      if (active) setStage("invalid");
    }

    void verify();
    return () => {
      active = false;
    };
  }, [
    liveUrl,
    params.access_token,
    params.code,
    params.error,
    params.refresh_token,
    params.token_hash,
    params.type,
  ]);

  const fail = useCallback(
    (error: AccountError | "passwordMismatch" | "missingPassword") =>
      showAppNotice(
        {
          icon: "alert-circle-outline",
          tone: "danger",
          title: t("account.errors.resetTitle"),
          message: t(`account.errors.${error}`, { count: MIN_PASSWORD }),
        },
        t("common.ok"),
      ),
    [t],
  );

  const onSubmit = useCallback(async () => {
    if (!password) return fail("missingPassword");
    if (password.length < MIN_PASSWORD) return fail("weakPassword");
    if (password !== confirmPassword) return fail("passwordMismatch");

    setBusy(true);
    try {
      const result = await updatePassword(password);
      if (!result.ok) return fail(result.error);
      showAppNotice(
        {
          icon: "checkmark-circle-outline",
          tone: "primary",
          title: t("account.passwordUpdatedTitle"),
          message: t("account.passwordUpdatedMessage"),
        },
        t("common.ok"),
      );
      router.replace("/(tabs)/profile");
    } finally {
      setBusy(false);
    }
  }, [confirmPassword, fail, password, t]);

  return (
    <View className="flex-1 bg-neutral-100">
      <StatusBar style="dark" />
      <ScrollView
        {...scrollProps}
        className="flex-1"
        contentContainerStyle={{
          paddingTop: insets.top + 12,
          paddingHorizontal: gutter(20, 480),
          paddingBottom: insets.bottom + 28 + keyboardHeight,
        }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Pressable
          onPress={() => router.replace("/(tabs)/profile")}
          className="mb-4 flex-row items-center gap-1 self-start active:opacity-70"
          hitSlop={8}
        >
          <Ionicons name="chevron-back" size={22} color="#525252" />
          <Text className="text-base text-neutral-600" style={{ fontFamily: Pixelify.medium }}>
            {t("common.back")}
          </Text>
        </Pressable>

        <View className="mb-5 items-center">
          <MySpriteAvatar size={80} backdrop="transparent" />
          <Text className="mt-2 text-center text-2xl text-neutral-900" style={{ fontFamily: Pixelify.bold }}>
            {t("account.newPasswordTitle")}
          </Text>
          <Text className="mt-1 text-center text-sm text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
            {t("account.newPasswordSubtitle")}
          </Text>
        </View>

        <View
          className="rounded-2xl bg-white p-5"
          style={{
            shadowColor: "#000",
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.06,
            shadowRadius: 8,
            elevation: 2,
          }}
        >
          {stage === "verifying" ? (
            <View className="items-center py-8">
              <ActivityIndicator size="large" color={LUA_GREEN} />
              <Text className="mt-4 text-sm text-neutral-500" style={{ fontFamily: Pixelify.medium }}>
                {t("account.verifyingResetLink")}
              </Text>
            </View>
          ) : stage === "invalid" ? (
            <View className="items-center py-4">
              <Ionicons name="alert-circle-outline" size={40} color="#ef4444" />
              <Text
                className="mt-3 text-center text-base text-neutral-900"
                style={{ fontFamily: Pixelify.bold }}
              >
                {t("account.resetExpiredTitle")}
              </Text>
              <Text
                className="mt-1.5 text-center text-sm text-neutral-500"
                style={{ fontFamily: Pixelify.regular }}
              >
                {t("account.errors.resetLinkExpired")}
              </Text>
              <Pressable
                onPress={() => router.replace("/sign-in?mode=forgot")}
                className="mt-5 w-full items-center rounded-xl py-3.5 active:opacity-80"
                style={{ backgroundColor: LUA_GREEN }}
              >
                <Text className="text-base text-white" style={{ fontFamily: Pixelify.bold }}>
                  {t("account.requestNewLink")}
                </Text>
              </Pressable>
            </View>
          ) : (
            <>
              <View ref={passwordFieldRef} className="mb-4">
                <Text className="mb-1.5 text-xs text-neutral-500" style={{ fontFamily: Pixelify.medium }}>
                  {t("account.newPasswordLabel")}
                </Text>
                <View className="flex-row items-center rounded-xl border border-neutral-200 bg-neutral-50 px-4">
                  <TextInput
                    value={password}
                    onChangeText={setPassword}
                    placeholder={t("account.passwordPlaceholder")}
                    placeholderTextColor="#a3a3a3"
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="new-password"
                    textContentType="newPassword"
                    className="flex-1 py-3 text-base text-neutral-900"
                    style={{ fontFamily: Pixelify.regular }}
                    onFocus={() => reveal(passwordFieldRef.current)}
                  />
                  <Pressable
                    onPress={() => setShowPassword((v) => !v)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t(showPassword ? "account.hidePassword" : "account.showPassword")}
                  >
                    <Ionicons
                      name={showPassword ? "eye-off-outline" : "eye-outline"}
                      size={20}
                      color="#737373"
                    />
                  </Pressable>
                </View>
                <Text className="mt-1.5 text-xs text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
                  {t("account.passwordHint", { count: MIN_PASSWORD })}
                </Text>
              </View>

              <View ref={confirmFieldRef} className="mb-5">
                <Text className="mb-1.5 text-xs text-neutral-500" style={{ fontFamily: Pixelify.medium }}>
                  {t("account.confirmPasswordLabel")}
                </Text>
                <View className="flex-row items-center rounded-xl border border-neutral-200 bg-neutral-50 px-4">
                  <TextInput
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    placeholder={t("account.confirmPasswordPlaceholder")}
                    placeholderTextColor="#a3a3a3"
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="new-password"
                    textContentType="newPassword"
                    className="flex-1 py-3 text-base text-neutral-900"
                    style={{ fontFamily: Pixelify.regular }}
                    onFocus={() => reveal(confirmFieldRef.current)}
                  />
                </View>
              </View>

              <Pressable
                onPress={onSubmit}
                disabled={busy}
                className="items-center rounded-xl py-3.5 active:opacity-80"
                style={{ backgroundColor: LUA_GREEN, opacity: busy ? 0.7 : 1 }}
              >
                {busy ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text className="text-base text-white" style={{ fontFamily: Pixelify.bold }}>
                    {t("account.updatePasswordButton")}
                  </Text>
                )}
              </Pressable>
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

function hasRecoveryParams(url: string): boolean {
  const p = parseAuthParamsFromUrl(url);
  return Boolean(p.code || p.tokenHash || (p.accessToken && p.refreshToken) || p.error);
}
