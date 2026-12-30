import type { Config } from '@netlify/functions';

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const reqUrl = new URL(req.url);
  const rawTarget = reqUrl.searchParams.get('url')?.trim() ?? '';
  const target = rawTarget.replace(/^webcal:\/\//i, 'https://');

  if (!target.startsWith('https://')) {
    return new Response('Only https:// iCal URLs are supported.', { status: 400 });
  }

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return new Response('Invalid iCal URL.', { status: 400 });
  }

  // Block localhost / private IP ranges
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    return new Response('Private network addresses are not allowed.', { status: 403 });
  }

  try {
    const upstream = await fetch(target, {
      headers: { Accept: 'text/calendar, text/plain, */*' },
      redirect: 'follow',
    });
    if (!upstream.ok) {
      return new Response(`Upstream returned HTTP ${upstream.status}`, {
        status: upstream.status,
      });
    }
    const text = await upstream.text();
    if (!text.includes('BEGIN:VCALENDAR')) {
      return new Response('URL did not return a valid iCalendar (.ics) document.', {
        status: 422,
      });
    }
    return new Response(text, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Cache-Control': 'public, max-age=180',
      },
    });
  } catch (err) {
    return new Response(
      `Failed to fetch iCal feed: ${err instanceof Error ? err.message : String(err)}`,
      { status: 502 },
    );
  }
}

export const config: Config = {
  path: '/.netlify/functions/ical-proxy',
};
