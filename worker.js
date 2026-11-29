const GEMINI_KEY = (process.env.GEMINI_KEY || '').trim();
const SB_URL = (process.env.SB_URL || '').trim().replace(/\/+$/, '');
const SB_KEY = (process.env.SB_KEY || '').trim();
const TG_TOKEN = (process.env.TG_TOKEN || '').trim();
const TG_CHAT_ID = (process.env.TG_CHAT_ID || '').trim();
const GAS_WEBHOOK = (process.env.GAS_WEBHOOK || '').trim();

const PERAN_STAF = {
  Sekretaris: 'Kamu adalah Sekretaris Eksekutif yang rapi, formal, dan cekatan. Kerjakan perintah user secara tuntas siap pakai.',
  Analis: 'Kamu adalah Analis Data & Perencana Strategis. Berikan analisis terstruktur, hitungan akurat, dan solusi praktis.',
  Kreator: 'Kamu adalah Direktur Kreatif & Copywriter handal. Buat konten, naskah video, atau materi komunikasi yang menarik.'
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isTextModelCandidate(modelObj) {
  const rawName = (modelObj.name || '').replace(/^models\//, '').toLowerCase();
  const methods = Array.isArray(modelObj.supportedGenerationMethods) ? modelObj.supportedGenerationMethods : [];
  if (!methods.includes('generateContent')) return false;

  const blockedTokens = [
    'tts',
    'audio',
    'imagen',
    'veo',
    'embedding',
    'aqa',
    'image',
    'live',
    'computer-use'
  ];

  if (blockedTokens.some((token) => rawName.includes(token))) {
    return false;
  }

  if (Array.isArray(modelObj.supportedResponseModalities) && modelObj.supportedResponseModalities.length > 0) {
    if (!modelObj.supportedResponseModalities.includes('TEXT')) {
      return false;
    }
  }

  return true;
}

async function kirimTelegram(pesan) {
  if (!TG_TOKEN || !TG_CHAT_ID) return;
  const teksAman = String(pesan || '').slice(0, 4000);
  await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: TG_CHAT_ID,
      text: teksAman
    })
  });
}

