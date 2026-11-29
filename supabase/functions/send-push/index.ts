// Sends push notifications through the Expo Push API for Lua's social events:
//   - friend_request:        New friend request
//   - friend_accepted:       Request or invite accepted ("you have a new friend")
//   - cheer:                 A friend cheered you on
//   - challenge:             Challenge invite / update
//   - shared_streak_warning: Shared streak about to break
//
// Authentication:
//   1. Signed-in app caller: `Authorization: Bearer <user JWT>`. Every event is
//      verified against the database (friendship/request state, blocks, dedupe
//      and rate limits) so callers cannot spoof notifications to strangers.
//   2. Server / cron caller (e.g. scheduled shared-streak warnings):
//      `x-push-secret: <PUSH_WEBHOOK_SECRET>` (optional Edge Function secret).
//
// Optional Edge Function secrets:
//   - EXPO_ACCESS_TOKEN:    Expo push security token (if enabled in Expo dashboard).
//   - PUSH_WEBHOOK_SECRET:  Shared secret for server/cron callers.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const SOCIAL_CHANNEL_ID = "social";
const MAX_CHUNKS = 100;
/** How recently an acceptance must have happened for a client to trigger its push. */
const ACCEPT_WINDOW_MS = 10 * 60 * 1000;
/** Max cheers or challenges a single sender can push per hour. */
const HOURLY_SOCIAL_LIMIT = 20;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-push-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type PushKind =
  | "friend_request"
  | "friend_accepted"
  | "cheer"
  | "challenge"
  | "shared_streak_warning"
  | "shared_streak_freeze"
  | "pin_reaction"
  | "coop_invite"
  | "coop_bonus";

type PinReaction = "heart" | "fire" | "clap";
type ChallengeEvent = "invited" | "accepted" | "completed" | "won";
type CoopEvent = "invited" | "accepted";

type SettingColumn =
  | "friend_requests"
  | "friend_accepted"
  | "cheers"
  | "challenges"
  | "shared_streaks"
  | "coop_goals";

const SETTING_COLUMN: Record<PushKind, SettingColumn> = {
  friend_request: "friend_requests",
  friend_accepted: "friend_accepted",
  cheer: "cheers",
  challenge: "challenges",
  shared_streak_warning: "shared_streaks",
  shared_streak_freeze: "shared_streaks",
  pin_reaction: "cheers",
  coop_invite: "coop_goals",
  coop_bonus: "coop_goals",
};

const REACTION_GLYPH: Record<PinReaction, string> = {
  heart: "❤️",
  fire: "🔥",
  clap: "👏",
};

const VALID_KINDS = new Set<string>(Object.keys(SETTING_COLUMN));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function cleanText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().replace(/\s+/g, " ");
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

function normalizeFriendCode(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  const body = cleaned.length === 9 && cleaned.startsWith("LUA") ? cleaned.slice(3) : cleaned;
  return `LUA-${body}`;
}

function baseLang(locale: string | null | undefined): string {
  return (locale ?? "en").toLowerCase().split(/[-_]/)[0] || "en";
}

// ─── Localized copy (matches Lua's 10 supported app languages) ───────────────

type CopyInput = {
  kind: PushKind;
  senderName: string;
  message?: string;
  challengeName?: string;
  challengeEvent?: ChallengeEvent;
  streakDays?: number;
  reaction?: PinReaction;
  placeName?: string;
  goalTitle?: string;
  coopEvent?: CoopEvent;
  walkTogether?: boolean;
  bonusXp?: number;
};

type CopyBundle = {
  friendRequestTitle: string;
  friendRequestBody: (name: string) => string;
  friendAcceptedTitle: string;
  friendAcceptedBody: (name: string) => string;
  cheerTitle: (name: string) => string;
  cheerFallbackBody: string;
  challengeInvitedTitle: string;
  challengeUpdateTitle: string;
  challengeInvitedBody: (name: string, challenge?: string) => string;
  challengeAcceptedBody: (name: string, challenge?: string) => string;
  challengeCompletedBody: (name: string, challenge?: string) => string;
  challengeWonBody: (name: string, challenge?: string) => string;
  streakTitle: string;
  streakBody: (name: string, days?: number) => string;
  streakFreezeTitle: string;
  streakFreezeBody: (name: string) => string;
  pinReactionTitle: (name: string) => string;
  pinReactionBody: (name: string, glyph: string, place?: string) => string;
  coopInvitedTitle: string;
  coopInvitedBody: (name: string, title?: string, place?: string) => string;
  coopAcceptedTitle: string;
  coopAcceptedBody: (name: string, place?: string) => string;
  coopGoalBonusTitle: string;
  coopGoalBonusBody: (name: string, place?: string, xp?: number) => string;
  walkTogetherTitle: string;
  walkTogetherBody: (name: string, place?: string, xp?: number) => string;
};

