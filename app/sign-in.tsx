import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MySpriteAvatar } from "@/components/profile/SpriteAvatar";
import { Pixelify } from "@/constants/fonts";
import { LUA_GREEN } from "@/constants/mapAssets";
import { useKeyboardAwareScroll } from "@/hooks/useKeyboardAwareScroll";
import {
  isValidUsername,
  requestPasswordReset,
  signIn,
  signInWithGoogle,
  signUp,
  updateAccountProfile,
  usernameFromHandle,
  type AccountError,
} from "@/lib/account";
import { showAppNotice } from "@/lib/appAlert";
import { DEFAULT_PROFILE, getProfile, updateProfile } from "@/lib/profileStore";
import { useScreenLayout } from "@/lib/screenLayout";

type Mode = "create" | "signIn" | "forgot" | "completeProfile";
/** What the form can complain about: the server's errors plus a few it checks itself. */
type FormError = AccountError | "emptyName" | "missingPassword";

const MIN_PASSWORD = 8;

/** The phone's name and handle, unless they're still the placeholders. */
function startingNames() {
  const profile = getProfile();
  return {
    displayName: profile.displayName === DEFAULT_PROFILE.displayName ? "" : profile.displayName,
    username: profile.handle === DEFAULT_PROFILE.handle ? "" : usernameFromHandle(profile.handle),
  };
}

