const express = require('express');
const cors = require('cors');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);
const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors({
  origin: '*',
  methods: ['GET', 'HEAD', 'OPTIONS'],
  allowedHeaders: ['Range', 'Content-Type', 'Accept'],
  exposedHeaders: ['Content-Length', 'Content-Range', 'Accept-Ranges']
}));

app.get('/', (req, res) => {
  res.json({ ok: true, service: 'airrfyx-audio-server' });
});

app.get('/health', (req, res) => {
  res.json({ ok: true });
});

async function resolveAudioUrl(videoId) {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const clients = [
    'ios,web_safari,web',
    'android,mweb,web',
    'tv_embedded,web'
  ];

  const errors = [];

  for (const playerClient of clients) {
    try {
      const { stdout } = await execFileAsync(
        'yt-dlp',
        [
          '-f',
          'bestaudio[acodec!=none][vcodec=none]/bestaudio/best',
          '--extractor-args',
          `youtube:player_client=${playerClient}`,
          '--no-check-certificates',
          '--no-cache-dir',
          '-g',
          '--no-playlist',
          '--no-warnings',
          watchUrl
        ],
        {
          timeout: 15000,
          maxBuffer: 1024 * 1024 * 10
        }
      );

      const directUrl = stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.startsWith('http'));

      if (directUrl) {
        return { url: directUrl, client: playerClient };
      }
    } catch (err) {
      const detail = (err && (err.stderr || err.message)) || String(err);
      errors.push(`[${playerClient}] ${String(detail).trim()}`);
    }
  }

  const combined = new Error(errors.join(' | ') || 'URL audio tidak ditemukan dari yt-dlp');
  combined.details = errors;
  throw combined;
}

app.get('/stream', async (req, res) => {
  const id = (req.query.id || '').trim();
  if (!id || !/^[\w-]{11}$/.test(id)) {
    return res.status(400).json({ error: 'Parameter id tidak valid' });
  }

  try {
    const { url: audioUrl, client } = await resolveAudioUrl(id);
    const upstreamHeaders = {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
    };

    if (req.headers.range) {
      upstreamHeaders.Range = req.headers.range;
    }

    const upstream = await fetch(audioUrl, { headers: upstreamHeaders });
    if (!upstream.ok || !upstream.body) {
      console.error(`[stream] Gagal fetch audio ${id} (client=${client}): HTTP ${upstream.status}`);
      return res.status(502).json({ error: 'Stream audio tidak ditemukan.' });
    }

    const rawType = upstream.headers.get('content-type') || 'audio/mp4';
    const contentType = rawType.startsWith('video/')
      ? rawType.replace(/^video\//, 'audio/')
      : rawType;
    const contentLength = upstream.headers.get('content-length');
    const acceptRanges = upstream.headers.get('accept-ranges');
    const contentRange = upstream.headers.get('content-range');

    res.status(upstream.status);
    res.setHeader('Content-Type', contentType);
    if (contentLength) res.setHeader('Content-Length', contentLength);
    if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
    if (contentRange) res.setHeader('Content-Range', contentRange);

    const reader = upstream.body.getReader();

    req.on('close', () => {
      reader.cancel().catch(() => {});
    });

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (res.writableEnded) break;

      const canContinue = res.write(Buffer.from(value));
      if (!canContinue) {
        await new Promise((resolve) => res.once('drain', resolve));
      }
    }

    res.end();
  } catch (err) {
    console.error(`[stream] Error untuk id=${id}:`, err && err.message ? err.message : err);
    if (!res.headersSent) {
      return res.status(502).json({ error: 'Stream audio tidak ditemukan.' });
    }
    res.end();
  }
});

app.listen(PORT, () => {
  console.log(`Server jalan di port ${PORT}`);
});
                                    