const COPY: Record<string, CopyBundle> = {
  en: {
    friendRequestTitle: "New friend request",
    friendRequestBody: (n) => `${n} wants to be friends on Lua.`,
    friendAcceptedTitle: "You have a new friend!",
    friendAcceptedBody: (n) => `${n} accepted your friend request.`,
    cheerTitle: (n) => `${n} cheered you on!`,
    cheerFallbackBody: "Keep up the great walking!",
    challengeInvitedTitle: "New challenge!",
    challengeUpdateTitle: "Challenge update",
    challengeInvitedBody: (n, c) => (c ? `${n} challenged you to ${c}.` : `${n} sent you a challenge!`),
    challengeAcceptedBody: (n, c) => (c ? `${n} accepted your ${c} challenge.` : `${n} accepted your challenge.`),
    challengeCompletedBody: (n, c) => (c ? `${n} finished ${c}!` : `${n} finished your challenge!`),
    challengeWonBody: (n, c) => (c ? `${n} won the ${c} challenge!` : `${n} won your challenge!`),
    streakTitle: "Shared streak about to break!",
    streakBody: (n, d) =>
      d && d > 0
        ? `Finish a goal today to keep your ${d}-day streak with ${n} alive.`
        : `Finish a goal today to keep your shared streak with ${n} alive.`,
    streakFreezeTitle: "Shared streak saved",
    streakFreezeBody: (n) => `Saved by ${n}'s freeze`,
    pinReactionTitle: (n) => `${n} reacted to your arrival`,
    pinReactionBody: (n, g, p) => (p ? `${n} sent ${g} at ${p}.` : `${n} sent ${g} on your arrival.`),
    coopInvitedTitle: "Co-op goal invite!",
    coopInvitedBody: (n, t, p) =>
      t && p ? `${n} invited you to "${t}" at ${p}.` : p ? `${n} invited you to go to ${p} together.` : `${n} invited you to a co-op goal!`,
    coopAcceptedTitle: "Co-op goal joined!",
    coopAcceptedBody: (n, p) => (p ? `${n} joined your goal at ${p}!` : `${n} accepted your co-op goal invite!`),
    coopGoalBonusTitle: "Co-op goal bonus!",
    coopGoalBonusBody: (n, p, xp) =>
      p
        ? `${n} also reached ${p} today! Open Lua for +${xp ?? 50} XP.`
        : `${n} reached the same place today! Open Lua for +${xp ?? 50} XP.`,
    walkTogetherTitle: "Walk-together bonus!",
    walkTogetherBody: (n, p, xp) =>
      p
        ? `You and ${n} arrived at ${p} together! Open Lua for +${xp ?? 85} XP.`
        : `You and ${n} walked together! Open Lua for +${xp ?? 85} XP.`,
  },
  es: {
    friendRequestTitle: "Nueva solicitud de amistad",
    friendRequestBody: (n) => `${n} quiere ser tu amigo en Lua.`,
    friendAcceptedTitle: "¡Tienes un nuevo amigo!",
    friendAcceptedBody: (n) => `${n} aceptó tu solicitud de amistad.`,
    cheerTitle: (n) => `¡${n} te envió ánimos!`,
    cheerFallbackBody: "¡Sigue caminando así!",
    challengeInvitedTitle: "¡Nuevo desafío!",
    challengeUpdateTitle: "Actualización del desafío",
    challengeInvitedBody: (n, c) => (c ? `${n} te desafió a ${c}.` : `¡${n} te envió un desafío!`),
    challengeAcceptedBody: (n, c) => (c ? `${n} aceptó tu desafío de ${c}.` : `${n} aceptó tu desafío.`),
    challengeCompletedBody: (n, c) => (c ? `¡${n} completó ${c}!` : `¡${n} completó tu desafío!`),
    challengeWonBody: (n, c) => (c ? `¡${n} ganó el desafío de ${c}!` : `¡${n} ganó tu desafío!`),
    streakTitle: "¡Tu racha compartida está por romperse!",
    streakBody: (n, d) =>
      d && d > 0
        ? `Completa una meta hoy para mantener tu racha de ${d} días con ${n}.`
        : `Completa una meta hoy para mantener tu racha compartida con ${n}.`,
    streakFreezeTitle: "Racha compartida salvada",
    streakFreezeBody: (n) => `Salvada por el protector de ${n}`,
    pinReactionTitle: (n) => `${n} reaccionó a tu llegada`,
    pinReactionBody: (n, g, p) => (p ? `${n} envió ${g} en ${p}.` : `${n} envió ${g} a tu llegada.`),
    coopInvitedTitle: "¡Invitación a meta cooperativa!",
    coopInvitedBody: (n, t, p) =>
      t && p ? `${n} te invitó a "${t}" en ${p}.` : p ? `${n} te invitó a ir juntos a ${p}.` : `¡${n} te invitó a una meta juntos!`,
    coopAcceptedTitle: "¡Meta cooperativa aceptada!",
    coopAcceptedBody: (n, p) => (p ? `¡${n} se unió a tu meta en ${p}!` : `¡${n} aceptó tu invitación cooperativa!`),
    coopGoalBonusTitle: "¡Bono de meta cooperativa!",
    coopGoalBonusBody: (n, p, xp) =>
      p
        ? `¡${n} también llegó a ${p} hoy! Abre Lua para +${xp ?? 50} XP.`
        : `¡${n} llegó al mismo lugar hoy! Abre Lua para +${xp ?? 50} XP.`,
    walkTogetherTitle: "¡Bono por caminar juntos!",
    walkTogetherBody: (n, p, xp) =>
      p
        ? `¡Tú y ${n} llegaron juntos a ${p}! Abre Lua para +${xp ?? 85} XP.`
        : `¡Caminaste junto a ${n}! Abre Lua para +${xp ?? 85} XP.`,
  },
  fr: {
    friendRequestTitle: "Nouvelle demande d'ami",
    friendRequestBody: (n) => `${n} veut devenir ton ami sur Lua.`,
    friendAcceptedTitle: "Tu as un nouvel ami !",
    friendAcceptedBody: (n) => `${n} a accepté ta demande d'ami.`,
    cheerTitle: (n) => `${n} t'encourage !`,
    cheerFallbackBody: "Continue comme ça !",
    challengeInvitedTitle: "Nouveau défi !",
    challengeUpdateTitle: "Mise à jour du défi",
    challengeInvitedBody: (n, c) => (c ? `${n} te défie sur ${c}.` : `${n} t'a envoyé un défi !`),
    challengeAcceptedBody: (n, c) => (c ? `${n} a accepté ton défi ${c}.` : `${n} a accepté ton défi.`),
    challengeCompletedBody: (n, c) => (c ? `${n} a terminé ${c} !` : `${n} a terminé votre défi !`),
    challengeWonBody: (n, c) => (c ? `${n} a remporté le défi ${c} !` : `${n} a remporté votre défi !`),
    streakTitle: "Ta série partagée va bientôt se briser !",
    streakBody: (n, d) =>
      d && d > 0
        ? `Termine un objectif aujourd'hui pour garder votre série de ${d} jours avec ${n}.`
        : `Termine un objectif aujourd'hui pour garder votre série partagée avec ${n}.`,
    streakFreezeTitle: "Série partagée sauvée",
    streakFreezeBody: (n) => `Sauvée par le gel de ${n}`,
    pinReactionTitle: (n) => `${n} a réagi à ton arrivée`,
    pinReactionBody: (n, g, p) => (p ? `${n} a envoyé ${g} à ${p}.` : `${n} a envoyé ${g} sur ton arrivée.`),
    coopInvitedTitle: "Invitation à un objectif coop !",
    coopInvitedBody: (n, t, p) =>
      t && p ? `${n} t'invite à « ${t} » à ${p}.` : p ? `${n} t'invite à aller à ${p} ensemble.` : `${n} t'invite à un objectif coop !`,
    coopAcceptedTitle: "Objectif coop rejoint !",
    coopAcceptedBody: (n, p) => (p ? `${n} a rejoint ton objectif à ${p} !` : `${n} a accepté ton invitation coop !`),
    coopGoalBonusTitle: "Bonus d'objectif coop !",
    coopGoalBonusBody: (n, p, xp) =>
      p
        ? `${n} a aussi atteint ${p} aujourd'hui ! Ouvre Lua pour +${xp ?? 50} XP.`
        : `${n} a atteint le même lieu aujourd'hui ! Ouvre Lua pour +${xp ?? 50} XP.`,
    walkTogetherTitle: "Bonus marche ensemble !",
    walkTogetherBody: (n, p, xp) =>
      p
        ? `Toi et ${n} êtes arrivés ensemble à ${p} ! Ouvre Lua pour +${xp ?? 85} XP.`
        : `Toi et ${n} avez marché ensemble ! Ouvre Lua pour +${xp ?? 85} XP.`,
  },
  de: {
    friendRequestTitle: "Neue Freundschaftsanfrage",
    friendRequestBody: (n) => `${n} möchte auf Lua mit dir befreundet sein.`,
    friendAcceptedTitle: "Du hast einen neuen Freund!",
    friendAcceptedBody: (n) => `${n} hat deine Freundschaftsanfrage angenommen.`,
    cheerTitle: (n) => `${n} feuert dich an!`,
    cheerFallbackBody: "Weiter so!",
    challengeInvitedTitle: "Neue Challenge!",
    challengeUpdateTitle: "Challenge-Update",
    challengeInvitedBody: (n, c) => (c ? `${n} fordert dich zu ${c} heraus.` : `${n} hat dir eine Challenge geschickt!`),
    challengeAcceptedBody: (n, c) => (c ? `${n} hat deine ${c}-Challenge angenommen.` : `${n} hat deine Challenge angenommen.`),
    challengeCompletedBody: (n, c) => (c ? `${n} hat ${c} abgeschlossen!` : `${n} hat eure Challenge abgeschlossen!`),
    challengeWonBody: (n, c) => (c ? `${n} hat die ${c}-Challenge gewonnen!` : `${n} hat eure Challenge gewonnen!`),
    streakTitle: "Gemeinsame Serie droht zu reißen!",
    streakBody: (n, d) =>
      d && d > 0
        ? `Schließe heute ein Ziel ab, um eure ${d}-Tage-Serie mit ${n} zu retten.`
        : `Schließe heute ein Ziel ab, um eure gemeinsame Serie mit ${n} zu retten.`,
    streakFreezeTitle: "Gemeinsame Serie gerettet",
    streakFreezeBody: (n) => `Gerettet durch ${n}s Schutz`,
    pinReactionTitle: (n) => `${n} hat auf deine Ankunft reagiert`,
    pinReactionBody: (n, g, p) => (p ? `${n} hat ${g} bei ${p} gesendet.` : `${n} hat ${g} auf deine Ankunft gesendet.`),
    coopInvitedTitle: "Koop-Ziel-Einladung!",
    coopInvitedBody: (n, t, p) =>
      t && p ? `${n} lädt dich zu „${t}“ bei ${p} ein.` : p ? `${n} möchte mit dir zu ${p} gehen.` : `${n} hat dich zu einem Koop-Ziel eingeladen!`,
    coopAcceptedTitle: "Koop-Ziel angenommen!",
    coopAcceptedBody: (n, p) => (p ? `${n} macht bei deinem Ziel bei ${p} mit!` : `${n} hat deine Koop-Einladung angenommen!`),
    coopGoalBonusTitle: "Koop-Ziel-Bonus!",
    coopGoalBonusBody: (n, p, xp) =>
      p
        ? `${n} hat heute auch ${p} erreicht! Öffne Lua für +${xp ?? 50} XP.`
        : `${n} hat heute denselben Ort erreicht! Öffne Lua für +${xp ?? 50} XP.`,
    walkTogetherTitle: "Zusammen-gehen-Bonus!",
    walkTogetherBody: (n, p, xp) =>
      p
        ? `Du und ${n} seid gemeinsam bei ${p} angekommen! Öffne Lua für +${xp ?? 85} XP.`
        : `Du und ${n} seid zusammen gegangen! Öffne Lua für +${xp ?? 85} XP.`,
  },
  it: {
    friendRequestTitle: "Nuova richiesta di amicizia",
    friendRequestBody: (n) => `${n} vuole diventare tuo amico su Lua.`,
    friendAcceptedTitle: "Hai un nuovo amico!",
    friendAcceptedBody: (n) => `${n} ha accettato la tua richiesta di amicizia.`,
    cheerTitle: (n) => `${n} fa il tifo per te!`,
    cheerFallbackBody: "Continua così!",
    challengeInvitedTitle: "Nuova sfida!",
    challengeUpdateTitle: "Aggiornamento sfida",
    challengeInvitedBody: (n, c) => (c ? `${n} ti ha sfidato a ${c}.` : `${n} ti ha inviato una sfida!`),
    challengeAcceptedBody: (n, c) => (c ? `${n} ha accettato la tua sfida ${c}.` : `${n} ha accettato la tua sfida.`),
    challengeCompletedBody: (n, c) => (c ? `${n} ha completato ${c}!` : `${n} ha completato la sfida!`),
    challengeWonBody: (n, c) => (c ? `${n} ha vinto la sfida ${c}!` : `${n} ha vinto la sfida!`),
    streakTitle: "La serie condivisa sta per interrompersi!",
    streakBody: (n, d) =>
      d && d > 0
        ? `Completa un obiettivo oggi per mantenere viva la serie di ${d} giorni con ${n}.`
        : `Completa un obiettivo oggi per mantenere viva la serie condivisa con ${n}.`,
    streakFreezeTitle: "Serie condivisa salvata",
    streakFreezeBody: (n) => `Salvata dal congelamento di ${n}`,
    pinReactionTitle: (n) => `${n} ha reagito al tuo arrivo`,
    pinReactionBody: (n, g, p) => (p ? `${n} ha inviato ${g} a ${p}.` : `${n} ha inviato ${g} al tuo arrivo.`),
    coopInvitedTitle: "Invito a obiettivo co-op!",
    coopInvitedBody: (n, t, p) =>
      t && p ? `${n} ti ha invitato a "${t}" a ${p}.` : p ? `${n} ti ha invitato ad andare insieme a ${p}.` : `${n} ti ha invitato a un obiettivo co-op!`,
    coopAcceptedTitle: "Obiettivo co-op accettato!",
    coopAcceptedBody: (n, p) => (p ? `${n} si è unito al tuo obiettivo a ${p}!` : `${n} ha accettato il tuo invito co-op!`),
    coopGoalBonusTitle: "Bonus obiettivo co-op!",
    coopGoalBonusBody: (n, p, xp) =>
      p
        ? `Anche ${n} ha raggiunto ${p} oggi! Apri Lua per +${xp ?? 50} XP.`
        : `${n} ha raggiunto lo stesso posto oggi! Apri Lua per +${xp ?? 50} XP.`,
    walkTogetherTitle: "Bonus camminata insieme!",
    walkTogetherBody: (n, p, xp) =>
      p
        ? `Tu e ${n} siete arrivati insieme a ${p}! Apri Lua per +${xp ?? 85} XP.`
        : `Tu e ${n} avete camminato insieme! Apri Lua per +${xp ?? 85} XP.`,
  },
  pt: {
    friendRequestTitle: "Novo pedido de amizade",
    friendRequestBody: (n) => `${n} quer ser seu amigo no Lua.`,
    friendAcceptedTitle: "Você tem um novo amigo!",
    friendAcceptedBody: (n) => `${n} aceitou seu pedido de amizade.`,
    cheerTitle: (n) => `${n} mandou incentivo!`,
    cheerFallbackBody: "Continue caminhando assim!",
    challengeInvitedTitle: "Novo desafio!",
    challengeUpdateTitle: "Atualização do desafio",
    challengeInvitedBody: (n, c) => (c ? `${n} desafiou você para ${c}.` : `${n} enviou um desafio!`),
    challengeAcceptedBody: (n, c) => (c ? `${n} aceitou seu desafio ${c}.` : `${n} aceitou seu desafio.`),
    challengeCompletedBody: (n, c) => (c ? `${n} concluiu ${c}!` : `${n} concluiu o desafio!`),
    challengeWonBody: (n, c) => (c ? `${n} venceu o desafio ${c}!` : `${n} venceu o desafio!`),
    streakTitle: "Sequência compartilhada quase acabando!",
    streakBody: (n, d) =>
      d && d > 0
        ? `Conclua uma meta hoje para manter sua sequência de ${d} dias com ${n}.`
        : `Conclua uma meta hoje para manter sua sequência compartilhada com ${n}.`,
    streakFreezeTitle: "Sequência compartilhada salva",
    streakFreezeBody: (n) => `Salva pela proteção de ${n}`,
    pinReactionTitle: (n) => `${n} reagiu à sua chegada`,
    pinReactionBody: (n, g, p) => (p ? `${n} enviou ${g} em ${p}.` : `${n} enviou ${g} na sua chegada.`),
    coopInvitedTitle: "Convite de meta co-op!",
    coopInvitedBody: (n, t, p) =>
      t && p ? `${n} convidou você para "${t}" em ${p}.` : p ? `${n} convidou você para ir juntos a ${p}.` : `${n} convidou você para uma meta co-op!`,
    coopAcceptedTitle: "Meta co-op aceita!",
    coopAcceptedBody: (n, p) => (p ? `${n} entrou na sua meta em ${p}!` : `${n} aceitou seu convite co-op!`),
    coopGoalBonusTitle: "Bônus de meta co-op!",
    coopGoalBonusBody: (n, p, xp) =>
      p
        ? `${n} também chegou a ${p} hoje! Abra o Lua para +${xp ?? 50} XP.`
        : `${n} chegou ao mesmo lugar hoje! Abra o Lua para +${xp ?? 50} XP.`,
    walkTogetherTitle: "Bônus caminhando juntos!",
    walkTogetherBody: (n, p, xp) =>
      p
        ? `Você e ${n} chegaram juntos a ${p}! Abra o Lua para +${xp ?? 85} XP.`
        : `Você e ${n} caminharam juntos! Abra o Lua para +${xp ?? 85} XP.`,
  },
  hi: {
    friendRequestTitle: "नया फ्रेंड रिक्वेस्ट",
    friendRequestBody: (n) => `${n} Lua पर आपसे दोस्ती करना चाहते हैं।`,
    friendAcceptedTitle: "आपका एक नया दोस्त है!",
    friendAcceptedBody: (n) => `${n} ने आपका फ्रेंड रिक्वेस्ट स्वीकार कर लिया।`,
    cheerTitle: (n) => `${n} ने आपका हौसला बढ़ाया!`,
    cheerFallbackBody: "ऐसे ही चलते रहो!",
    challengeInvitedTitle: "नई चुनौती!",
    challengeUpdateTitle: "चुनौती अपडेट",
    challengeInvitedBody: (n, c) => (c ? `${n} ने आपको ${c} की चुनौती दी है।` : `${n} ने आपको एक चुनौती भेजी है!`),
    challengeAcceptedBody: (n, c) => (c ? `${n} ने आपकी ${c} चुनौती स्वीकार की।` : `${n} ने आपकी चुनौती स्वीकार की।`),
    challengeCompletedBody: (n, c) => (c ? `${n} ने ${c} पूरा किया!` : `${n} ने चुनौती पूरी की!`),
    challengeWonBody: (n, c) => (c ? `${n} ने ${c} चुनौती जीती!` : `${n} ने चुनौती जीती!`),
    streakTitle: "शेयर्ड स्ट्रीक टूटने वाली है!",
    streakBody: (n, d) =>
      d && d > 0
        ? `${n} के साथ अपनी ${d}-दिन की स्ट्रीक बचाए रखने के लिए आज एक लक्ष्य पूरा करें।`
        : `${n} के साथ अपनी शेयर्ड स्ट्रीक बचाए रखने के लिए आज एक लक्ष्य पूरा करें।`,
    streakFreezeTitle: "शेयर्ड स्ट्रीक बच गई",
    streakFreezeBody: (n) => `${n} के फ़्रीज़ से बची`,
    pinReactionTitle: (n) => `${n} ने आपके आगमन पर रिएक्ट किया`,
    pinReactionBody: (n, g, p) => (p ? `${n} ने ${p} पर ${g} भेजा।` : `${n} ने आपके आगमन पर ${g} भेजा।`),
    coopInvitedTitle: "को-ऑप लक्ष्य निमंत्रण!",
    coopInvitedBody: (n, t, p) =>
      t && p ? `${n} ने आपको ${p} पर "${t}" के लिए बुलाया है।` : p ? `${n} ने आपको साथ में ${p} जाने का न्योता दिया।` : `${n} ने आपको को-ऑप लक्ष्य पर बुलाया है!`,
    coopAcceptedTitle: "को-ऑप लक्ष्य स्वीकार!",
    coopAcceptedBody: (n, p) => (p ? `${n} ${p} पर आपके लक्ष्य में शामिल हुए!` : `${n} ने आपका को-ऑप निमंत्रण स्वीकार किया!`),
    coopGoalBonusTitle: "को-ऑप लक्ष्य बोनस!",
    coopGoalBonusBody: (n, p, xp) =>
      p
        ? `${n} भी आज ${p} पहुंचे! +${xp ?? 50} XP के लिए Lua खोलें।`
        : `${n} आज उसी जगह पहुंचे! +${xp ?? 50} XP के लिए Lua खोलें।`,
    walkTogetherTitle: "साथ चलने का बोनस!",
    walkTogetherBody: (n, p, xp) =>
      p
        ? `आप और ${n} एक साथ ${p} पहुंचे! +${xp ?? 85} XP के लिए Lua खोलें।`
        : `आप और ${n} साथ चले! +${xp ?? 85} XP के लिए Lua खोलें।`,
  },
  ja: {
    friendRequestTitle: "新しいフレンド申請",
    friendRequestBody: (n) => `${n}さんからLuaのフレンド申請が届きました。`,
    friendAcceptedTitle: "新しいフレンドができました！",
    friendAcceptedBody: (n) => `${n}さんがフレンド申請を承認しました。`,
    cheerTitle: (n) => `${n}さんが応援しています！`,
    cheerFallbackBody: "その調子で歩きましょう！",
    challengeInvitedTitle: "新しいチャレンジ！",
    challengeUpdateTitle: "チャレンジの更新",
    challengeInvitedBody: (n, c) => (c ? `${n}さんから「${c}」のチャレンジが届きました。` : `${n}さんからチャレンジが届きました！`),
    challengeAcceptedBody: (n, c) => (c ? `${n}さんが「${c}」のチャレンジを受け入れました。` : `${n}さんがチャレンジを受け入れました。`),
    challengeCompletedBody: (n, c) => (c ? `${n}さんが「${c}」を達成しました！` : `${n}さんがチャレンジを達成しました！`),
    challengeWonBody: (n, c) => (c ? `${n}さんが「${c}」チャレンジで勝利しました！` : `${n}さんがチャレンジで勝利しました！`),
    streakTitle: "共有ストリークが途切れそうです！",
    streakBody: (n, d) =>
      d && d > 0
        ? `${n}さんとの${d}日連続記録を守るため、今日の目標を達成しましょう。`
        : `${n}さんとの共有ストリークを守るため、今日の目標を達成しましょう。`,
    streakFreezeTitle: "共有ストリークを守りました",
    streakFreezeBody: (n) => `${n}さんのフリーズで保護されました`,
    pinReactionTitle: (n) => `${n}さんが到着にリアクションしました`,
    pinReactionBody: (n, g, p) => (p ? `${n}さんが${p}に${g}を送りました。` : `${n}さんがあなたの到着に${g}を送りました。`),
    coopInvitedTitle: "協力目標の招待！",
    coopInvitedBody: (n, t, p) =>
      t && p ? `${n}さんから${p}での「${t}」に招待されました。` : p ? `${n}さんが一緒に${p}へ行く招待を送りました。` : `${n}さんから協力目標の招待が届きました！`,
    coopAcceptedTitle: "協力目標に参加！",
    coopAcceptedBody: (n, p) => (p ? `${n}さんが${p}の目標に参加しました！` : `${n}さんが協力目標の招待を承諾しました！`),
    coopGoalBonusTitle: "協力目標ボーナス！",
    coopGoalBonusBody: (n, p, xp) =>
      p
        ? `${n}さんも今日${p}に到着しました！Luaを開いて+${xp ?? 50} XPを受け取ろう。`
        : `${n}さんも同じ場所に到着しました！Luaを開いて+${xp ?? 50} XPを受け取ろう。`,
    walkTogetherTitle: "一緒に歩いたボーナス！",
    walkTogetherBody: (n, p, xp) =>
      p
        ? `${n}さんと一緒に${p}へ到着しました！Luaを開いて+${xp ?? 85} XPを受け取ろう。`
        : `${n}さんと一緒に歩きました！Luaを開いて+${xp ?? 85} XPを受け取ろう。`,
  },
  ko: {
    friendRequestTitle: "새 친구 요청",
    friendRequestBody: (n) => `${n}님이 Lua에서 친구 요청을 보냈어요.`,
    friendAcceptedTitle: "새 친구가 생겼어요!",
    friendAcceptedBody: (n) => `${n}님이 친구 요청을 수락했어요.`,
    cheerTitle: (n) => `${n}님이 응원했어요!`,
    cheerFallbackBody: "오늘도 힘내서 걸어봐요!",
    challengeInvitedTitle: "새로운 챌린지!",
    challengeUpdateTitle: "챌린지 알림",
    challengeInvitedBody: (n, c) => (c ? `${n}님이 ${c} 챌린지에 초대했어요.` : `${n}님이 챌린지를 보냈어요!`),
    challengeAcceptedBody: (n, c) => (c ? `${n}님이 ${c} 챌린지를 수락했어요.` : `${n}님이 챌린지를 수락했어요.`),
    challengeCompletedBody: (n, c) => (c ? `${n}님이 ${c} 챌린지를 완료했어요!` : `${n}님이 챌린지를 완료했어요!`),
    challengeWonBody: (n, c) => (c ? `${n}님이 ${c} 챌린지에서 우승했어요!` : `${n}님이 챌린지에서 우승했어요!`),
    streakTitle: "함께하는 스트릭이 끊길 위기예요!",
    streakBody: (n, d) =>
      d && d > 0
        ? `${n}님과의 ${d}일 스트릭을 이어가려면 오늘 목표를 완료하세요.`
        : `${n}님과의 공유 스트릭을 이어가려면 오늘 목표를 완료하세요.`,
    streakFreezeTitle: "공유 스트릭이 보호되었어요",
    streakFreezeBody: (n) => `${n}님의 프리즈로 지켜졌어요`,
    pinReactionTitle: (n) => `${n}님이 도착에 반응했어요`,
    pinReactionBody: (n, g, p) => (p ? `${n}님이 ${p}에 ${g}을 보냈어요.` : `${n}님이 도착에 ${g}을 보냈어요.`),
    coopInvitedTitle: "협동 목표 초대!",
    coopInvitedBody: (n, t, p) =>
      t && p ? `${n}님이 ${p}의 "${t}" 목표에 초대했어요.` : p ? `${n}님이 함께 ${p}에 가자고 초대했어요.` : `${n}님이 협동 목표에 초대했어요!`,
    coopAcceptedTitle: "협동 목표 수락!",
    coopAcceptedBody: (n, p) => (p ? `${n}님이 ${p} 목표에 함께 참여했어요!` : `${n}님이 협동 목표 초대를 수락했어요!`),
    coopGoalBonusTitle: "협동 목표 보너스!",
    coopGoalBonusBody: (n, p, xp) =>
      p
        ? `${n}님도 오늘 ${p}에 도착했어요! Lua를 열어 +${xp ?? 50} XP를 받으세요.`
        : `${n}님도 같은 장소에 도착했어요! Lua를 열어 +${xp ?? 50} XP를 받으세요.`,
    walkTogetherTitle: "함께 걷기 보너스!",
    walkTogetherBody: (n, p, xp) =>
      p
        ? `${n}님과 함께 ${p}에 도착했어요! Lua를 열어 +${xp ?? 85} XP를 받으세요.`
        : `${n}님과 함께 걸었어요! Lua를 열어 +${xp ?? 85} XP를 받으세요.`,
  },
  zh: {
    friendRequestTitle: "新的好友请求",
    friendRequestBody: (n) => `${n}想在Lua上加你为好友。`,
    friendAcceptedTitle: "你有了一位新好友！",
    friendAcceptedBody: (n) => `${n}接受了你的好友请求。`,
    cheerTitle: (n) => `${n}为你加油打气！`,
    cheerFallbackBody: "继续保持好步调！",
    challengeInvitedTitle: "新挑战！",
    challengeUpdateTitle: "挑战动态",
    challengeInvitedBody: (n, c) => (c ? `${n}向你发起了「${c}」挑战。` : `${n}向你发起了挑战！`),
    challengeAcceptedBody: (n, c) => (c ? `${n}接受了你的「${c}」挑战。` : `${n}接受了你的挑战。`),
    challengeCompletedBody: (n, c) => (c ? `${n}完成了「${c}」挑战！` : `${n}完成了挑战！`),
    challengeWonBody: (n, c) => (c ? `${n}赢得了「${c}」挑战！` : `${n}赢得了挑战！`),
    streakTitle: "共同连胜即将中断！",
    streakBody: (n, d) =>
      d && d > 0
        ? `今天完成一个目标，保住你和${n}的${d}天共同连胜。`
        : `今天完成一个目标，保住你和${n}的共同连胜。`,
    streakFreezeTitle: "共同连胜已保住",
    streakFreezeBody: (n) => `由 ${n} 的冻结卡保住`,
    pinReactionTitle: (n) => `${n}对你的到达做出了回应`,
    pinReactionBody: (n, g, p) => (p ? `${n}在${p}送上了${g}。` : `${n}对你的到达送上了${g}。`),
    coopInvitedTitle: "协作目标邀请！",
    coopInvitedBody: (n, t, p) =>
      t && p ? `${n}邀请你一起前往${p}完成「${t}」。` : p ? `${n}邀请你一起去${p}。` : `${n}邀请你加入一个协作目标！`,
    coopAcceptedTitle: "协作目标已加入！",
    coopAcceptedBody: (n, p) => (p ? `${n}加入了你在${p}的目标！` : `${n}接受了你的协作目标邀请！`),
    coopGoalBonusTitle: "协作目标奖励！",
    coopGoalBonusBody: (n, p, xp) =>
      p
        ? `${n}今天也到达了${p}！打开Lua领取 +${xp ?? 50} XP。`
        : `${n}今天也到达了同一地点！打开Lua领取 +${xp ?? 50} XP。`,
    walkTogetherTitle: "同行奖励！",
    walkTogetherBody: (n, p, xp) =>
      p
        ? `你和${n}一起到达了${p}！打开Lua领取 +${xp ?? 85} XP。`
        : `你和${n}结伴同行了！打开Lua领取 +${xp ?? 85} XP。`,
  },
};

