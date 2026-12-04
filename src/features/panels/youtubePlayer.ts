export interface YouTubePlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  mute(): void;
  unMute(): void;
  setVolume(volume: number): void;
  destroy(): void;
}

type YouTubeEvent = { target: YouTubePlayer; data: number };
type YouTubeAPI = {
  Player: new (frame: HTMLIFrameElement, options: {
    events: { onReady: (event: YouTubeEvent) => void; onError: (event: YouTubeEvent) => void };
  }) => YouTubePlayer;
};

const youtubeWindow = window as Window & {
  YT?: YouTubeAPI;
  onYouTubeIframeAPIReady?: (() => void) | undefined;
};
let loading: Promise<YouTubeAPI> | undefined;

export function loadYouTubeAPI(): Promise<YouTubeAPI> {
  if (youtubeWindow.YT?.Player) return Promise.resolve(youtubeWindow.YT);
  loading ??= new Promise<YouTubeAPI>((resolve, reject) => {
    const previous = youtubeWindow.onYouTubeIframeAPIReady;
    const script = document.createElement("script");
    const ready = () => {
      finish();
      if (youtubeWindow.YT?.Player) resolve(youtubeWindow.YT);
      else reject(new Error("YouTube API unavailable"));
      previous?.();
    };
    const finish = () => {
      window.clearTimeout(timeout);
      if (youtubeWindow.onYouTubeIframeAPIReady === ready) youtubeWindow.onYouTubeIframeAPIReady = previous;
    };
    const fail = () => {
      finish();
      script.remove();
      reject(new Error("YouTube API unavailable"));
    };
    const timeout = window.setTimeout(fail, 10000);
    youtubeWindow.onYouTubeIframeAPIReady = ready;
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = fail;
    document.head.append(script);
  }).catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
}
