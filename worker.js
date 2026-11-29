const GEMINI_KEY = process.env.GEMINI_KEY;
const SB_URL = process.env.SB_URL;
const SB_KEY = process.env.SB_KEY;
const TG_TOKEN = process.env.TG_TOKEN;
const TG_CHAT_ID = process.env.TG_CHAT_ID;
const GAS_WEBHOOK = process.env.GAS_WEBHOOK; // URL Google Apps Script

// Fungsi mengirim laporan ke Telegram
async function kirimTelegram(pesan) {
  if (!TG_TOKEN || !TG_CHAT_ID) return;
  await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: TG_CHAT_ID,
      text: pesan.substring(0, 4000), // Batas maksimal karakter Telegram
      parse_mode: 'Markdown'
    })
  });
}

// Fungsi mengirim data ke Google Sheets & Gmail via Apps Script
async function kirimGoogleWorkspace(payload) {
  if (!GAS_WEBHOOK) return;
  await fetch(GAS_WEBHOOK, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

// Cek apakah ada perintah baru yang dikirim Bos langsung lewat Telegram
async function cekPerintahTelegram() {
  if (!TG_TOKEN || !TG_CHAT_ID) return;
  const res = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/getUpdates?offset=-5`);
  const data = await res.json();
  if (!data.ok) return;

  for (const item of data.result) {
    const msg = item.message;
    if (!msg || String(msg.chat.id) !== String(TG_CHAT_ID) || !msg.text) continue;
    
    // Format perintah dari Telegram: "/kerja [Perintah]"
    if (msg.text.startsWith('/kerja ')) {
      const perintahBaru = msg.text.replace('/kerja ', '').trim();
      // Cek apakah update_id sudah pernah diproses di Supabase
      const cek = await fetch(`${SB_URL}/rest/v1/tugas_ai?perintah=ilike.*${encodeURIComponent('[TG#' + item.update_id + ']')}`, {
        headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }
      });
      const ada = await cek.json();
      if (ada.length === 0) {
        await fetch(`${SB_URL}/rest/v1/tugas_ai`, {
          method: 'POST',
          headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            staf_tujuan: 'Sekretaris',
            perintah: `${perintahBaru} [TG#${item.update_id}]`,
            status: 'Menunggu',
            aksi_eksternal: 'semua'
          })
        });
      }
    }
  }
}

async function jalankanKantor24Jam() {
  await cekPerintahTelegram();

  // 1. Ambil semua tugas berstatus 'Menunggu'
  const res = await fetch(`${SB_URL}/rest/v1/tugas_ai?status=eq.Menunggu`, {
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }
  });
  const antrean = await res.json();

  for (const tugas of antrean) {
    // 2. Minta Gemini menentukan detail eksekusi & mengerjakan tugas
    const promptSistem = `Kamu adalah staf AI (${tugas.staf_tujuan}) di Kantor 3D AI. 
Kerjakan perintah Bos secara tuntas, rapi, dan siap pakai.
Jika perintah menyebutkan alamat email tujuan tertentu, tuliskan di baris paling pertama dengan format: TARGET_EMAIL: alamat@email.com`;

    const aiRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${promptSistem}\n\nPerintah: ${tugas.perintah}` }] }]
      })
    });
    const aiData = await aiRes.json();
    let hasil = aiData.candidates?.[0]?.content?.parts?.[0]?.text || 'Gagal memproses.';

    // Deteksi jika ada target email spesifik di dalam perintah/hasil
    let emailTujuan = tugas.email_tujuan || '';
    const matchEmail = hasil.match(/TARGET_EMAIL:\s*([^\s\n]+)/i);
    if (matchEmail) {
      emailTujuan = matchEmail[1];
      hasil = hasil.replace(matchEmail[0], '').trim();
    }

    // 3. Eksekusi Aksi Nyata (Telegram, Sheets, Gmail)
    const aksi = tugas.aksi_eksternal || 'semua';
    if (aksi === 'telegram' || aksi === 'semua') {
      await kirimTelegram(`✅ *Laporan ${tugas.staf_tujuan}*\n📌 *Tugas:* ${tugas.perintah}\n\n${hasil}`);
    }
    if (aksi === 'sheets' || aksi === 'email' || aksi === 'semua') {
      await kirimGoogleWorkspace({
        aksi: aksi,
        staf: tugas.staf_tujuan,
        perintah: tugas.perintah,
        hasil: hasil,
        email_tujuan: emailTujuan
      });
    }

    // 4. Perbarui status tugas menjadi 'Selesai' di Supabase
    await fetch(`${SB_URL}/rest/v1/tugas_ai?id=eq.${tugas.id}`, {
      method: 'PATCH',
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'Selesai', hasil_kerja: hasil })
    });
  }
}

jalankanKantor24Jam();
