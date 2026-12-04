import { useEffect, useRef, useState } from "react";
import { useOpenWindow } from "@/features/openWindow";
import "./MediaPlayerPanel.css";
import { loadSpotifyAPI, type SpotifyPlayer } from "./spotifyPlayer";
import { loadYouTubeAPI, type YouTubePlayer } from "./youtubePlayer";

type Clip = { name: string; url: string; embed?: boolean; original?: string; xId?: string; remoteVideo?: string; audio?: boolean };

const audioFile = /\.(mp3|m4a|aac|ogg|oga|wav|flac|opus)$/i;

function linkedClip(value: string): Clip | null {
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;

  const host = url.hostname.replace(/^www\./, "");
  const parts = url.pathname.split("/").filter(Boolean);
  const youtube = host === "youtu.be" ? parts[0] : host === "youtube.com" || host === "m.youtube.com"
    ? url.searchParams.get("v") ?? (["shorts", "embed", "live"].includes(parts[0] ?? "") ? parts[1] : null)
    : null;
  if (youtube && /^[\w-]{11}$/.test(youtube)) {
    return { name: "YouTube", url: `https://www.youtube-nocookie.com/embed/${youtube}?controls=0&playsinline=1`, embed: true, original: url.href };
  }
  const vimeo = host === "vimeo.com" ? parts[0] : host === "player.vimeo.com" && parts[0] === "video" ? parts[1] : null;
  if (vimeo && /^\d+$/.test(vimeo)) {
    const embed = new URL(`https://player.vimeo.com/video/${vimeo}`);
    const hash = url.searchParams.get("h") ?? (host === "vimeo.com" ? parts[1] : null);
    if (hash && /^[\da-f]+$/i.test(hash)) embed.searchParams.set("h", hash);
    return { name: "Vimeo", url: embed.href, embed: true, original: url.href };
  }
  if (host === "open.spotify.com") {
    const path = url.pathname.match(/^\/(?:intl-[a-z]+\/)?(?:embed\/)?(album|track|playlist|artist|show|episode)\/([a-zA-Z0-9]{22})\/?$/i);
    if (!path) return null;
    return { name: "Spotify", url: `https://open.spotify.com/embed/${path[1]}/${path[2]}`, embed: true, original: url.href };
  }
  if (["x.com", "twitter.com", "mobile.twitter.com"].includes(host)) {
    const id = url.pathname.match(/\/status\/(\d+)(?:\/|$)/)?.[1];
    if (!id) return null;
    return { name: "X video", url: url.href, original: url.href, xId: id };
  }
  return { name: parts.at(-1) || host, url: url.href, audio: audioFile.test(url.pathname) };
}

async function resolveXVideo(id: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(`https://api.fxtwitter.com/i/status/${id}`, { signal, referrerPolicy: "no-referrer" });
  if (!response.ok) throw new Error("X video unavailable");
  const result = await response.json() as { tweet?: { media?: { videos?: { url?: unknown }[] } } };
  for (const video of result.tweet?.media?.videos ?? []) {
    if (typeof video.url !== "string") continue;
    const url = new URL(video.url);
    if (url.origin === "https://video.twimg.com" && !url.username && !url.password && url.pathname.endsWith(".mp4")) return url.href;
  }
  throw new Error("No playable X video");
}