function renderCopy(locale: string, input: CopyInput): { title: string; body: string; route: string } {
  const c = COPY[baseLang(locale)] ?? COPY.en;
  switch (input.kind) {
    case "friend_request":
      return {
        title: c.friendRequestTitle,
        body: c.friendRequestBody(input.senderName),
        route: "/friends",
      };
    case "friend_accepted":
      return {
        title: c.friendAcceptedTitle,
        body: c.friendAcceptedBody(input.senderName),
        route: "/friends",
      };
    case "cheer":
      return {
        title: c.cheerTitle(input.senderName),
        body: input.message || c.cheerFallbackBody,
        route: "/friends",
      };
    case "challenge": {
      const event = input.challengeEvent ?? "invited";
      const title = event === "invited" ? c.challengeInvitedTitle : c.challengeUpdateTitle;
      const body =
        event === "accepted"
          ? c.challengeAcceptedBody(input.senderName, input.challengeName)
          : event === "completed"
            ? c.challengeCompletedBody(input.senderName, input.challengeName)
            : event === "won"
              ? c.challengeWonBody(input.senderName, input.challengeName)
              : c.challengeInvitedBody(input.senderName, input.challengeName);
      return { title, body, route: "/friends" };
    }
    case "shared_streak_warning":
      return {
        title: c.streakTitle,
        body: c.streakBody(input.senderName, input.streakDays),
        route: "/(tabs)/schedule",
      };
    case "shared_streak_freeze":
      return {
        title: c.streakFreezeTitle,
        body: c.streakFreezeBody(input.senderName),
        route: "/friends",
      };
    case "pin_reaction": {
      const glyph = REACTION_GLYPH[input.reaction ?? "heart"];
      return {
        title: c.pinReactionTitle(input.senderName),
        body: c.pinReactionBody(input.senderName, glyph, input.placeName),
        route: "/(tabs)/schedule",
      };
    }
    case "coop_invite": {
      const event = input.coopEvent ?? "invited";
      if (event === "accepted") {
        return {
          title: c.coopAcceptedTitle,
          body: c.coopAcceptedBody(input.senderName, input.placeName),
          route: "/(tabs)/schedule",
        };
      }
      return {
        title: c.coopInvitedTitle,
        body: c.coopInvitedBody(input.senderName, input.goalTitle, input.placeName),
        route: "/(tabs)/schedule",
      };
    }
    case "coop_bonus": {
      if (input.walkTogether) {
        return {
          title: c.walkTogetherTitle,
          body: c.walkTogetherBody(input.senderName, input.placeName, input.bonusXp),
          route: "/(tabs)",
        };
      }
      return {
        title: c.coopGoalBonusTitle,
        body: c.coopGoalBonusBody(input.senderName, input.placeName, input.bonusXp),
        route: "/(tabs)",
      };
    }
  }
}

