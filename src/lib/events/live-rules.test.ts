import assert from "node:assert/strict";
import {
  eventOver,
  hasOrganizerAccount,
  LIVE_GRACE_MS,
  liveState,
  organizerShareCents,
  parseTz,
  passCovers,
  passOpens,
  PREVIEW_MS,
  previewRemainingMs,
  sameLocalDay,
  splitEqually,
} from "./live-rules";

const now = Date.parse("2027-01-10T19:00:00Z");
const at = (minutes: number) => new Date(now + minutes * 60_000);
const event = { status: "ON_SALE", startsAt: at(0), endsAt: at(120) };

assert.equal(liveState(event, true, now), "LIVE");
assert.equal(liveState(event, false, now), "SOON", "sans caméra : on attend");
assert.equal(liveState(event, true, at(-16).getTime()), "SOON", "trop tôt pour le public");
assert.equal(liveState(event, true, at(-15).getTime()), "LIVE");
assert.equal(liveState(event, true, at(120).getTime() + LIVE_GRACE_MS), "LIVE", "le concert déborde");
assert.equal(liveState(event, true, at(121).getTime() + LIVE_GRACE_MS), "ENDED");
assert.equal(liveState({ ...event, liveEndedAt: at(60) }, true, at(61).getTime()), "ENDED");
assert.equal(liveState({ ...event, liveEndedAt: at(60), replayPath: "a.mp4" }, false, at(61).getTime()), "REPLAY");
assert.equal(liveState({ ...event, status: "CANCELLED" }, true, now), "CANCELLED");

assert.ok(passCovers({ startsAt: at(-60), endsAt: at(1380) }, event));
assert.ok(passCovers({ startsAt: at(60), endsAt: at(1500) }, event), "acheté pendant le direct");
assert.ok(!passCovers({ startsAt: at(-1500), endsAt: at(-60) }, event), "forfait expiré avant");
assert.ok(!passCovers({ startsAt: at(300), endsAt: at(1700) }, event), "acheté bien après");

assert.equal(previewRemainingMs(null, now), PREVIEW_MS);
assert.equal(previewRemainingMs(at(-2), now), 3 * 60_000);
assert.equal(previewRemainingMs(at(-6), now), 0);

// 23 h 30 à Kinshasa (22 h 30 UTC) n'est pas le même jour que 0 h 30.
assert.ok(sameLocalDay(Date.parse("2027-01-10T08:00:00Z"), Date.parse("2027-01-10T22:30:00Z"), -60));
assert.ok(!sameLocalDay(Date.parse("2027-01-10T22:30:00Z"), Date.parse("2027-01-10T23:30:00Z"), -60));
assert.equal(parseTz("-120"), -120);
assert.equal(parseTz(null), -60);
assert.equal(parseTz("abc"), -60);

// 60 % aux artistes, 40 % à la plateforme ; aucun centime perdu.
assert.equal(organizerShareCents(300, 6000), 180);
assert.equal(organizerShareCents(199, 6000), 119);
assert.equal(organizerShareCents(300, 20_000), 300);
assert.deepEqual(splitEqually(101, 2), [51, 50]);
assert.deepEqual(splitEqually(100, 3), [34, 33, 33]);
assert.deepEqual(splitEqually(100, 0), []);

const sheet = (organizerUserId: string, email = "a@b.cd") => ({
  organizerUserId,
  createdByUserId: "admin",
  organizer: { email },
});
assert.ok(hasOrganizerAccount(sheet("artiste")));
assert.ok(!hasOrganizerAccount(sheet("admin")), "aucun compte choisi");
assert.ok(!hasOrganizerAccount(sheet("artiste", "x@deleted.placeholder.invalid")), "compte supprimé");

// Terminé : à la fin annoncée, sauf si un direct commencé déborde encore.
const dates = { startsAt: at(0), endsAt: at(120) };
assert.ok(!eventOver(dates, at(119).getTime()));
assert.ok(eventOver(dates, at(121).getTime()), "plus de billet après la fin");
const running = { ...dates, liveEnabled: true, liveStartedAt: at(1) };
assert.ok(!eventOver(running, at(150).getTime()), "le direct déborde");
assert.ok(eventOver(running, at(121).getTime() + LIVE_GRACE_MS));
assert.ok(eventOver({ ...running, liveEndedAt: at(130) }, at(131).getTime()));
assert.ok(!eventOver({ ...running, liveEndedAt: at(60) }, at(90).getTime()), "direct arrêté avant la fin");

// Une rediffusion achetée ouvre son événement, quel que soit le jour de l'achat.
const bought = { kind: "REPLAY", eventId: "e1", startsAt: at(5000), endsAt: at(5000) };
assert.ok(passOpens(bought, { ...dates, id: "e1" }));
assert.ok(!passOpens(bought, { ...dates, id: "e2" }));
assert.ok(passOpens({ kind: "DAY", eventId: null, startsAt: at(-60), endsAt: at(1380) }, { ...dates, id: "e1" }));

console.log("direct des événements : règles ok");