function Field({
  label,
  hint,
  prefix,
  trailing,
  onReveal,
  ...input
}: TextInputProps & {
  label: string;
  hint?: string;
  prefix?: string;
  trailing?: ReactNode;
  /** Called on focus with the whole field, label to hint, so it can be kept above the keyboard. */
  onReveal?: (field: View | null) => void;
}) {
  const fieldRef = useRef<View>(null);
  return (
    <View ref={fieldRef} className="mb-4">
      <Text className="mb-1.5 text-xs text-neutral-500" style={{ fontFamily: Pixelify.medium }}>
        {label}
      </Text>
      <View className="flex-row items-center rounded-xl border border-neutral-200 bg-neutral-50 px-4">
        {prefix ? (
          <Text className="text-base text-neutral-400" style={{ fontFamily: Pixelify.regular }}>
            {prefix}
          </Text>
        ) : null}
        <TextInput
          placeholderTextColor="#a3a3a3"
          className="flex-1 py-3 text-base text-neutral-900"
          style={{ fontFamily: Pixelify.regular }}
          {...input}
          onFocus={(e) => {
            onReveal?.(fieldRef.current);
            input.onFocus?.(e);
          }}
        />
        {trailing}
      </View>
      {hint ? (
        <Text className="mt-1.5 text-xs text-neutral-500" style={{ fontFamily: Pixelify.regular }}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

export default function SignInScreen() {
  const insets = useSafeAreaInsets();
  const { gutter } = useScreenLayout();
  const { t } = useTranslation();
  const params = useLocalSearchParams<{ mode?: string }>();
  const initialMode: Mode =
    params.mode === "forgot" ? "forgot" : params.mode === "signIn" ? "signIn" : "create";
  const [mode, setMode] = useState<Mode>(initialMode);
  const [names] = useState(startingNames);
  const [displayName, setDisplayName] = useState(names.displayName);
  const [username, setUsername] = useState(names.username);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const { scrollProps, keyboardHeight, reveal } = useKeyboardAwareScroll();

  const anyBusy = busy || googleBusy;

  const fail = useCallback(
    (error: FormError, customTitleKey?: string) =>
      showAppNotice(
        {
          icon: "alert-circle-outline",
          tone: "danger",
          title: t(
            customTitleKey ??
              (mode === "create"
                ? "account.errors.createTitle"
                : mode === "forgot"
                  ? "account.errors.resetTitle"
                  : mode === "completeProfile"
                    ? "account.errors.genericTitle"
                    : "account.errors.signInTitle"),
          ),
          message: t(`account.errors.${error}`, { count: MIN_PASSWORD }),
        },
        t("common.ok"),
      ),
    [mode, t],
  );

  const onGoogleSignIn = useCallback(async () => {
    setGoogleBusy(true);
    try {
      const result = await signInWithGoogle();
      if (!result.ok) {
        if (result.error === "cancelled") return;
        fail(result.error, "account.errors.signInTitle");
        return;
      }
      if (result.needsUsernameSetup) {
        if (result.suggestedDisplayName) setDisplayName(result.suggestedDisplayName);
        setUsername("");
        setMode("completeProfile");
        return;
      }
      router.back();
    } finally {
      setGoogleBusy(false);
    }
  }, [fail]);

  const onSubmit = useCallback(async () => {
    const trimmedEmail = email.trim();
    const cleanUsername = usernameFromHandle(username);

    if (mode === "forgot") {
      if (!/^\S+@\S+\.\S+$/.test(trimmedEmail)) return fail("invalidEmail");
      setBusy(true);
      try {
        const result = await requestPasswordReset(trimmedEmail);
        if (!result.ok) return fail(result.error);
        setMode("signIn");
        showAppNotice(
          {
            icon: "mail-outline",
            tone: "primary",
            title: t("account.resetSentTitle"),
            message: t("account.resetSentMessage", { email: trimmedEmail }),
          },
          t("common.ok"),
        );
      } finally {
        setBusy(false);
      }
      return;
    }

    if (mode === "completeProfile") {
      const cleanName = displayName.trim();
      if (!cleanName) return fail("emptyName");
      if (!isValidUsername(cleanUsername)) return fail("invalidUsername");
      setBusy(true);
      try {
        const result = await updateAccountProfile({
          username: cleanUsername,
          displayName: cleanName,
        });
        if (!result.ok) return fail(result.error);
        await updateProfile({
          displayName: cleanName,
          handle: `@${cleanUsername}`,
        }).catch(() => {});
        router.back();
      } finally {
        setBusy(false);
      }
      return;
    }

    if (mode === "create") {
      if (!displayName.trim()) return fail("emptyName");
      if (!isValidUsername(cleanUsername)) return fail("invalidUsername");
    }
    if (!/^\S+@\S+\.\S+$/.test(trimmedEmail)) return fail("invalidEmail");
    if (mode === "create" && password.length < MIN_PASSWORD) return fail("weakPassword");
    if (!password) return fail("missingPassword");

    setBusy(true);
    try {
      if (mode === "signIn") {
        const result = await signIn(trimmedEmail, password);
        if (!result.ok) return fail(result.error);
        router.back();
        return;
      }

      const result = await signUp({
        email: trimmedEmail,
        password,
        username: cleanUsername,
        displayName: displayName.trim(),
      });
      if (!result.ok) return fail(result.error);
      if ("needsConfirmation" in result) {
        setMode("signIn");
        showAppNotice(
          {
            icon: "mail-outline",
            tone: "primary",
            title: t("account.confirmEmailTitle"),
            message: t("account.confirmEmailMessage", { email: trimmedEmail }),
          },
          t("common.ok"),
        );
        return;
      }
      router.back();
    } finally {
      setBusy(false);
    }
  }, [displayName, email, fail, mode, password, t, username]);

  const creating = mode === "create";
  const signingIn = mode === "signIn";
  const forgot = mode === "forgot";
  const completing = mode === "completeProfile";

  const headerTitle = completing
    ? t("account.pickUsernameTitle")
    : forgot
      ? t("account.forgotTitle")
      : t(creating ? "account.createTitle" : "account.signInTitle");
  const headerSubtitle = completing
    ? t("account.pickUsernameSubtitle")
    : forgot
      ? t("account.forgotSubtitle")
      : null;

  return (
    <View className="flex-1 bg-neutral-100">
      <StatusBar style="dark" />
      <ScrollView
        {...scrollProps}
        className="flex-1"
        contentContainerStyle={{
          paddingTop: insets.top + 12,
          paddingHorizontal: gutter(20, 480),
          // Room to scroll the lower fields up above the keyboard.
          paddingBottom: insets.bottom + 28 + keyboardHeight,
        }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <Pressable
          onPress={() => {
            if (forgot) setMode("signIn");
            else router.back();
          }}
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
            {headerTitle}
          </Text>
          {headerSubtitle ? (
            <Text
              className="mt-1 text-center text-sm text-neutral-500"
              style={{ fontFamily: Pixelify.regular }}
              numberOfLines={2}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
            >
              {headerSubtitle}
            </Text>
          ) : null}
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
          {creating || signingIn ? (
            <>
              <View className="mb-5 flex-row rounded-xl bg-neutral-100 p-1">
                {(["create", "signIn"] as const).map((m) => (
                  <Pressable
                    key={m}
                    onPress={() => setMode(m)}
                    disabled={anyBusy}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: mode === m }}
                    className="flex-1 items-center rounded-lg py-2"
                    style={mode === m ? { backgroundColor: "#fff" } : undefined}
                  >
                    <Text
                      className={mode === m ? "text-sm text-neutral-900" : "text-sm text-neutral-500"}
                      style={{ fontFamily: Pixelify.semibold }}
                    >
                      {t(m === "create" ? "account.createTab" : "account.signInTab")}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Pressable
                onPress={onGoogleSignIn}
                disabled={anyBusy}
                accessibilityRole="button"
                accessibilityLabel={t("account.continueWithGoogle")}
                className="flex-row items-center justify-center gap-2.5 rounded-xl border border-neutral-200 bg-white py-3 active:bg-neutral-50"
                style={{ opacity: anyBusy ? 0.7 : 1 }}
              >
                {googleBusy ? (
                  <ActivityIndicator color="#171717" />
                ) : (
                  <>
                    <Ionicons name="logo-google" size={18} color="#171717" />
                    <Text className="text-sm text-neutral-900" style={{ fontFamily: Pixelify.semibold }}>
                      {t("account.continueWithGoogle")}
                    </Text>
                  </>
                )}
              </Pressable>

              <View className="my-4 flex-row items-center gap-3">
                <View className="h-px flex-1 bg-neutral-200" />
                <Text className="text-xs uppercase text-neutral-400" style={{ fontFamily: Pixelify.medium }}>
                  {t("account.orDivider")}
                </Text>
                <View className="h-px flex-1 bg-neutral-200" />
              </View>
            </>
          ) : null}

          {creating || completing ? (
            <>
              <Field
                onReveal={reveal}
                label={t("manageProfile.displayNameLabel")}
                value={displayName}
                onChangeText={setDisplayName}
                placeholder={t("manageProfile.displayNamePlaceholder")}
                autoCapitalize="words"
                maxLength={40}
              />
              <Field
                onReveal={reveal}
                label={t("account.usernameLabel")}
                hint={t("account.usernameHint")}
                prefix="@"
                value={username}
                onChangeText={(text) => setUsername(usernameFromHandle(text))}
                placeholder={t("account.usernamePlaceholder")}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={30}
              />
            </>
          ) : null}

          {!completing ? (
            <Field
              onReveal={reveal}
              label={t("account.emailLabel")}
              value={email}
              onChangeText={setEmail}
              placeholder={t("account.emailPlaceholder")}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              autoComplete="email"
              textContentType="emailAddress"
            />
          ) : null}

          {creating || signingIn ? (
            <Field
              onReveal={reveal}
              label={t("account.passwordLabel")}
              hint={creating ? t("account.passwordHint", { count: MIN_PASSWORD }) : undefined}
              value={password}
              onChangeText={setPassword}
              placeholder={t("account.passwordPlaceholder")}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete={creating ? "new-password" : "current-password"}
              textContentType={creating ? "newPassword" : "password"}
              trailing={
                <Pressable
                  onPress={() => setShowPassword((v) => !v)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={t(showPassword ? "account.hidePassword" : "account.showPassword")}
                >
                  <Ionicons name={showPassword ? "eye-off-outline" : "eye-outline"} size={20} color="#737373" />
                </Pressable>
              }
            />
          ) : null}

          {signingIn ? (
            <Pressable
              onPress={() => setMode("forgot")}
              disabled={anyBusy}
              hitSlop={8}
              className="-mt-1 mb-4 self-end active:opacity-70"
            >
              <Text className="text-xs" style={{ fontFamily: Pixelify.semibold, color: LUA_GREEN }}>
                {t("account.forgotLink")}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={onSubmit}
            disabled={anyBusy}
            className="mt-1 items-center rounded-xl py-3.5 active:opacity-80"
            style={{ backgroundColor: LUA_GREEN, opacity: anyBusy ? 0.7 : 1 }}
          >
            {busy ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text className="text-base text-white" style={{ fontFamily: Pixelify.bold }}>
                {completing
                  ? t("account.saveUsernameButton")
                  : forgot
                    ? t("account.sendResetButton")
                    : t(creating ? "account.createButton" : "account.signInButton")}
              </Text>
            )}
          </Pressable>

          {forgot ? (
            <Pressable
              onPress={() => setMode("signIn")}
              disabled={anyBusy}
              className="mt-4 items-center py-1 active:opacity-70"
            >
              <Text className="text-xs text-neutral-500" style={{ fontFamily: Pixelify.semibold }}>
                {t("account.backToSignIn")}
              </Text>
            </Pressable>
          ) : null}

          {completing ? (
            <Pressable
              onPress={() => router.back()}
              disabled={anyBusy}
              className="mt-3 items-center py-1 active:opacity-70"
            >
              <Text className="text-xs text-neutral-500" style={{ fontFamily: Pixelify.semibold }}>
                {t("account.skipUsername")}
              </Text>
            </Pressable>
          ) : null}

          {creating ? (
            <Text
              className="mt-4 text-center text-xs text-neutral-500"
              style={{ fontFamily: Pixelify.regular }}
            >
              {t("account.agreeBefore")}
              <Text className="text-neutral-700 underline" onPress={() => router.push("/terms")}>
                {t("profile.rows.termsConditions")}
              </Text>
              {t("account.agreeBetween")}
              <Text className="text-neutral-700 underline" onPress={() => router.push("/privacy-policy")}>
                {t("profile.rows.privacyPolicy")}
              </Text>
              {t("account.agreeAfter")}
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}