// ─── DB verification & helpers ───────────────────────────────────────────────

async function isBlockedBetween(admin: SupabaseClient, a: string, b: string): Promise<boolean> {
  const { data } = await admin
    .from("blocks")
    .select("blocker")
    .or(`and(blocker.eq.${a},blocked.eq.${b}),and(blocker.eq.${b},blocked.eq.${a})`)
    .limit(1);
  return Array.isArray(data) && data.length > 0;
}

async function verifyFriendship(
  admin: SupabaseClient,
  kind: PushKind,
  senderId: string,
  recipientId: string,
  options: { pinId?: string; coopInviteId?: string; coopEvent?: CoopEvent; walkTogether?: boolean } = {},
): Promise<{ ok: true; dedupeKey?: string } | { ok: false; status: number; error: string }> {
  if (await isBlockedBetween(admin, senderId, recipientId)) {
    return { ok: false, status: 403, error: "blocked" };
  }

  if (kind === "friend_request") {
    const { data } = await admin
      .from("friendships")
      .select("created_at")
      .eq("requester", senderId)
      .eq("addressee", recipientId)
      .eq("status", "pending")
      .maybeSingle();
    if (!data) return { ok: false, status: 403, error: "no_pending_request" };
    return { ok: true, dedupeKey: `friend_request:${senderId}:${recipientId}:${data.created_at}` };
  }

  if (kind === "friend_accepted") {
    const { data } = await admin
      .from("friendships")
      .select("accepted_at")
      .eq("requester", recipientId)
      .eq("addressee", senderId)
      .eq("status", "accepted")
      .maybeSingle();
    if (!data?.accepted_at) return { ok: false, status: 403, error: "not_accepted" };
    const acceptedMs = Date.parse(String(data.accepted_at));
    if (!Number.isFinite(acceptedMs) || Date.now() - acceptedMs > ACCEPT_WINDOW_MS) {
      return { ok: false, status: 403, error: "acceptance_expired" };
    }
    return { ok: true, dedupeKey: `friend_accepted:${senderId}:${recipientId}:${data.accepted_at}` };
  }

  // Cheers, challenges, shared-streak warnings, reactions and co-op require an accepted friendship.
  const { data } = await admin
    .from("friendships")
    .select("status")
    .eq("status", "accepted")
    .or(`and(requester.eq.${senderId},addressee.eq.${recipientId}),and(requester.eq.${recipientId},addressee.eq.${senderId})`)
    .limit(1);
  if (!Array.isArray(data) || data.length === 0) {
    return { ok: false, status: 403, error: "not_friends" };
  }

  if (kind === "shared_streak_warning") {
    const day = new Date().toISOString().slice(0, 10);
    return { ok: true, dedupeKey: `shared_streak_warning:${senderId}:${recipientId}:${day}` };
  }

  if (kind === "shared_streak_freeze") {
    const [a, b] = senderId < recipientId ? [senderId, recipientId] : [recipientId, senderId];
    const { data: streakRow } = await admin
      .from("shared_streaks")
      .select("status, last_freeze_day, last_freeze_sponsor")
      .eq("user_a", a)
      .eq("user_b", b)
      .maybeSingle();
    if (
      !streakRow ||
      streakRow.status !== "active" ||
      streakRow.last_freeze_sponsor !== senderId ||
      !streakRow.last_freeze_day
    ) {
      return { ok: false, status: 403, error: "no_recent_freeze" };
    }
    const freezeMs = Date.parse(`${String(streakRow.last_freeze_day)}T00:00:00Z`);
    if (!Number.isFinite(freezeMs) || Date.now() - freezeMs > 8 * 24 * 60 * 60 * 1000) {
      return { ok: false, status: 403, error: "freeze_expired" };
    }
    return {
      ok: true,
      dedupeKey: `shared_streak_freeze:${senderId}:${recipientId}:${String(streakRow.last_freeze_day)}`,
    };
  }

  if (kind === "pin_reaction") {
    const { pinId } = options;
    if (!pinId || !UUID_RE.test(pinId)) {
      return { ok: false, status: 400, error: "invalid_pin" };
    }
    const { data: pin } = await admin
      .from("arrival_pins")
      .select("id")
      .eq("id", pinId)
      .eq("user_id", recipientId)
      .maybeSingle();
    if (!pin) return { ok: false, status: 403, error: "pin_not_found" };

    const { data: reactionRow } = await admin
      .from("arrival_reactions")
      .select("reaction")
      .eq("pin_id", pinId)
      .eq("user_id", senderId)
      .maybeSingle();
    if (!reactionRow) return { ok: false, status: 403, error: "no_reaction" };

    return { ok: true, dedupeKey: `pin_reaction:${senderId}:${pinId}` };
  }

  if (kind === "coop_invite") {
    const { coopInviteId, coopEvent = "invited" } = options;
    if (!coopInviteId || !UUID_RE.test(coopInviteId)) {
      return { ok: false, status: 400, error: "invalid_invite" };
    }
    const query = admin.from("coop_invites").select("id, status").eq("id", coopInviteId);
    const { data: inv } =
      coopEvent === "accepted"
        ? await query.eq("recipient_id", senderId).eq("sender_id", recipientId).eq("status", "accepted").maybeSingle()
        : await query.eq("sender_id", senderId).eq("recipient_id", recipientId).eq("status", "pending").maybeSingle();
    if (!inv) return { ok: false, status: 403, error: "invite_not_found" };
    return { ok: true, dedupeKey: `coop_invite:${coopEvent}:${coopInviteId}` };
  }

  if (kind === "coop_bonus") {
    const sinceRecent = new Date(Date.now() - ACCEPT_WINDOW_MS).toISOString();
    const { data: bonusRows } = await admin
      .from("coop_bonuses")
      .select("day")
      .eq("recipient_id", recipientId)
      .eq("friend_id", senderId)
      .gte("created_at", sinceRecent)
      .limit(1);
    if (!Array.isArray(bonusRows) || bonusRows.length === 0) {
      return { ok: false, status: 403, error: "no_recent_coop_bonus" };
    }
    const bonusDay = String(bonusRows[0].day ?? new Date().toISOString().slice(0, 10));
    const tag = options.walkTogether ? "walk" : "coop";
    return { ok: true, dedupeKey: `coop_bonus:${senderId}:${recipientId}:${bonusDay}:${tag}` };
  }

  // Rate limit cheers & challenges per sender.
  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await admin
    .from("push_log")
    .select("id", { count: "exact", head: true })
    .eq("sender_id", senderId)
    .eq("kind", kind)
    .gte("created_at", since);
  if ((count ?? 0) >= HOURLY_SOCIAL_LIMIT) {
    return { ok: false, status: 429, error: "rate_limited" };
  }

  return { ok: true };
}

