const GEMINI_KEY = process.env.GEMINI_KEY;
const SB_URL = process.env.SB_URL;
const SB_KEY = process.env.SB_KEY;

async function jalankanPekerja24Jam() {
  // 1. Ambil semua tugas berstatus 'Menunggu' dari Supabase
  const res = await fetch(`${SB_URL}/rest/v1/tugas_ai?status=eq.Menunggu`, {
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }
  });
  const antrean = await res.json();

  for (const tugas of antrean) {
    // 2. Proses perintah dengan Gemini API
    const aiRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `Peran kamu: ${tugas.staf_tujuan}. Kerjakan perintah ini: ${tugas.perintah}` }] }]
      })
    });
    const aiData = await aiRes.json();
    const hasil = aiData.candidates?.[0]?.content?.parts?.[0]?.text || 'Selesai tanpa catatan.';

    // 3. Simpan hasil kerja kembali ke Supabase
    await fetch(`${SB_URL}/rest/v1/tugas_ai?id=eq.${tugas.id}`, {
      method: 'PATCH',
      headers: {
        apikey: SB_KEY,
        Authorization: `Bearer ${SB_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ status: 'Selesai', hasil_kerja: hasil })
    });
  }
}

jalankanPekerja24Jam();
