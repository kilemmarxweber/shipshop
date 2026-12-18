"use client";

import { fetchJson } from "@/lib/fetch-json";
import {
  ConnectionQuality,
  ConnectionState,
  Room,
  RoomEvent,
  Track,
  type LocalTrackPublication,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from "livekit-client";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  decodeFacePose,
  encodeFacePose,
  parseFacePosePayload,
  type FacePose,
} from "@/lib/growth/live-face-tracking";
import {
  buildLiveRoomOptions,
  DEFAULT_LIVE_QUALITY,
} from "@/lib/growth/live-quality";

type RemoteStreamMap = Record<string, MediaStream>;

type SfuTokenPayload = {
  token?: string;
  url?: string;
  identity?: string;
  canPublish?: boolean;
  error?: string;
  sfu?: boolean;
};

function addRemoteTrack(
  prev: RemoteStreamMap,
  identity: string,
  mediaTrack: MediaStreamTrack,
): RemoteStreamMap {
  const existing = prev[identity];
  if (existing) {
    for (const t of existing.getTracks()) {
      if (t.kind === mediaTrack.kind) existing.removeTrack(t);
    }
    existing.addTrack(mediaTrack);
    return { ...prev, [identity]: existing };
  }
  return { ...prev, [identity]: new MediaStream([mediaTrack]) };
}

function removeRemoteTrack(
  prev: RemoteStreamMap,
  identity: string,
  mediaTrack: MediaStreamTrack,
): RemoteStreamMap {
  const existing = prev[identity];
  if (!existing) return prev;
  try {
    existing.removeTrack(mediaTrack);
  } catch {
    /* already gone */
  }
  if (existing.getTracks().length === 0) {
    const next = { ...prev };
    delete next[identity];
    return next;
  }
  return { ...prev, [identity]: existing };
}

export type PublishMuted = { video: boolean; audio: boolean };

/**
 * Signale cam / micro coupés à LiveKit (pas seulement `track.enabled`) :
 * les viewers (app incluse) voient « caméra coupée » au lieu d'une image
 * noire. Pistes fournies par la page → mute() ne stoppe pas la caméra.
 */
async function applyPublishMuted(room: Room, want: PublishMuted | null) {
  if (!want || room.state !== ConnectionState.Connected) return;
  for (const pub of [
    ...room.localParticipant.trackPublications.values(),
  ] as LocalTrackPublication[]) {
    if (!pub.track || isScreenShareSource(pub.source)) continue;
    const muted = pub.kind === Track.Kind.Video ? want.video : want.audio;
    if (pub.isMuted === muted) continue;
    try {
      if (muted) await pub.mute();
      else await pub.unmute();
    } catch {
      /* best effort : la piste reste coupée via enabled */
    }
  }
}

function isScreenShareSource(source: Track.Source) {
  return (
    source === Track.Source.ScreenShare ||
    source === Track.Source.ScreenShareAudio
  );
}

/**
 * LiveKit SFU — host/guests publient une fois ; viewers s’abonnent.
 * Même contrat que useLiveRtc : remoteStreams[userId] = MediaStream.
 */
