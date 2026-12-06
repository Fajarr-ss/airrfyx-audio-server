const express = require('express');
const cors = require('cors');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);
const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors());

app.get('/health', (req, res) => {
  res.json({ ok: true });
});

app.get('/debug', async (req, res) => {
  const id = (req.query.id || 'dQw4w9WgXcQ').trim();
  const watchUrl = `https://www.youtube.com/watch?v=${id}`;

  try {
    const { stdout, stderr } = await execFileAsync(
      'yt-dlp',
      [
        '--verbose',
        '-f',
        'bestaudio[ext=m4a]/bestaudio/best',
        '--extractor-args',
        'youtube:player_client=android,web_safari,web',
        '--no-check-certificates',
        '-g',
        '--no-playlist',
        watchUrl
      ],
      { timeout: 30000, maxBuffer: 1024 * 1024 * 10 }
    );

    res.json({ ok: true, stdout, stderr });
  } catch (err) {
    res.status(500).json({
      ok: false,
      message: err.message,
      code: err.code,
      stderr: err.stderr || null,
      stdout: err.stdout || null
    });
  }
});

async function resolveAudioUrl(videoId) {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const args = [
    '-f',
    'bestaudio[ext=m4a]/bestaudio/best',
    '--extractor-args',
    'youtube:player_client=android,web_safari,web',
    '--no-check-certificates',
    '-g',
    '--no-playlist',
    '--no-warnings',
    watchUrl
  ];

  const { stdout } = await execFileAsync('yt-dlp', args, {
    timeout: 30000,
    maxBuffer: 1024 * 1024 * 10
  });

  const directUrl = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.startsWith('http'));

  if (!directUrl) {
    throw new Error('URL audio tidak ditemukan dari yt-dlp');
  }

  return directUrl;
}

app.get('/stream', async (req, res) => {
  const id = (req.query.id || '').trim();
  if (!id || !/^[\w-]{11}$/.test(id)) {
    return res.status(400).json({ error: 'Parameter id tidak valid' });
  }

  try {
    const audioUrl = await resolveAudioUrl(id);
    const upstreamHeaders = {
      'User-Agent': 'com.google.android.youtube/19.29.37 (Linux; U; Android 14) gzip'
    };

    if (req.headers.range) {
      upstreamHeaders.Range = req.headers.range;
    }

    const upstream = await fetch(audioUrl, { headers: upstreamHeaders });
    if (!upstream.ok || !upstream.body) {
      console.error(`[stream] Gagal fetch audio ${id}: HTTP ${upstream.status}`);
      return res.status(502).json({ error: 'Stream audio tidak ditemukan.' });
    }

    const contentType = upstream.headers.get('content-type') || 'audio/mp4';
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
    console.error(`[stream] Error untuk id=${id}:`, err && err.stderr ? err.stderr : err);
    if (!res.headersSent) {
      return res.status(502).json({ error: 'Stream audio tidak ditemukan.' });
    }
    res.end();
  }
});

app.listen(PORT, () => {
  console.log(`Server jalan di port ${PORT}`);
});