async function kirimGoogleWorkspace(payload) {
  if (!GAS_WEBHOOK) return;
  await fetch(GAS_WEBHOOK, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

async function cekPerintahTelegram() {
  if (!TG_TOKEN || !TG_CHAT_ID || !SB_URL || !SB_KEY) return;

  const res = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/getUpdates?limit=20`);
  const data = await res.json();
  if (!data.ok || !Array.isArray(data.result)) return;

  let maxUpdateId = 0;

  for (const item of data.result) {
    if (typeof item.update_id === 'number' && item.update_id > maxUpdateId) {
      maxUpdateId = item.update_id;
    }

    const msg = item.message;
    if (!msg || !msg.text) continue;
    if (String(msg.chat.id) !== String(TG_CHAT_ID)) continue;

    const rawText = msg.text.trim();
    if (!rawText.toLowerCase().startsWith('/kerja')) continue;

    let isiPerintah = rawText.replace(/^\/kerja(@\w+)?\s*/i, '').trim();
    if (!isiPerintah) continue;

    let stafTujuan = 'Sekretaris';
    const matchStaf = isiPerintah.match(/^@(sekretaris|analis|kreator)\s+/i);
    if (matchStaf) {
      const nama = matchStaf[1].toLowerCase();
      if (nama === 'analis') stafTujuan = 'Analis';
      else if (nama === 'kreator') stafTujuan = 'Kreator';
      else stafTujuan = 'Sekretaris';
      isiPerintah = isiPerintah.replace(matchStaf[0], '').trim();
    }

    const tagUnik = `[TG#${item.update_id}]`;
    const cekUrl = `${SB_URL}/rest/v1/tugas_ai?perintah=ilike.*${encodeURIComponent(tagUnik)}&select=id`;
    const cekRes = await fetch(cekUrl, {
      headers: {
        apikey: SB_KEY,
        Authorization: `Bearer ${SB_KEY}`
      }
    });
    const sudahAda = await cekRes.json();

    if (!Array.isArray(sudahAda) || sudahAda.length === 0) {
      await fetch(`${SB_URL}/rest/v1/tugas_ai`, {
        method: 'POST',
        headers: {
          apikey: SB_KEY,
          Authorization: `Bearer ${SB_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal'
        },
        body: JSON.stringify({
          staf_tujuan: stafTujuan,
          perintah: `${isiPerintah} ${tagUnik}`,
          status: 'Menunggu',
          aksi_eksternal: 'semua'
        })
      });
    }
  }

  // Konfirmasi offset agar update lama tidak menumpuk
  if (maxUpdateId > 0) {
    await fetch(`https://api.telegram.org/bot${TG_TOKEN}/getUpdates?offset=${maxUpdateId + 1}`);
  }
}

async function prosesDenganGemini(stafTujuan, perintah) {
  const peran = PERAN_STAF[stafTujuan] || PERAN_STAF.Sekretaris;
  const promptSistem = `${peran}\n\nKerjakan perintah Bos secara tuntas, rapi, dan siap pakai.\nJika perintah menyebutkan alamat email tujuan tertentu, tuliskan di baris paling pertama dengan format: TARGET_EMAIL: alamat@email.com`;

  const payload = {
    contents: [{
      parts: [{ text: `${promptSistem}\n\nPerintah Bos: ${perintah}` }]
    }]
  };

  const encodedKey = encodeURIComponent(GEMINI_KEY);
  const listRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodedKey}`);
  const listJson = await listRes.json();

  if (!listRes.ok) {
    throw new Error(`[ListModels HTTP ${listRes.status}] ${listJson.error?.message || 'API Key tidak valid atau ditolak.'}`);
  }

  const textModels = (listJson.models || [])
    .filter((m) => isTextModelCandidate(m))
    .map((m) => m.name.replace(/^models\//, ''));

  const preferredOrder = [
    'gemini-3.8-flash',
    'gemini-3.7-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-flash-latest',
    ...textModels
  ].filter((name, idx, arr) =>
    arr.indexOf(name) === idx &&
    (textModels.length === 0 || textModels.includes(name) || name === 'gemini-3.8-flash')
  );

  let detailError = '';

  for (let attempt = 0; attempt < 2; attempt++) {
    for (const modelName of preferredOrder) {
      const genRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodedKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }
      );

      const genJson = await genRes.json();

      if (genRes.ok) {
        const text = genJson.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) return text;
        detailError = `Respons kosong dari ${modelName}.`;
      } else {
        detailError = `[${modelName} HTTP ${genRes.status}] ${genJson.error?.message || 'Gagal memanggil model.'}`;
        if (![400, 404, 429, 503].includes(genRes.status)) {
          break;
        }
      }
    }

    if (attempt === 0) await sleep(1200);
  }

  throw new Error(detailError || 'Semua model gagal mengembalikan respons.');
}

async function jalankanKantor24Jam() {
  if (!SB_URL || !SB_KEY || !GEMINI_KEY) {
    console.error('Variabel lingkungan SB_URL, SB_KEY, atau GEMINI_KEY belum lengkap.');
    return;
  }

  await cekPerintahTelegram();

  const res = await fetch(`${SB_URL}/rest/v1/tugas_ai?status=eq.Menunggu&order=id.asc`, {
    headers: {
      apikey: SB_KEY,
      Authorization: `Bearer ${SB_KEY}`
    }
  });
  const antrean = await res.json();
  if (!Array.isArray(antrean) || antrean.length === 0) return;

  for (const tugas of antrean) {
    const stafTujuan = tugas.staf_tujuan || 'Sekretaris';
    const perintahBersih = String(tugas.perintah || '').replace(/\s*\[TG#\d+\]\s*$/, '').trim();
    const aksi = tugas.aksi_eksternal || 'semua';

    try {
      let hasil = await prosesDenganGemini(stafTujuan, perintahBersih);

      let emailTujuan = tugas.email_tujuan || '';
      const matchEmail = hasil.match(/TARGET_EMAIL:\s*([^\s\n]+)/i);
      if (matchEmail) {
        emailTujuan = matchEmail[1];
        hasil = hasil.replace(matchEmail[0], '').trim();
      }

      if (aksi === 'telegram' || aksi === 'semua') {
        await kirimTelegram(`✅ Laporan ${stafTujuan}\n📌 Tugas: ${perintahBersih}\n\n${hasil}`);
      }

      if (aksi === 'sheets' || aksi === 'email' || aksi === 'semua') {
        await kirimGoogleWorkspace({
          aksi,
          staf: stafTujuan,
          perintah: perintahBersih,
          hasil,
          email_tujuan: emailTujuan
        });
      }

      await fetch(`${SB_URL}/rest/v1/tugas_ai?id=eq.${tugas.id}`, {
        method: 'PATCH',
        headers: {
          apikey: SB_KEY,
          Authorization: `Bearer ${SB_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal'
        },
        body: JSON.stringify({
          status: 'Selesai',
          hasil_kerja: hasil
        })
      });
    } catch (err) {
      const pesanError = `Gagal memproses respons.\n${err.message}`;
      await fetch(`${SB_URL}/rest/v1/tugas_ai?id=eq.${tugas.id}`, {
        method: 'PATCH',
        headers: {
          apikey: SB_KEY,
          Authorization: `Bearer ${SB_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal'
        },
        body: JSON.stringify({
          status: 'Menunggu',
          hasil_kerja: pesanError
        })
      });
    }
  }
}

jalankanKantor24Jam();