type ExpoMessage = {
  to: string;
  title: string;
  body: string;
  sound: "default";
  channelId: string;
  data: Record<string, unknown>;
};

type ExpoTicket = {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
};

async function sendExpoBatch(messages: ExpoMessage[]): Promise<{ sent: number; staleTokens: string[] }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "Accept-Encoding": "gzip, deflate",
  };
  const accessToken = Deno.env.get("EXPO_ACCESS_TOKEN")?.trim();
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  let sent = 0;
  const staleTokens: string[] = [];

  for (let i = 0; i < messages.length; i += MAX_CHUNKS) {
    const chunk = messages.slice(i, i + MAX_CHUNKS);
    const res = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(chunk),
    });
    if (!res.ok) {
      console.error("expo push error", res.status, await res.text().catch(() => ""));
      continue;
    }
    const payload = (await res.json().catch(() => null)) as { data?: ExpoTicket[] } | null;
    const tickets = Array.isArray(payload?.data) ? payload.data : [];
    tickets.forEach((ticket, idx) => {
      if (ticket.status === "ok") {
        sent++;
      } else if (ticket.details?.error === "DeviceNotRegistered") {
        staleTokens.push(chunk[idx].to);
      } else {
        console.warn("expo ticket error", ticket.message, ticket.details);
      }
    });
  }

  return { sent, staleTokens };
}

