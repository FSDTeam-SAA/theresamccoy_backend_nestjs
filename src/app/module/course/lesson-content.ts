import { BadRequestException } from '@nestjs/common';

/**
 * Lesson content rules. External videos are stored as an embed URL on an
 * allow-listed host, derived here, so the browser never embeds an address an
 * admin typed freely (the frontends' CSP only allows these frames).
 */

const YOUTUBE_ID = /^[A-Za-z0-9_-]{6,20}$/;
const VIMEO_ID = /^\d{5,12}$/;

/** Embed URL for a YouTube or Vimeo link, or null when it is neither. */
export function toVideoEmbed(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/^www\.|^m\./, '');
  const parts = url.pathname.split('/').filter(Boolean);

  let youtube: string | undefined;
  if (host === 'youtu.be') youtube = parts[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (parts[0] === 'watch') youtube = url.searchParams.get('v') ?? undefined;
    else if (['embed', 'shorts', 'live'].includes(parts[0])) youtube = parts[1];
  }
  if (youtube && YOUTUBE_ID.test(youtube))
    return `https://www.youtube-nocookie.com/embed/${youtube}`;

  let vimeo: string | undefined;
  if (host === 'vimeo.com') vimeo = parts[0];
  else if (host === 'player.vimeo.com' && parts[0] === 'video')
    vimeo = parts[1];
  if (vimeo && VIMEO_ID.test(vimeo))
    return `https://player.vimeo.com/video/${vimeo}`;
  return null;
}

export const MAX_LESSON_RESOURCES = 20;

/** Parses the multipart `resources` field: a JSON array of {name, url} with https URLs. */
export function parseResourceLinks(
  raw: string,
): { name: string; url: string }[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BadRequestException('resources must be a JSON array');
  }
  if (!Array.isArray(parsed) || parsed.length > MAX_LESSON_RESOURCES)
    throw new BadRequestException(
      `resources must be an array of at most ${MAX_LESSON_RESOURCES} links`,
    );
  return parsed.map((item: unknown) => {
    const { name, url } = (item ?? {}) as { name?: unknown; url?: unknown };
    if (typeof name !== 'string' || !name.trim() || name.length > 200)
      throw new BadRequestException('Every resource needs a name (≤ 200)');
    let link: URL;
    try {
      link = new URL(String(url));
    } catch {
      throw new BadRequestException(`Invalid resource link for "${name}"`);
    }
    if (link.protocol !== 'https:' || link.username || link.password)
      throw new BadRequestException(
        `Resource "${name}" must be an https:// link`,
      );
    return { name: name.trim(), url: link.toString() };
  });
}

/**
 * Turns the lesson DTO's text fields into the stored shape. `videoUrl: ""`
 * clears the external video; an unsupported host is rejected.
 */
export function resolveLessonContent(dto: {
  videoUrl?: string;
  resources?: string;
}) {
  const out: {
    videoUrl?: string;
    videoEmbedUrl?: string;
    resources?: { name: string; url: string }[];
  } = {};
  if (dto.videoUrl !== undefined) {
    if (!dto.videoUrl.trim()) {
      out.videoUrl = '';
      out.videoEmbedUrl = '';
    } else {
      const embed = toVideoEmbed(dto.videoUrl);
      if (!embed)
        throw new BadRequestException(
          'Video links must be YouTube or Vimeo (https)',
        );
      out.videoUrl = dto.videoUrl.trim();
      out.videoEmbedUrl = embed;
    }
  }
  if (dto.resources !== undefined)
    out.resources = parseResourceLinks(dto.resources);
  return out;
}
