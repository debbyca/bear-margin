export interface EmbedInfo {
  provider: 'youtube' | 'spotify';
  embedUrl: string;
  title: string;
  height: number;
  aspectRatio?: string;
}

const YT_ID_RE = /^[a-zA-Z0-9_-]{6,64}$/;
const SPOTIFY_ID_RE = /^[a-zA-Z0-9]{10,40}$/;

/**
 * Safely parse allowlisted YouTube or Spotify URLs into privacy-friendly embed URLs.
 * Returns null for any other URL.
 */
export function parseEmbedUrl(rawUrl: string): EmbedInfo | null {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();

  // YouTube (watch, youtu.be, shorts, playlist)
  if (
    host === 'youtube.com' ||
    host === 'www.youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtu.be'
  ) {
    const listId = url.searchParams.get('list');
    let videoId: string | null = null;

    if (host === 'youtu.be') {
      videoId = url.pathname.replace(/^\/+/, '').split('/')[0] || null;
    } else if (url.pathname === '/watch') {
      videoId = url.searchParams.get('v');
    } else if (url.pathname.startsWith('/shorts/')) {
      videoId = url.pathname.slice('/shorts/'.length).split('/')[0] || null;
    } else if (url.pathname.startsWith('/embed/')) {
      videoId = url.pathname.slice('/embed/'.length).split('/')[0] || null;
    }

    if (videoId && YT_ID_RE.test(videoId)) {
      const listParam = listId && YT_ID_RE.test(listId) ? `?list=${encodeURIComponent(listId)}` : '';
      return {
        provider: 'youtube',
        embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}${listParam}`,
        title: 'YouTube video player',
        height: 360,
        aspectRatio: '16 / 9',
      };
    }

    if (url.pathname === '/playlist' && listId && YT_ID_RE.test(listId)) {
      return {
        provider: 'youtube',
        embedUrl: `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(listId)}`,
        title: 'YouTube playlist player',
        height: 360,
        aspectRatio: '16 / 9',
      };
    }
  }

  // Spotify (playlist, album, track, episode, show)
  if (host === 'open.spotify.com') {
    // Strip optional /intl-xx/ prefix
    const cleanedPath = url.pathname.replace(/^\/intl-[a-z]{2}(?:-[a-z]{2})?\//i, '/');
    const match = cleanedPath.match(/^\/(?:embed\/)?(playlist|album|track|episode|show)\/([a-zA-Z0-9]+)/);
    if (match) {
      const [, type, id] = match;
      if (SPOTIFY_ID_RE.test(id)) {
        const isCompact = type === 'track' || type === 'episode';
        return {
          provider: 'spotify',
          embedUrl: `https://open.spotify.com/embed/${type}/${id}?utm_source=generator`,
          title: `Spotify ${type} player`,
          height: isCompact ? 152 : 352,
        };
      }
    }
  }

  return null;
}

/**
 * Extract a standalone embed URL if a line contains only a URL or a single markdown link.
 */
export function extractStandaloneEmbed(lineText: string): EmbedInfo | null {
  const trimmed = lineText.trim();
  if (!trimmed) return null;

  // Bare URL on its own line
  if (/^https?:\/\/\S+$/.test(trimmed)) {
    return parseEmbedUrl(trimmed);
  }

  // Single markdown link on its own line: [Title](https://...)
  const mdLink = trimmed.match(/^\[[^\]]*\]\((https?:\/\/[^)\s]+)\)$/);
  if (mdLink) {
    return parseEmbedUrl(mdLink[1]);
  }

  return null;
}

export function createEmbedElement(embed: EmbedInfo): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.className = `media-embed media-embed-${embed.provider}`;

  const iframe = document.createElement('iframe');
  iframe.src = embed.embedUrl;
  iframe.title = embed.title;
  iframe.loading = 'lazy';
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';
  iframe.allow =
    'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen';
  iframe.allowFullscreen = true;

  if (embed.aspectRatio) {
    iframe.style.aspectRatio = embed.aspectRatio;
    iframe.style.width = '100%';
  } else {
    iframe.style.width = '100%';
    iframe.style.height = `${embed.height}px`;
  }

  wrapper.appendChild(iframe);
  return wrapper;
}