export function useLiveSfu(opts: {
  liveId: string;
  peerId: string | null;
  isPublisher: boolean;
  localStream: MediaStream | null;
  enabled: boolean;
  /** Change → reconnexion SFU (refresh live sans reload page). */
  reconnectKey?: number;
}) {
  const {
    liveId,
    peerId,
    isPublisher,
    localStream,
    enabled,
    reconnectKey = 0,
  } = opts;
  const [remoteStreams, setRemoteStreams] = useState<RemoteStreamMap>({});
  const [remoteScreenStreams, setRemoteScreenStreams] =
    useState<RemoteStreamMap>({});
  const [failed, setFailed] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [connectionQuality, setConnectionQuality] = useState<ConnectionQuality>(
    ConnectionQuality.Unknown,
  );
  const [remoteFacePose, setRemoteFacePose] = useState<FacePose | null>(null);

  const roomRef = useRef<Room | null>(null);
  const publishedIdsRef = useRef<Set<string>>(new Set());
  const publishLockRef = useRef<Promise<void>>(Promise.resolve());
  const localStreamRef = useRef(localStream);
  localStreamRef.current = localStream;
  const isPublisherRef = useRef(isPublisher);
  isPublisherRef.current = isPublisher;
  const failRef = useRef<(reason: string, error?: unknown) => void>(() => {});
  const publishMutedRef = useRef<PublishMuted | null>(null);

  useEffect(() => {
    if (!enabled || !peerId || !liveId) {
      setFailed(false);
      return;
    }

    let cancelled = false;
    setFailed(false);
    publishedIdsRef.current.clear();
    const room = new Room(buildLiveRoomOptions(DEFAULT_LIVE_QUALITY));
    roomRef.current = room;

    const markFailed = (reason: string, error?: unknown) => {
      if (cancelled) return;
      console.warn(`[use-live-sfu] ${reason}`, error ?? "");
      setFailed(true);
      void room.disconnect();
    };
    failRef.current = markFailed;

    const onSubscribed = (
      track: RemoteTrack,
      pub: RemoteTrackPublication,
      participant: RemoteParticipant,
    ) => {
      if (track.kind !== Track.Kind.Audio && track.kind !== Track.Kind.Video) {
        return;
      }
      const media = track.mediaStreamTrack;
      if (!media) return;
      const setter = isScreenShareSource(pub.source)
        ? setRemoteScreenStreams
        : setRemoteStreams;
      setter((prev) => addRemoteTrack(prev, participant.identity, media));
    };

    const onUnsubscribed = (
      track: RemoteTrack,
      pub: RemoteTrackPublication,
      participant: RemoteParticipant,
    ) => {
      const media = track.mediaStreamTrack;
      if (!media) return;
      const setter = isScreenShareSource(pub.source)
        ? setRemoteScreenStreams
        : setRemoteStreams;
      setter((prev) => removeRemoteTrack(prev, participant.identity, media));
    };

    const onParticipantDisconnected = (participant: RemoteParticipant) => {
      setRemoteStreams((prev) => {
        if (!prev[participant.identity]) return prev;
        const next = { ...prev };
        delete next[participant.identity];
        return next;
      });
      setRemoteScreenStreams((prev) => {
        if (!prev[participant.identity]) return prev;
        const next = { ...prev };
        delete next[participant.identity];
        return next;
      });
    };

    const ingestExisting = () => {
      for (const p of room.remoteParticipants.values()) {
        for (const pub of p.trackPublications.values()) {
          if (pub.isSubscribed && pub.track) {
            onSubscribed(pub.track, pub, p);
          }
        }
      }
    };

    async function unpublishAll(r: Room) {
      for (const pub of [
        ...r.localParticipant.trackPublications.values(),
      ] as LocalTrackPublication[]) {
        if (pub.track) {
          try {
            await r.localParticipant.unpublishTrack(pub.track);
          } catch {
            /* ignore */
          }
        }
      }
      publishedIdsRef.current.clear();
    }

    /** Publie les tracks locales ; sérialisé (évite double publish Connected + connect). */
    function syncPublish(r: Room) {
      const run = async () => {
        if (cancelled || r.state !== ConnectionState.Connected) return;
        if (!isPublisherRef.current) {
          await unpublishAll(r);
          return;
        }
        const stream = localStreamRef.current;
        if (!stream?.active) {
          // Course getUserMedia : ne pas démonter les pubs existantes
          return;
        }

        const wantIds = new Set(stream.getTracks().map((t) => t.id));
        for (const pub of [
          ...r.localParticipant.trackPublications.values(),
        ] as LocalTrackPublication[]) {
          // Ne pas toucher au ScreenShare (géré à part, style WhatsApp).
          if (isScreenShareSource(pub.source)) continue;
          const tid = pub.track?.mediaStreamTrack?.id;
          if (tid && !wantIds.has(tid)) {
            await r.localParticipant.unpublishTrack(pub.track!);
            publishedIdsRef.current.delete(tid);
          }
        }

        for (const track of stream.getTracks()) {
          if (cancelled) return;
          if (publishedIdsRef.current.has(track.id)) continue;
          if (track.readyState === "ended") continue;
          // Déjà publié côté LiveKit (autre id local) ?
          const already = [
            ...r.localParticipant.trackPublications.values(),
          ].some((p) => p.track?.mediaStreamTrack?.id === track.id);
          if (already) {
            publishedIdsRef.current.add(track.id);
            continue;
          }
          try {
            if (track.kind === "video") track.contentHint = "detail";
            await r.localParticipant.publishTrack(track, {
              source:
                track.kind === "video"
                  ? Track.Source.Camera
                  : Track.Source.Microphone,
            });
            publishedIdsRef.current.add(track.id);
          } catch (error) {
            // Timeout / serveur muet → bascule mesh (page.tsx sfuGaveUp)
            markFailed("publish", error);
            return;
          }
        }
        await applyPublishMuted(r, publishMutedRef.current);
      };

      publishLockRef.current = publishLockRef.current
        .then(run, run)
        .catch(() => {});
      return publishLockRef.current;
    }

    const onLocalScreenShare = (pub: LocalTrackPublication) => {
      if (pub.source === Track.Source.ScreenShare) {
        setScreenSharing(Boolean(pub.track));
      }
    };

    const onFaceData = (
      payload: Uint8Array,
      _participant?: RemoteParticipant,
      _kind?: unknown,
      topic?: string,
    ) => {
      if (topic !== "ss-face" || isPublisherRef.current) return;
      const packet = parseFacePosePayload(new TextDecoder().decode(payload));
      if (!packet) return;
      setRemoteFacePose(decodeFacePose(packet));
    };

    const onQuality = (
      quality: ConnectionQuality,
      participant: { isLocal: boolean },
    ) => {
      if (participant.isLocal) setConnectionQuality(quality);
    };

    room
      .on(RoomEvent.TrackSubscribed, onSubscribed)
      .on(RoomEvent.TrackUnsubscribed, onUnsubscribed)
      .on(RoomEvent.ParticipantDisconnected, onParticipantDisconnected)
      .on(RoomEvent.DataReceived, onFaceData)
      .on(RoomEvent.ConnectionQualityChanged, onQuality)
      .on(RoomEvent.Disconnected, () => {
        publishedIdsRef.current.clear();
        setScreenSharing(false);
        setConnectionQuality(ConnectionQuality.Unknown);
      })
      .on(RoomEvent.TrackPublished, () => {
        ingestExisting();
      })
      .on(RoomEvent.LocalTrackPublished, onLocalScreenShare)
      .on(RoomEvent.LocalTrackUnpublished, (pub: LocalTrackPublication) => {
        if (pub.source === Track.Source.ScreenShare) setScreenSharing(false);
      });

    async function connect() {
      const { res, data } = await fetchJson<SfuTokenPayload>(
        `/api/growth/lives/${liveId}/sfu-token`,
      );
      if (cancelled) return;
      if (!res.ok || !data?.token || !data.url) {
        markFailed("token", data?.error ?? res.status);
        return;
      }

      try {
        await room.connect(data.url, data.token);
      } catch (error) {
        markFailed("connect", error);
        return;
      }
      if (cancelled) {
        await room.disconnect();
        return;
      }

      ingestExisting();
      // Un seul syncPublish ici (pas aussi sur RoomEvent.Connected)
      await syncPublish(room);

      // Viewer : SFU connecté mais aucune piste → bascule mesh (pas d’attente infinie)
      if (!isPublisherRef.current) {
        window.setTimeout(() => {
          if (cancelled) return;
          if (isPublisherRef.current) return;
          const hasRemote = [...room.remoteParticipants.values()].some((p) =>
            [...p.trackPublications.values()].some(
              (pub) => pub.isSubscribed && pub.track,
            ),
          );
          if (!hasRemote) markFailed("viewer-empty");
        }, 8_000);
      }
    }

    void connect();

    return () => {
      cancelled = true;
      room.removeAllListeners();
      publishedIdsRef.current.clear();
      setRemoteStreams({});
      setRemoteScreenStreams({});
      setScreenSharing(false);
      setRemoteFacePose(null);
      setConnectionQuality(ConnectionQuality.Unknown);
      void room.disconnect();
      if (roomRef.current === room) roomRef.current = null;
    };
  }, [enabled, peerId, liveId, reconnectKey]);

  // Republier quand le stream local / rôle publisher change
  useEffect(() => {
    const room = roomRef.current;
    if (!enabled || !room) return;
    if (room.state !== ConnectionState.Connected) return;

    let cancelled = false;
    void (async () => {
      // Attendre un éventuel publish en cours (connect)
      await publishLockRef.current;
      if (cancelled) return;

      if (!isPublisher) {
        for (const pub of [
          ...room.localParticipant.trackPublications.values(),
        ] as LocalTrackPublication[]) {
          if (pub.track) {
            try {
              await room.localParticipant.unpublishTrack(pub.track);
            } catch {
              /* ignore */
            }
          }
        }
        publishedIdsRef.current.clear();
        setScreenSharing(false);
        return;
      }

      // Stream pas encore là → retry court (évite trou A/V au go-live)
      if (!localStream?.active) {
        await new Promise((r) => setTimeout(r, 400));
        if (cancelled || !localStreamRef.current?.active) return;
      }
      const stream = localStreamRef.current;
      if (!stream?.active || cancelled) return;
      if (room.state !== ConnectionState.Connected) return;

      const wantIds = new Set(stream.getTracks().map((t) => t.id));
      for (const pub of [
        ...room.localParticipant.trackPublications.values(),
      ] as LocalTrackPublication[]) {
        if (isScreenShareSource(pub.source)) continue;
        const tid = pub.track?.mediaStreamTrack?.id;
        if (tid && !wantIds.has(tid)) {
          await room.localParticipant.unpublishTrack(pub.track!);
          publishedIdsRef.current.delete(tid);
        }
      }
      if (cancelled) return;

      for (const track of stream.getTracks()) {
        if (publishedIdsRef.current.has(track.id)) continue;
        if (track.readyState === "ended") continue;
        const already = [
          ...room.localParticipant.trackPublications.values(),
        ].some((p) => p.track?.mediaStreamTrack?.id === track.id);
        if (already) {
          publishedIdsRef.current.add(track.id);
          continue;
        }
        try {
          if (track.kind === "video") track.contentHint = "detail";
          await room.localParticipant.publishTrack(track, {
            source:
              track.kind === "video"
                ? Track.Source.Camera
                : Track.Source.Microphone,
          });
          publishedIdsRef.current.add(track.id);
        } catch (error) {
          failRef.current("republish", error);
          return;
        }
      }
      if (!cancelled) await applyPublishMuted(room, publishMutedRef.current);
    })();

    return () => {
      cancelled = true;
    };
  }, [enabled, isPublisher, localStream]);

  const startScreenShare = useCallback(async () => {
    const room = roomRef.current;
    if (!room || room.state !== ConnectionState.Connected) {
      throw new Error("SFU non connecté");
    }
    await room.localParticipant.setScreenShareEnabled(true, {
      audio: false,
      resolution: { width: 1280, height: 720, frameRate: 15 },
    });
    setScreenSharing(true);
  }, []);

  const stopScreenShare = useCallback(async () => {
    const room = roomRef.current;
    if (!room) {
      setScreenSharing(false);
      return;
    }
    try {
      await room.localParticipant.setScreenShareEnabled(false);
    } finally {
      setScreenSharing(false);
    }
  }, []);

  /** null = ne rien signaler (host : comportement inchangé). */
  const setPublishMuted = useCallback((next: PublishMuted | null) => {
    const prev = publishMutedRef.current;
    publishMutedRef.current = next;
    const room = roomRef.current;
    if (!next || !room) return;
    if (prev && prev.video === next.video && prev.audio === next.audio) return;
    publishLockRef.current = publishLockRef.current
      .then(() => applyPublishMuted(room, publishMutedRef.current))
      .catch(() => {});
  }, []);

  const sendFacePose = useCallback((pose: FacePose) => {
    const room = roomRef.current;
    if (!room || room.state !== ConnectionState.Connected) return;
    const bytes = new TextEncoder().encode(
      JSON.stringify(encodeFacePose(pose)),
    );
    void room.localParticipant.publishData(bytes, {
      reliable: false,
      topic: "ss-face",
    });
  }, []);

  return {
    remoteStreams,
    remoteScreenStreams,
    failed,
    screenSharing,
    connectionQuality,
    remoteFacePose,
    sendFacePose,
    setPublishMuted,
    startScreenShare,
    stopScreenShare,
  };
}
