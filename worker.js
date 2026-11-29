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

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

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
  if (!TG_TOKEN || !TG_CHAT_ID) {
    console.warn('TG_TOKEN atau TG_CHAT_ID belum diatur.');
    return;
  }
  const teksAman = String(pesan || '').slice(0, 4000);
  const res = await fetchWithTimeout(
    `https://api.telegram.org/bot${TG_TOKEN}/sendMessage`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: TG_CHAT_ID,
        text: teksAman
      })
    },
    10000
  );
  const json = await res.json();
  if (!res.ok || !json.ok) {
    throw new Error(`Telegram API gagal: ${json.description || res.status}`);
  }
}

async function kirimGoogleWorkspace(payload) {
  if (!GAS_WEBHOOK) {
    console.warn('GAS_WEBHOOK belum diatur.');
    return;
  }
  const res = await fetchWithTimeout(
    GAS_WEBHOOK,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    },
    15000
  );
  if (!res.ok) {
    throw new Error(`GAS Webhook HTTP ${res.status}`);
  }
}

async function perbaruiStatusTugas(id, patchData) {
  const res = await fetchWithTimeout(
    `${SB_URL}/rest/v1/tugas_ai?id=eq.${id}`,
    {
      method: 'PATCH',
      headers: {
        apikey: SB_KEY,
        Authorization: `Bearer ${SB_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal'
      },
      body: JSON.stringify(patchData)
    },
    10000
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gagal update tugas #${id} di Supabase: ${res.status} ${errText}`);
  }
}

async function cekPerintahTelegram() {
  if (!TG_TOKEN || !TG_CHAT_ID || !SB_URL || !SB_KEY) return;

  const res = await fetchWithTimeout(`https://api.telegram.org/bot${TG_TOKEN}/getUpdates?limit=20`, {}, 10000);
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
    const cekRes = await fetchWithTimeout(
      cekUrl,
      {
        headers: {
          apikey: SB_KEY,
          Authorization: `Bearer ${SB_KEY}`
        }
      },
      10000
    );
    const sudahAda = await cekRes.json();

    if (!Array.isArray(sudahAda) || sudahAda.length === 0) {
      await fetchWithTimeout(
        `${SB_URL}/rest/v1/tugas_ai`,
        {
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
        },
        10000
      );
    }
  }

  if (maxUpdateId > 0) {
    await fetchWithTimeout(`https://api.telegram.org/bot${TG_TOKEN}/getUpdates?offset=${maxUpdateId + 1}`, {}, 10000);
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
  const listRes = await fetchWithTimeout(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodedKey}`,
    {},
    10000
  );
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

  for (const modelName of preferredOrder) {
    try {
      const genRes = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodedKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        },
        15000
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
    } catch (modelErr) {
      detailError = modelErr.name === 'AbortError'
        ? `[${modelName} Timeout] Respons melebihi batas waktu 15 detik.`
        : `[${modelName}] ${modelErr.message}`;
    }
  }

  await sleep(500);
  throw new Error(detailError || 'Semua model gagal mengembalikan respons.');
}

async function jalankanKantor24Jam() {
  if (!SB_URL || !SB_KEY || !GEMINI_KEY) {
    console.error('Variabel lingkungan SB_URL, SB_KEY, atau GEMINI_KEY belum lengkap.');
    return;
  }

  await cekPerintahTelegram();

  const res = await fetchWithTimeout(
    `${SB_URL}/rest/v1/tugas_ai?status=eq.Menunggu&order=id.asc`,
    {
      headers: {
        apikey: SB_KEY,
        Authorization: `Bearer ${SB_KEY}`
      }
    },
    10000
  );
  const antrean = await res.json();
  if (!Array.isArray(antrean) || antrean.length === 0) {
    console.log('Tidak ada tugas berstatus Menunggu.');
    return;
  }

  for (const tugas of antrean) {
    const stafTujuan = tugas.staf_tujuan || 'Sekretaris';
    const perintahBersih = String(tugas.perintah || '').replace(/\s*\[TG#\d+\]\s*$/, '').trim();
    const aksi = tugas.aksi_eksternal || 'semua';

    await perbaruiStatusTugas(tugas.id, { status: 'Dikerjakan' });

    try {
      let hasil = await prosesDenganGemini(stafTujuan, perintahBersih);

      let emailTujuan = tugas.email_tujuan || '';
      const matchEmail = hasil.match(/TARGET_EMAIL:\s*([^\s\n]+)/i);
      if (matchEmail) {
        emailTujuan = matchEmail[1];
        hasil = hasil.replace(matchEmail[0], '').trim();
      }

      const catatanEksternal = [];

      if (aksi === 'telegram' || aksi === 'semua') {
        try {
          await kirimTelegram(`✅ Laporan ${stafTujuan}\n📌 Tugas: ${perintahBersih}\n\n${hasil}`);
          catatanEksternal.push('Telegram: terkirim');
        } catch (tgErr) {
          console.error(tgErr.message);
          catatanEksternal.push(`Telegram gagal: ${tgErr.message}`);
        }
      }

      if (aksi === 'sheets' || aksi === 'email' || aksi === 'semua') {
        try {
          await kirimGoogleWorkspace({
            aksi,
            staf: stafTujuan,
            perintah: perintahBersih,
            hasil,
            email_tujuan: emailTujuan
          });
          catatanEksternal.push(`Google Workspace (${aksi}): terkirim`);
        } catch (gasErr) {
          console.error(gasErr.message);
          catatanEksternal.push(`Google Workspace gagal: ${gasErr.message}`);
        }
      }

      const hasilFinal = catatanEksternal.length > 0
        ? `${hasil}\n\n---\nStatus pengiriman: ${catatanEksternal.join(' | ')}`
        : hasil;

      await perbaruiStatusTugas(tugas.id, {
        status: 'Selesai',
        hasil_kerja: hasilFinal
      });
    } catch (err) {
      const pesanError = `Gagal memproses respons.\n${err.message}`;
      console.error(pesanError);
      await perbaruiStatusTugas(tugas.id, {
        status: 'Menunggu',
        hasil_kerja: pesanError
      });
    }
  }
}

jalankanKantor24Jam();
