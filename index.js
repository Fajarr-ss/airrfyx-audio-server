const express = require('express');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors());

app.get('/health', (req, res) => {
  res.json({ ok: true });
});

app.get('/stream', async (req, res) => {
  const id = (req.query.id || '').trim();
  if (!id || !/^[\w-]{11}$/.test(id)) {
    return res.status(400).json({ error: 'Parameter id tidak valid' });
  }

  return res.status(501).json({
    error: 'Resolver audio belum dihubungkan di server ini.'
  });
});

app.listen(PORT, () => {
  console.log(`Server jalan di port ${PORT}`);
});
