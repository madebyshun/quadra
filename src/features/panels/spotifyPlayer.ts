export interface SpotifyPlayer {
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  destroy(): void;
  addListener(event: "ready", callback: () => void): void;
  addListener(event: "playback_update", callback: (event: {
    data: { isPaused: boolean; duration: number; position: number };
  }) => void): void;
}

type SpotifyAPI = {
  createController(element: HTMLElement, options: {
    url: string; width: string; height: string;
  }, callback: (player: SpotifyPlayer) => void): void;
};

let pending: Promise<SpotifyAPI> | undefined;

export function loadSpotifyAPI(): Promise<SpotifyAPI> {
  const host = window as Window & { onSpotifyIframeApiReady?: (api: SpotifyAPI) => void };
  pending ??= new Promise<SpotifyAPI>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      window.clearTimeout(timeout);
      delete host.onSpotifyIframeApiReady;
      script.remove();
      reject(new Error("Spotify iframe API unavailable"));
    };
    const timeout = window.setTimeout(fail, 10000);
    host.onSpotifyIframeApiReady = (api) => {
      window.clearTimeout(timeout);
      resolve(api);
    };
    script.src = "https://open.spotify.com/embed/iframe-api/v1";
    script.async = true;
    script.onerror = fail;
    document.head.append(script);
  }).catch((error: unknown) => {
    pending = undefined;
    throw error;
  });
  return pending;
}