// ─── Handler ─────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json({ error: "not_configured" }, 500);

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Authenticate caller: either server secret or signed-in user JWT.
  const webhookSecret = Deno.env.get("PUSH_WEBHOOK_SECRET")?.trim();
  const headerSecret = req.headers.get("x-push-secret")?.trim();
  const isServerCall = Boolean(webhookSecret && headerSecret && headerSecret === webhookSecret);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }

  let senderId: string | null = null;
  if (isServerCall) {
    if (typeof body.senderId === "string" && UUID_RE.test(body.senderId)) {
      senderId = body.senderId;
    }
  } else {
    const bearer = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim();
    if (!bearer) return json({ error: "not_signed_in" }, 401);
    const { data, error } = await admin.auth.getUser(bearer);
    if (error || !data.user) return json({ error: "not_signed_in" }, 401);
    senderId = data.user.id;
  }

  const rawKind = body.kind;
  if (typeof rawKind !== "string" || !VALID_KINDS.has(rawKind)) {
    return json({ error: "invalid_kind" }, 400);
  }
  const kind = rawKind as PushKind;

  // Resolve recipient from recipientId or (for code invites) friendCode.
  let recipientId = typeof body.recipientId === "string" && UUID_RE.test(body.recipientId) ? body.recipientId : null;
  if (!recipientId && kind === "friend_request" && typeof body.friendCode === "string") {
    const normalized = normalizeFriendCode(body.friendCode);
    const { data: codeRow } = await admin
      .from("friend_codes")
      .select("user_id")
      .eq("code", normalized)
      .maybeSingle();
    if (codeRow?.user_id) recipientId = String(codeRow.user_id);
  }

  if (!recipientId) return json({ error: "invalid_recipient" }, 400);
  if (senderId && recipientId === senderId) return json({ error: "cannot_notify_self" }, 400);

  const pinId = typeof body.pinId === "string" && UUID_RE.test(body.pinId) ? body.pinId : undefined;
  const coopInviteId =
    typeof body.coopInviteId === "string" && UUID_RE.test(body.coopInviteId) ? body.coopInviteId : undefined;
  const rawCoopEvent = body.coopEvent;
  const coopEvent: CoopEvent | undefined =
    rawCoopEvent === "invited" || rawCoopEvent === "accepted" ? rawCoopEvent : undefined;
  const walkTogether = body.walkTogether === true;

  let dedupeKey = isServerCall ? cleanText(body.dedupeKey, 160) : undefined;
  if (!isServerCall) {
    if (!senderId) return json({ error: "not_signed_in" }, 401);
    const check = await verifyFriendship(admin, kind, senderId, recipientId, {
      pinId,
      coopInviteId,
      coopEvent,
      walkTogether,
    });
    if (!check.ok) return json({ error: check.error }, check.status);
    dedupeKey = check.dedupeKey;
  } else if (senderId && (await isBlockedBetween(admin, senderId, recipientId))) {
    return json({ sent: 0, skipped: "blocked" }, 200);
  }

  // Respect recipient's notification preferences (missing row defaults to all enabled).
  const settingCol = SETTING_COLUMN[kind];
  const { data: settings } = await admin
    .from("notification_settings")
    .select(`enabled, ${settingCol}`)
    .eq("user_id", recipientId)
    .maybeSingle();

  if (settings && (settings.enabled === false || (settings as Record<string, unknown>)[settingCol] === false)) {
    return json({ sent: 0, skipped: "disabled" }, 200);
  }

  // Look up all registered push tokens for the recipient.
  const { data: tokenRows, error: tokenError } = await admin
    .from("push_tokens")
    .select("token, locale")
    .eq("user_id", recipientId);
  if (tokenError) {
    console.error("push_tokens query failed", tokenError);
    return json({ error: "db_error" }, 500);
  }
  if (!tokenRows || tokenRows.length === 0) {
    return json({ sent: 0, skipped: "no_tokens" }, 200);
  }

  // Record in push_log before sending so a duplicate concurrent request is blocked atomically.
  const { error: logError } = await admin.from("push_log").insert({
    sender_id: senderId,
    recipient_id: recipientId,
    kind,
    dedupe_key: dedupeKey ?? null,
  });
  if (logError) {
    // 23505 = unique_violation on dedupe_key: already sent.
    if (logError.code === "23505") return json({ sent: 0, skipped: "duplicate" }, 200);
    console.error("push_log insert failed", logError);
    return json({ error: "db_error" }, 500);
  }

  // Resolve sender display name for the notification text.
  let senderName = "A friend";
  if (senderId) {
    const { data: profile } = await admin
      .from("profiles")
      .select("display_name, username")
      .eq("id", senderId)
      .maybeSingle();
    if (profile) {
      senderName = cleanText(profile.display_name, 40) || cleanText(profile.username, 30) || senderName;
    }
  } else if (typeof body.senderName === "string") {
    senderName = cleanText(body.senderName, 40) || senderName;
  }

  const rawEvent = body.challengeEvent;
  const challengeEvent: ChallengeEvent | undefined =
    rawEvent === "invited" || rawEvent === "accepted" || rawEvent === "completed" || rawEvent === "won"
      ? rawEvent
      : undefined;
  const streakDays =
    typeof body.streakDays === "number" && Number.isFinite(body.streakDays)
      ? Math.max(0, Math.round(body.streakDays))
      : undefined;

  const rawReaction = body.reaction;
  const reaction: PinReaction | undefined =
    rawReaction === "heart" || rawReaction === "fire" || rawReaction === "clap"
      ? rawReaction
      : undefined;

  const bonusXp =
    typeof body.bonusXp === "number" && Number.isFinite(body.bonusXp)
      ? Math.max(1, Math.min(200, Math.round(body.bonusXp)))
      : undefined;

  const copyInput: CopyInput = {
    kind,
    senderName,
    message: cleanText(body.message, 140),
    challengeName: cleanText(body.challengeName, 60),
    challengeEvent,
    streakDays,
    reaction,
    placeName: cleanText(body.placeName, 80),
    goalTitle: cleanText(body.goalTitle, 80),
    coopEvent,
    walkTogether,
    bonusXp,
  };

  const messages: ExpoMessage[] = tokenRows.map((row) => {
    const { title, body: msgBody, route } = renderCopy(String(row.locale ?? "en"), copyInput);
    return {
      to: String(row.token),
      title,
      body: msgBody,
      sound: "default",
      channelId: SOCIAL_CHANNEL_ID,
      data: {
        kind,
        senderId,
        route,
      },
    };
  });

  const { sent, staleTokens } = await sendExpoBatch(messages);
  if (staleTokens.length > 0) {
    await admin.from("push_tokens").delete().in("token", staleTokens);
  }

  return json({ sent, removedStale: staleTokens.length });
});
