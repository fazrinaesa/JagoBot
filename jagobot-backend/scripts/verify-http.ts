/**
 * Uji endpoint HTTP sungguhan: daftar -> chat -> celah pengetahuan -> CSV.
 * Jalankan: npx tsx scripts/verify-http.ts
 */
import prisma from '../src/lib/prisma';

const BASE = 'http://localhost:5000/api';

let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean, detail?: any) => {
    if (ok) {
        pass += 1;
        console.log(`  PASS  ${name}`);
    } else {
        fail += 1;
        console.log(`  FAIL  ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
    }
};

const post = async (path: string, body: any, token?: string) => {
    const res = await fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
};

const get = async (path: string, token?: string) => {
    const res = await fetch(`${BASE}${path}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const text = await res.text();
    let body: any = null;
    try {
        body = JSON.parse(text);
    } catch {
        body = text;
    }
    return { status: res.status, body };
};

async function main() {
    const stamp = Date.now();
    const email = `http-${stamp}@example.test`;
    const password = 'UjiCoba123!';

    console.log('\n=== 1. Registrasi + login ===');
    const reg = await post('/auth/register', {
        nama_toko: 'Toko HTTP Uji',
        email,
        password,
        nama_lengkap: 'Pemilik HTTP',
    });
    console.log('  register:', reg.status, JSON.stringify(reg.body).slice(0, 100));
    check('registrasi berhasil', reg.status === 200 || reg.status === 201, reg.status);

    const login = await post('/auth/login', { email, password });
    const token = login.body?.token || login.body?.data?.token;
    check('login dapat token', Boolean(token), login.status);
    if (!token) {
        console.log('  isi login:', JSON.stringify(login.body).slice(0, 300));
        return;
    }

    // Beri langganan aktif: endpoint /chat/send dijaga gerbang langganan (402).
    // Ini menyiapkan kondisi uji, bukan mengubah kode aplikasi.
    const userId = reg.body?.userId;
    await prisma.subscription.create({
        data: {
            userId: Number(userId),
            planType: 'basic',
            status: 'active',
            startDate: new Date(),
            endDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
            dailyTokenQuota: 5000,
        },
    });
    console.log('  (langganan uji dibuat untuk userId ' + userId + ')');

    console.log('\n=== 2. Ambil bot milik akun ===');
    const bots = await get('/dashboard/user-bots', token);
    const botList = bots.body?.data || bots.body || [];
    console.log('  jumlah bot:', Array.isArray(botList) ? botList.length : 'n/a');
    const botId = Array.isArray(botList) && botList.length ? botList[0].id : null;
    check('punya bot default', Boolean(botId), botId);
    if (!botId) {
        console.log('  isi:', JSON.stringify(bots.body).slice(0, 300));
        return;
    }

    console.log('\n=== 3. Tambah pengetahuan ===');
    const kb = await post(
        '/knowledge/manual',
        {
            botId,
            title: 'Harga Kaos',
            content: '# Harga Kaos\nKaos polos Rp75.000 per pcs. Kaos sablon Rp95.000 per pcs.\n\n# Jam Operasional\nBuka Senin sampai Sabtu, pukul 08.00 sampai 17.00 WIB.',
        },
        token,
    );
    console.log('  knowledge/manual:', kb.status, JSON.stringify(kb.body).slice(0, 120));
    check('pengetahuan tersimpan', kb.status === 200 || kb.status === 201, kb.status);

    console.log('\n=== 4. Chat: pertanyaan yang ADA ===');
    const chat1 = await post(
        '/chat/send',
        { botId, message: 'harga kaos sablon berapa?', sessionKey: `http-${stamp}` },
        token,
    );
    const d1 = chat1.body?.data;
    console.log('  status:', chat1.status);
    console.log('  answerSource:', d1?.answerSource, '| answered:', d1?.answered);
    console.log('  balasan:', String(d1?.aiResponse || '').slice(0, 90));
    check('chat berhasil', chat1.status === 200, chat1.status);
    check('dijawab dari knowledge', d1?.answerSource === 'knowledge', d1?.answerSource);
    check('ditandai terjawab', d1?.answered === true);
    check('ada conversationId', typeof d1?.conversationId === 'number');

    console.log('\n=== 5. Chat: pertanyaan yang TIDAK ADA ===');
    const chat2 = await post(
        '/chat/send',
        { botId, message: 'apakah bisa kirim ke planet mars pakai roket?', sessionKey: `http-${stamp}` },
        token,
    );
    const d2 = chat2.body?.data;
    console.log('  answerSource:', d2?.answerSource, '| answered:', d2?.answered, '| failReason:', d2?.failReason);
    check('ditandai gagal', d2?.answered === false);
    check('alasan tercatat', d2?.failReason === 'no_knowledge', d2?.failReason);

    console.log('\n=== 6. Endpoint celah pengetahuan (UMKM) ===');
    const gaps = await get(`/knowledge/gaps?days=30`, token);
    console.log('  status:', gaps.status);
    const report = gaps.body?.data;
    console.log('  totals:', JSON.stringify(report?.totals));
    if (report?.questions?.length) {
        console.log('  pertanyaan gagal pertama:', report.questions[0].question);
        console.log('  alasan:', JSON.stringify(report.questions[0].reasons));
    }
    check('endpoint 200', gaps.status === 200, gaps.status);
    check('ada 1 topik gagal', report?.totals?.uniqueTopics === 1, report?.totals);
    check('pertanyaan tercatat', report?.questions?.[0]?.question?.includes('planet mars'));

    console.log('\n=== 7. Ringkasan celah ===');
    const sum = await get('/knowledge/gaps/summary?days=30', token);
    console.log('  ', JSON.stringify(sum.body?.data));
    check('ringkasan 200', sum.status === 200, sum.status);
    check('ringkasan hitung 1', sum.body?.data?.failed === 1, sum.body?.data);

    console.log('\n=== 8. Ekspor CSV ===');
    const csv = await get('/knowledge/gaps/export?days=30', token);
    const csvText = typeof csv.body === 'string' ? csv.body : JSON.stringify(csv.body);
    console.log('  status:', csv.status);
    console.log('  baris pertama:', csvText.split('\n')[0]?.slice(0, 90));
    check('CSV 200', csv.status === 200, csv.status);
    check('CSV punya header', csvText.includes('pertanyaan') && csvText.includes('jumlah'));
    check('CSV memuat pertanyaan', csvText.includes('planet mars'));

    console.log('\n=== 9. Endpoint admin DITOLAK untuk user biasa ===');
    const adm = await get('/admin/knowledge-gaps?days=30', token);
    console.log('  status:', adm.status);
    check('ditolak 403', adm.status === 403, adm.status);

    console.log('\n=== 10. Tanpa token ditolak ===');
    const noAuth = await get('/knowledge/gaps?days=30');
    console.log('  status:', noAuth.status);
    check('ditolak 401/403', noAuth.status === 401 || noAuth.status === 403, noAuth.status);

    console.log('\n════════════════════════════════');
    console.log(`  LULUS: ${pass}   GAGAL: ${fail}`);
    console.log('════════════════════════════════\n');
}

main().catch((e) => {
    console.error('Uji gagal:', e);
    process.exitCode = 1;
});