function timestamp(seconds: number) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function MediaPlayerPanel() {
  const open = useOpenWindow();
  const video = useRef<HTMLVideoElement>(null);
  const spotifyStage = useRef<HTMLDivElement>(null);
  const spotifyPlayer = useRef<SpotifyPlayer | null>(null);
  const [spotifyReady, setSpotifyReady] = useState(false);
  const [spotifyFallback, setSpotifyFallback] = useState(false);
  const youtubeStage = useRef<HTMLDivElement>(null);
  const youtube = useRef<YouTubePlayer | null>(null);
  const [youtubeReady, setYouTubeReady] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [clip, setClip] = useState<Clip | null>(null);
  const [link, setLink] = useState("");
  const [editingLink, setEditingLink] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [repeat, setRepeat] = useState(false);

  useEffect(() => {
    if (video.current) video.current.volume = volume;
  }, [clip, volume]);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState("");
  const [xSource, setXSource] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    const url = clip?.remoteVideo ? clip.url : null;
    return () => { if (url?.startsWith("blob:")) URL.revokeObjectURL(url); };
  }, [clip]);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setClip({ name: file.name, url, audio: file.type.startsWith("audio/") || audioFile.test(file.name) });
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const youtubeUrl = clip?.name === "YouTube" && clip.embed ? clip.url : null;
  useEffect(() => {
    const stage = youtubeStage.current;
    if (!youtubeUrl || !stage) return;
    const url = new URL(youtubeUrl);
    url.searchParams.set("enablejsapi", "1");
    url.searchParams.set("origin", window.location.origin);

    const frame = document.createElement("iframe");
    frame.className = "media-player__screen";
    frame.src = url.href;
    frame.title = "YouTube video";
    frame.allow = "autoplay; fullscreen; picture-in-picture";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    stage.append(frame);

    let disposed = false;
    let player: YouTubePlayer | undefined;
    let ready = false;
    void loadYouTubeAPI().then((api) => {
      if (disposed) return;
      player = new api.Player(frame, {
        events: {
          onReady: ({ target }) => {
            if (disposed) return;
            youtube.current = target;
            ready = true;
            setDuration(target.getDuration() || 0);
            setYouTubeReady(true);
          },
          onError: () => {
            if (!disposed) setError("YouTube could not play this video here. Try opening the original.");
          },
        },
      });
    }).catch(() => {
      if (!disposed) {
        url.searchParams.set("controls", "1");
        frame.src = url.href;
      }
    });

    return () => {
      disposed = true;
      youtube.current = null;
      if (ready) player?.destroy();
      stage.replaceChildren();
    };
  }, [youtubeUrl]);

  useEffect(() => {
    const player = youtube.current;
    if (!youtubeReady || !player) return;
    player.setVolume(Math.round(volume * 100));
    if (muted) player.mute();
    else player.unMute();
  }, [youtubeReady, muted, volume]);

  useEffect(() => {
    const player = youtube.current;
    if (!youtubeReady || !player) return;
    const timer = window.setInterval(() => {
      const status = player.getPlayerState();
      setPlaying(status === 1);
      setTime(player.getCurrentTime() || 0);
      setDuration(player.getDuration() || 0);
      if (repeat && status === 0) {
        player.seekTo(0, true);
        player.playVideo();
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [youtubeReady, repeat]);

  const spotifyUrl = clip?.name === "Spotify" && clip.embed ? clip.url : null;
  useEffect(() => {
    const stage = spotifyStage.current;
    if (!spotifyUrl || !stage) return;
    const target = document.createElement("div");
    stage.append(target);
    let disposed = false;
    let controller: SpotifyPlayer | undefined;
    const timeout = window.setTimeout(() => setSpotifyFallback(true), 12000);
    void loadSpotifyAPI().then((api) => {
      if (disposed) return;
      api.createController(target, { url: spotifyUrl.replace("/embed/", "/"), width: "100%", height: "100%" }, (player) => {
        if (disposed) {
          player.destroy();
          return;
        }
        controller = player;
        player.addListener("ready", () => {
          if (disposed) return;
          window.clearTimeout(timeout);
          spotifyPlayer.current = player;
          setSpotifyReady(true);
          setSpotifyFallback(false);
        });
        player.addListener("playback_update", ({ data }) => {
          if (disposed) return;
          setPlaying(!data.isPaused);
          setDuration(Number.isFinite(data.duration) ? data.duration / 1000 : 0);
          setTime(Number.isFinite(data.position) ? data.position / 1000 : 0);
        });
      });
    }).catch(() => { if (!disposed) setSpotifyFallback(true); });
    return () => {
      disposed = true;
      window.clearTimeout(timeout);
      spotifyPlayer.current = null;
      controller?.destroy();
      stage.replaceChildren();
    };
  }, [spotifyUrl]);

  function resetPlayback() {
    video.current?.pause();
    youtube.current?.pauseVideo();
    setYouTubeReady(false);
    setSpotifyReady(false);
    setSpotifyFallback(false);
    setPlaying(false);
    setTime(0);
    setDuration(0);
    setError("");
  }

  function chooseFile(next: File) {
    request.current?.abort();
    setLoading(false);
    setXSource(null);
    resetPlayback();
    setFile(next);
    setEditingLink(false);
  }

  async function openLink() {
    const next = linkedClip(link.trim());
    if (!next) {
      setError("Use a direct video URL or a link from YouTube, Vimeo, Spotify, or X.");
      return;
    }
    if (!next.xId && !file && clip?.url === next.url) {
      setEditingLink(false);
      setError("");
      return;
    }
    setError("");
    request.current?.abort();
    setLoading(false);
    setXSource(null);
    setEditingLink(false);
    if (next.xId) {
      const controller = new AbortController();
      request.current = controller;
      setLoading(true);
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]);
        const source = await resolveXVideo(next.xId, signal);
        next.remoteVideo = source;
        const response = await fetch(source, { signal, referrerPolicy: "no-referrer" });
        const size = Number(response.headers.get("content-length"));
        if (!response.ok || !size || size > 48 * 1024 * 1024) {
          await response.body?.cancel();
          throw new Error("X video unavailable");
        }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        next.url = URL.createObjectURL(new Blob([blob], { type: "video/mp4" }));
      } catch {
        if (!controller.signal.aborted) {
          setError("Could not load a standalone video from this X post.");
          setXSource(next.original ?? null);
        }
        return;
      } finally {
        if (request.current === controller && !controller.signal.aborted) setLoading(false);
      }
      if (controller.signal.aborted) {
        if (next.url.startsWith("blob:")) URL.revokeObjectURL(next.url);
        return;
      }
    }
    resetPlayback();
    setFile(null);
    setClip(next);
  }

  function seek(position: number) {
    if (!duration) return;
    const next = Math.min(duration, Math.max(0, position));
    if (spotifyPlayer.current) spotifyPlayer.current.seek(Math.floor(next));
    else if (youtube.current) youtube.current.seekTo(next, true);
    else if (video.current) video.current.currentTime = next;
    setTime(next);
  }

  async function togglePlayback() {
    if (spotifyPlayer.current) {
      if (playing) spotifyPlayer.current.pause();
      else spotifyPlayer.current.play();
      return;
    }
    if (youtube.current) {
      if (youtube.current.getPlayerState() === 1) youtube.current.pauseVideo();
      else youtube.current.playVideo();
      return;
    }
    const player = video.current;
    if (!player) return;
    if (!player.paused) {
      player.pause();
      return;
    }
    setError("");
    try {
      await player.play();
    } catch (reason) {
      if (video.current === player && !(reason instanceof DOMException && reason.name === "AbortError")) {
        setError("This video could not play. Try opening another video.");
      }
    }
  }

  const nativeControls = Boolean(clip && !clip.embed) || youtubeReady;
  const original = xSource ?? clip?.original;
  const seekEnabled = Boolean(duration && (!spotifyUrl || (spotifyReady && spotifyUrl.includes("/episode/"))));

  return (
    <section className="media-player" aria-label="Media player">
      <header className="media-player__toolbar">
        <label className="gel gel--quiet media-player__file">
          Open file…
          <input className="sr-only" type="file" accept="video/*,audio/*,.mov,.m4v,.mp3,.m4a,.flac" onChange={(event) => {
            const next = event.currentTarget.files?.[0];
            if (next) chooseFile(next);
            event.currentTarget.value = "";
          }} />
        </label>
        <button type="button" className="gel gel--quiet" aria-expanded={editingLink} onClick={() => setEditingLink(!editingLink)}>Open link…</button>
        {open && <button type="button" className="gel gel--quiet" onClick={() => open("media")}>New window</button>}
      </header>
      {editingLink && (
        <form className="media-player__link-form" onSubmit={(event) => { event.preventDefault(); openLink(); }}>
          <input type="url" className="field" aria-label="Media URL" placeholder="Paste a media link" value={link} onChange={(event) => setLink(event.currentTarget.value)} required autoFocus />
          <button type="submit" className="gel">Open</button>
        </form>
      )}
      <div className="media-player__stage">
        {clip?.audio && (
          <div className="media-player__screen media-player__audio-screen">
            <div className="media-player__audio-meter" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /></div>
            <span>{clip.name}</span>
          </div>
        )}
        {!clip ? (
          <div className="media-player__screen media-player__empty">
            <span className="media-player__empty-icon" aria-hidden="true">▷</span>
            <h3>No media open</h3>
            <p>Open a video or audio file, or paste a link.</p>
          </div>
        ) : youtubeUrl ? (
          <div ref={youtubeStage} />
                ) : spotifyUrl ? (
          <>
            <div className="media-player__spotify-stage" ref={spotifyStage} hidden={spotifyFallback} />
            {spotifyFallback && <iframe className="media-player__screen" src={spotifyUrl} title="Spotify" allow="autoplay; encrypted-media" />}
          </>
        ) : clip.embed ? (
            <iframe
              className="media-player__screen"
              key={clip.url}
              src={clip.url}
              title={clip.name}
              allow="fullscreen; picture-in-picture"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
        ) : (
            <video
              key={clip.url}
              ref={video}
              hidden={clip.audio}
              className="media-player__screen"
              src={clip.url}
              preload="metadata"
              playsInline
              muted={muted}
              loop={repeat}
              aria-label={clip.name}
              onLoadedMetadata={(event) => {
                const length = event.currentTarget.duration;
                setDuration(Number.isFinite(length) ? length : 0);
              }}
              onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
              onError={() => setError("Could not load this video. Open another video in a format your browser supports.")}
            />
        )}
      </div>
      <div className="media-player__transport" role="group" aria-label="Playback controls">
        <div className="media-player__keys">
          <button className="gel gel--quiet" type="button" aria-label="Back 10 seconds" disabled={!seekEnabled} onClick={() => seek(time - 10)}>« 10</button>
          <button className="gel" type="button" disabled={!nativeControls && !spotifyReady} onClick={togglePlayback}>{playing ? "Pause" : "Play"}</button>
          <button className="gel gel--quiet" type="button" disabled={!seekEnabled} onClick={() => {
            video.current?.pause();
            youtube.current?.pauseVideo();
            spotifyPlayer.current?.pause();
            seek(0);
          }}>Stop</button>
          <button className="gel gel--quiet" type="button" aria-label="Forward 10 seconds" disabled={!seekEnabled} onClick={() => seek(time + 10)}>10 »</button>
        </div>
        <div className="media-player__sound">
          <button className="gel gel--quiet" type="button" disabled={!nativeControls} onClick={() => setMuted(!muted)}>{muted ? "Unmute" : "Mute"}</button>
          <input type="range" disabled={!nativeControls} aria-label="Volume" aria-valuetext={`${Math.round((muted ? 0 : volume) * 100)}%`} min={0} max={1} step={0.05} value={muted ? 0 : volume} onChange={(event) => {
            setVolume(Number(event.currentTarget.value));
            setMuted(false);
          }} />
          <label className="media-player__repeat"><input type="checkbox" disabled={!nativeControls} checked={repeat} onChange={(event) => setRepeat(event.currentTarget.checked)} /> Repeat</label>
        </div>
        <div className="media-player__timeline">
          <span aria-hidden="true">{timestamp(time)}</span>
          <input
            type="range"
            aria-label="Playback position"
            aria-valuetext={`${timestamp(time)} of ${timestamp(duration)}`}
            min={0}
            max={duration || 1}
            step={0.1}
            value={Math.min(time, duration)}
            disabled={!seekEnabled}
            onChange={(event) => seek(Number(event.currentTarget.value))}
          />
          <span aria-hidden="true">{timestamp(duration)}</span>
        </div>
      </div>
      <footer className="media-player__footer">
        <p className="media-player__status" role="status">{loading ? "Loading X video…" : clip?.name ?? "Ready"}</p>
        {original && <a className="media-player__source" href={original} target="_blank" rel="noreferrer">Open original ↗</a>}
      </footer>
      {error && <p className="tx__warn" role="alert">{error}</p>}
    </section>
  );
}
