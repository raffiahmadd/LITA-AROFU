import { initializeApp } from "https://www.gstatic.com/firebasejs/12.15.0/firebase-app.js";
import {
    getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, GoogleAuthProvider,
    signInWithPopup, onAuthStateChanged, signOut, setPersistence, browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/12.15.0/firebase-auth.js";
import {
    getFirestore, doc, setDoc, getDoc, collection, addDoc, onSnapshot, query, orderBy,
    updateDoc, serverTimestamp, arrayUnion, limit, getDocs
} from "https://www.gstatic.com/firebasejs/12.15.0/firebase-firestore.js";
const firebaseConfig = {
    apiKey: "AIzaSyCK6A05U0FuizAKzMv9neofbGdzhsX89Rk",
    authDomain: "litaarofu-5d6c8.firebaseapp.com",
    projectId: "litaarofu-5d6c8",
    storageBucket: "litaarofu-5d6c8.firebasestorage.app",
    messagingSenderId: "1085524706737",
    appId: "1:1085524706737:web:8c33a8ca8c403145f3e990"
};

const appFb = initializeApp(firebaseConfig);
const auth = getAuth(appFb);
const db = getFirestore(appFb);

const AppState = {
    currentUser: null, userData: null,
    currentRoomId: null, currentRoomType: null,
    unsubscribeChat: null, unsubscribeCampaigns: null, unsubscribeTimeline: null,
    chartInstance: null,
    raosContext: 'daily', raosTurn: 0, raosTranscript: [],
    activeTabRembug: 'all', activeTabSesrawung: 'all',
    campaigns: [],
    createType: 'rembug',
    pendingJoinId: null,
    chatImageFile: null
};

const els = {
    loader: document.getElementById('app-loader'), nav: document.getElementById('main-nav'),
    views: document.querySelectorAll('.view')
};

// ==========================================
// UTIL: escaping
// ==========================================
function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

// ==========================================
// IMAGE HANDLING WITHOUT FIREBASE STORAGE
// Compress images client-side and store as Base64 directly
// inside the Firestore document (works on the free Spark plan).
// ==========================================
function compressImageToBase64(file, maxDim = 700, quality = 0.7) {
    return new Promise((resolve, reject) => {
        if (!file.type.startsWith('image/')) { reject(new Error('File yang dipilih bukan gambar.')); return; }
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                let { width, height } = img;
                if (width > maxDim || height > maxDim) {
                    if (width > height) { height = Math.round(height * (maxDim / width)); width = maxDim; }
                    else { width = Math.round(width * (maxDim / height)); height = maxDim; }
                }
                const canvas = document.createElement('canvas');
                canvas.width = width; canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL('image/jpeg', quality));
            };
            img.onerror = () => reject(new Error('Gagal membaca gambar.'));
            img.src = e.target.result;
        };
        reader.onerror = () => reject(new Error('Gagal membaca file.'));
        reader.readAsDataURL(file);
    });
}

function base64SizeKB(base64str) {
    return Math.round((base64str.length * 3 / 4) / 1024);
}

// Firestore documents have a hard 1 MiB limit — keep compressed images
// safely under that so avatars, chat images, and QRIS never fail to save.
const MAX_IMAGE_KB = 650;

// ==========================================
// TOAST SYSTEM (replaces alert())
// ==========================================
function toast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const div = document.createElement('div');
    div.className = `toast ${type}`;
    const iconName = type === 'success' ? 'check-circle' : type === 'error' ? 'alert-circle' : 'info';
    div.innerHTML = `<i data-lucide="${iconName}" class="toast-icon" style="width:18px;height:18px"></i><span>${esc(message)}</span><button class="toast-close" type="button"><i data-lucide="x" style="width:14px;height:14px"></i></button>`;
    container.appendChild(div);
    lucide.createIcons();
    const remove = () => { div.classList.add('toast-out'); setTimeout(() => div.remove(), 200); };
    div.querySelector('.toast-close').addEventListener('click', remove);
    setTimeout(remove, 4200);
}

// ==========================================
// CONFIRM MODAL SYSTEM (replaces confirm())
// ==========================================
function showConfirm({ title = 'Konfirmasi', message = 'Apakah kamu yakin?', confirmText = 'Ya, Lanjutkan', danger = true } = {}) {
    return new Promise((resolve) => {
        const modal = document.getElementById('confirm-modal');
        document.getElementById('confirm-title').textContent = title;
        document.getElementById('confirm-message').textContent = message;
        const okBtn = document.getElementById('btn-confirm-ok');
        const cancelBtn = document.getElementById('btn-confirm-cancel');
        okBtn.textContent = confirmText;
        okBtn.className = danger ? 'btn-danger w-100' : 'btn-primary w-100';
        modal.classList.remove('hidden');

        const cleanup = (result) => {
            modal.classList.add('hidden');
            okBtn.removeEventListener('click', onOk);
            cancelBtn.removeEventListener('click', onCancel);
            resolve(result);
        };
        const onOk = () => cleanup(true);
        const onCancel = () => cleanup(false);
        okBtn.addEventListener('click', onOk);
        cancelBtn.addEventListener('click', onCancel);
    });
}

// ==========================================
// ROUTING & THEME
// ==========================================
function navigate(viewId) {
    els.views.forEach(v => { v.classList.add('hidden'); v.classList.remove('active'); });
    const target = document.getElementById(`view-${viewId}`);
    if (target) { target.classList.remove('hidden'); void target.offsetWidth; target.classList.add('active'); }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    document.getElementById('nav-links').classList.remove('open');
    if (viewId === 'rumangsa') { initChart(); loadDashboardActivities(); }
    if (viewId === 'admin') renderAdminPending();
    if (viewId === 'rembug' || viewId === 'sesrawung') renderCampaignLists();
    if (viewId === 'raos') resetRaosView();
}

document.querySelectorAll('[data-target]').forEach(el => {
    el.addEventListener('click', (e) => { e.preventDefault(); navigate(e.currentTarget.getAttribute('data-target')); });
});
document.getElementById('btn-hamburger').addEventListener('click', () => document.getElementById('nav-links').classList.toggle('open'));
document.getElementById('themeToggle').addEventListener('click', () => {
    const current = document.body.getAttribute('data-theme');
    document.body.setAttribute('data-theme', current === 'dark' ? 'light' : 'dark');
    if (document.getElementById('view-rumangsa').classList.contains('active')) initChart();
});

// ==========================================
// AUTH & PROFILE
// ==========================================
document.querySelectorAll('.auth-tab').forEach(tab => {
    tab.addEventListener('click', () => {
        document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        const isReg = tab.dataset.mode === 'register';
        document.getElementById('group-confirm-pass').classList.toggle('hidden', !isReg);
        document.getElementById('group-username').classList.toggle('hidden', !isReg);
        document.getElementById('auth-username').required = isReg;
        document.getElementById('auth-pass-confirm').required = isReg;
        document.getElementById('btn-auth-submit').textContent = isReg ? 'Daftar' : 'Masuk ke Ekosistem';
        document.getElementById('auth-error').classList.add('hidden');
    });
});

document.getElementById('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('auth-email').value.trim();
    const pass = document.getElementById('auth-pass').value;
    const isReg = document.querySelector('.auth-tab.active').dataset.mode === 'register';
    const errorBox = document.getElementById('auth-error');
    errorBox.classList.add('hidden');

    try {
        await setPersistence(auth, browserLocalPersistence);
        if (isReg) {
            const username = document.getElementById('auth-username').value.trim().toLowerCase().replace(/\s+/g, '');
            if (!username) throw new Error("Username wajib diisi.");
            if (pass !== document.getElementById('auth-pass-confirm').value) throw new Error("Konfirmasi password tidak cocok.");
            const userCred = await createUserWithEmailAndPassword(auth, email, pass);
            await setDoc(doc(db, "users", userCred.user.uid), {
                uid: userCred.user.uid, email, username: `@${username}`, name: username, bio: "",
                avatar: "", role: 'user', harmonyIndex: 50, streak: 0, badge: 'Pemula', lastReflectionDate: null
            });
        } else {
            await signInWithEmailAndPassword(auth, email, pass);
        }
    } catch (err) {
        errorBox.textContent = translateAuthError(err);
        errorBox.classList.remove('hidden');
    }
});

function translateAuthError(err) {
    const code = err.code || '';
    if (code.includes('email-already-in-use')) return 'Email sudah terdaftar. Silakan masuk.';
    if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) return 'Email atau password salah.';
    if (code.includes('weak-password')) return 'Password terlalu lemah (minimal 6 karakter).';
    return err.message || 'Terjadi kesalahan, coba lagi.';
}

document.getElementById('btn-google-login').addEventListener('click', async () => {
    try {
        const provider = new GoogleAuthProvider();
        await setPersistence(auth, browserLocalPersistence);
        await signInWithPopup(auth, provider);
    } catch (err) {
        toast('Gagal masuk dengan Google: ' + translateAuthError(err), 'error');
    }
});

document.getElementById('btn-logout').addEventListener('click', async () => {
    const ok = await showConfirm({ title: 'Keluar Akun', message: 'Yakin ingin keluar dari LITA\'AROFU.ID?', confirmText: 'Keluar', danger: true });
    if (ok) await signOut(auth);
});

onAuthStateChanged(auth, async (user) => {
    if (user) {
        AppState.currentUser = user;
        try {
            const userSnap = await getDoc(doc(db, "users", user.uid));
            if (!userSnap.exists()) {
                const autoUsername = `@user${Math.floor(Math.random() * 10000)}`;
                await setDoc(doc(db, "users", user.uid), {
                    uid: user.uid, email: user.email, username: autoUsername, name: user.displayName || "Pengguna",
                    bio: "", avatar: user.photoURL || "", role: 'user', harmonyIndex: 50, streak: 0, badge: 'Pemula', lastReflectionDate: null
                });
                AppState.userData = (await getDoc(doc(db, "users", user.uid))).data();
            } else {
                AppState.userData = userSnap.data();
            }
            updateProfileUI();
            els.nav.classList.remove('hidden');
            document.getElementById('nav-admin').classList.toggle('hidden', AppState.userData.role !== 'developer');
            attachCampaignsListener();
            navigate(AppState.userData.role === 'developer' ? 'admin' : 'home');
        } catch (e) {
            console.error(e);
            toast('Gagal memuat data akun.', 'error');
        }
        els.loader.classList.add('hidden');
    } else {
        AppState.currentUser = null;
        AppState.userData = null;
        if (AppState.unsubscribeCampaigns) { AppState.unsubscribeCampaigns(); AppState.unsubscribeCampaigns = null; }
        els.loader.classList.add('hidden');
        els.nav.classList.add('hidden');
        navigate('auth');
    }
});

function updateProfileUI() {
    const u = AppState.userData;
    const avatarUrl = u.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(u.username.replace('@', ''))}&background=17B890&color=fff`;
    document.getElementById('nav-avatar').src = avatarUrl;
    document.getElementById('nav-username').innerText = u.username;
    document.getElementById('nav-rolebadge').innerText = u.role.toUpperCase();

    document.getElementById('profile-avatar').src = avatarUrl;
    document.getElementById('profile-name').innerText = u.name || u.username;
    document.getElementById('profile-username').innerText = u.email;
    document.getElementById('profile-role').innerText = u.role.toUpperCase();
    document.getElementById('prof-fullname').value = u.name || "";
    document.getElementById('prof-bio').value = u.bio || "";

    document.getElementById('stat-harmony').innerText = `${u.harmonyIndex ?? 50}%`;
    document.getElementById('stat-streak').innerText = `${u.streak ?? 0} Hari`;
    document.getElementById('stat-badge').innerText = u.badge || 'Pemula';
}

document.getElementById('upload-avatar').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
        toast('Memproses foto profil...', 'info');
        const base64 = await compressImageToBase64(file, 320, 0.7);
        if (base64SizeKB(base64) > MAX_IMAGE_KB) throw new Error('Ukuran foto masih terlalu besar setelah dikompres. Coba foto lain.');
        await updateDoc(doc(db, "users", AppState.currentUser.uid), { avatar: base64 });
        AppState.userData.avatar = base64;
        updateProfileUI();
        toast('Foto profil berhasil diperbarui.', 'success');
    } catch (err) {
        toast('Gagal memperbarui foto: ' + err.message, 'error');
    }
    e.target.value = '';
});

document.getElementById('profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('prof-fullname').value.trim();
    const bio = document.getElementById('prof-bio').value.trim();
    try {
        await updateDoc(doc(db, "users", AppState.currentUser.uid), { name, bio });
        AppState.userData.name = name; AppState.userData.bio = bio;
        updateProfileUI();
        toast('Profil berhasil disimpan.', 'success');
    } catch (err) {
        toast('Gagal menyimpan profil: ' + err.message, 'error');
    }
});

// ==========================================
// 1. RAOS - SOCRATIC ENGINE + NAVIGATION
// ==========================================
const SocraticEngine = {
    label(type) {
        if (type === 'news') return 'Pasca Berita Sensitif';
        if (type === 'dialogue') return 'Pasca REMBUG';
        return 'Jurnal Harian';
    },
    startMsg(type) {
        if (type === 'news') return "Emosi apa yang paling kuat kamu rasakan setelah membaca berita tadi?";
        if (type === 'dialogue') return "Apa satu hal baru atau prasangka yang berubah setelah kamu mengikuti dialog (REMBUG) tadi?";
        return "Rahayu. Bagaimana perasaanmu hari ini? Adakah sesuatu yang mengganjal?";
    },
    process(text, turn) {
        const t = text.toLowerCase();
        if (turn >= 3) return "END";
        if (t.includes("benci") || t.includes("marah") || t.includes("kesal")) {
            return "Perasaan marah merupakan hal yang wajar. Sebelum mengambil kesimpulan, mari kita mengenali: Apakah rasa itu muncul dari pengalaman pribadimu, atau dari tindakan sekelompok orang yang mungkin tidak mewakili semuanya?";
        }
        if (t.includes("takut") || t.includes("khawatir") || t.includes("sedih")) {
            return "Wajar merasa demikian. Apakah kamu merasa ekspektasimu tidak sejalan dengan realita yang terjadi?";
        }
        if (turn === 1) return "Menarik. Bagaimana menurutmu cara pandang ini akan mempengaruhi caramu berinteraksi dengan orang lain besok?";
        return "Jika ada orang yang tidak setuju dengan pandanganmu barusan, bagaimana kamu akan merespons mereka agar tetap damai?";
    }
};

function resetRaosView() {
    document.getElementById('raos-scenarios').classList.remove('hidden');
    document.getElementById('raos-active-session').classList.add('hidden');
    document.getElementById('raos-history-session').classList.add('hidden');
}

document.querySelectorAll('.raos-trigger').forEach(el => {
    el.addEventListener('click', () => startRaosSession(el.dataset.type));
});

function startRaosSession(type) {
    AppState.raosContext = type;
    AppState.raosTurn = 0;
    AppState.raosTranscript = [];
    document.getElementById('raos-scenarios').classList.add('hidden');
    document.getElementById('raos-history-session').classList.add('hidden');
    document.getElementById('raos-active-session').classList.remove('hidden');
    document.getElementById('raos-session-title').textContent = SocraticEngine.label(type);
    document.getElementById('raos-chat-history').innerHTML = '';
    appendRAOS('bot', SocraticEngine.startMsg(type));
}

// Back to RAOS main menu (keeps history if user wants to switch scenario)
document.getElementById('btn-raos-back-main').addEventListener('click', async () => {
    if (AppState.raosTurn > 0) {
        const ok = await showConfirm({ title: 'Kembali ke Menu RAOS', message: 'Sesi refleksi yang sedang berjalan akan dibatalkan. Lanjutkan?', confirmText: 'Ya, Kembali', danger: false });
        if (!ok) return;
    }
    resetRaosView();
});

// Cancel session entirely
document.getElementById('btn-raos-cancel').addEventListener('click', async () => {
    const ok = await showConfirm({ title: 'Batalkan Sesi Refleksi', message: 'Refleksi yang belum selesai tidak akan disimpan. Yakin ingin membatalkan?', confirmText: 'Batalkan Sesi', danger: true });
    if (ok) { resetRaosView(); toast('Sesi refleksi dibatalkan.', 'info'); }
});

document.getElementById('btn-raos-send').addEventListener('click', sendRaosMessage);
document.getElementById('raos-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendRaosMessage(); }
});

function sendRaosMessage() {
    const input = document.getElementById('raos-input');
    const text = input.value.trim();
    if (!text) return;

    appendRAOS('user', text);
    AppState.raosTranscript.push({ role: 'user', text });
    input.value = '';
    AppState.raosTurn++;

    setTimeout(async () => {
        const resp = SocraticEngine.process(text, AppState.raosTurn);
        if (resp === "END") {
            await finishRaosSession();
        } else {
            appendRAOS('bot', resp);
            AppState.raosTranscript.push({ role: 'bot', text: resp });
        }
    }, 700);
}

async function finishRaosSession() {
    appendRAOS('bot', 'Terima kasih sudah meluangkan waktu untuk berefleksi. Sampai jumpa di sesi berikutnya. 🙏');
    try {
        await addDoc(collection(db, 'users', AppState.currentUser.uid, 'reflections'), {
            type: AppState.raosContext,
            label: SocraticEngine.label(AppState.raosContext),
            messages: AppState.raosTranscript,
            createdAt: serverTimestamp()
        });

        const today = new Date().toDateString();
        const u = AppState.userData;
        const newStreak = u.lastReflectionDate === today ? (u.streak || 0) : (u.streak || 0) + 1;
        const newHarmony = Math.min(100, (u.harmonyIndex || 50) + 2);
        const newBadge = newStreak >= 14 ? 'Pengayom' : newStreak >= 7 ? 'Perembug' : newStreak >= 3 ? 'Pemawas Diri' : 'Pemula';
        await updateDoc(doc(db, 'users', AppState.currentUser.uid), {
            streak: newStreak, harmonyIndex: newHarmony, badge: newBadge, lastReflectionDate: today
        });
        AppState.userData = { ...u, streak: newStreak, harmonyIndex: newHarmony, badge: newBadge, lastReflectionDate: today };
        updateProfileUI();
        toast('Refleksi tersimpan. Indeks harmonimu naik!', 'success');
    } catch (err) {
        console.error(err);
        toast('Refleksi selesai, namun gagal disimpan ke riwayat.', 'error');
    }
    setTimeout(() => resetRaosView(), 1600);
}

function appendRAOS(sender, text) {
    const cont = document.getElementById('raos-chat-history');
    const div = document.createElement('div');
    div.className = `message ${sender} fade-in-up`;
    const avatar = sender === 'user' ? document.getElementById('nav-avatar').src : 'https://ui-avatars.com/api/?name=AI&background=17B890&color=fff';
    div.innerHTML = `<img src="${avatar}" class="chat-avatar"><div class="msg-content"><div class="msg-bubble">${esc(text)}</div></div>`;
    cont.appendChild(div);
    cont.scrollTop = cont.scrollHeight;
}

document.getElementById('btn-raos-history').addEventListener('click', async () => {
    document.getElementById('raos-scenarios').classList.add('hidden');
    document.getElementById('raos-active-session').classList.add('hidden');
    document.getElementById('raos-history-session').classList.remove('hidden');
    await loadRaosHistory();
});
document.getElementById('btn-raos-back').addEventListener('click', resetRaosView);

async function loadRaosHistory() {
    const list = document.getElementById('raos-history-list');
    list.innerHTML = `<div class="empty-state w-100 col-span-2 text-center p-4"><p class="text-muted">Memuat riwayat...</p></div>`;
    try {
        const q = query(collection(db, 'users', AppState.currentUser.uid, 'reflections'), orderBy('createdAt', 'desc'), limit(20));
        const snap = await getDocs(q);
        if (snap.empty) {
            list.innerHTML = `<div class="empty-state w-100 col-span-2 text-center p-4"><i data-lucide="inbox" size="48" class="text-muted mb-2 mx-auto"></i><p class="text-muted">Belum ada riwayat refleksi. Mulai sesi pertamamu hari ini.</p></div>`;
            lucide.createIcons();
            return;
        }
        list.innerHTML = '';
        snap.forEach(d => {
            const r = d.data();
            const date = r.createdAt?.toDate ? r.createdAt.toDate().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '-';
            const firstUserMsg = r.messages?.find(m => m.role === 'user')?.text || '';
            const card = document.createElement('div');
            card.className = 'glass-card';
            card.innerHTML = `
                <span class="badge-pill badge-rembug">${esc(r.label)}</span>
                <p class="text-xs text-muted mt-2">${esc(date)}</p>
                <p class="text-sm mt-2">${esc(firstUserMsg).slice(0, 120)}${firstUserMsg.length > 120 ? '…' : ''}</p>
            `;
            list.appendChild(card);
        });
    } catch (err) {
        console.error(err);
        list.innerHTML = `<div class="empty-state w-100 col-span-2 text-center p-4"><p class="text-muted">Gagal memuat riwayat.</p></div>`;
    }
}

async function loadDashboardActivities() {
    const ul = document.getElementById('dashboard-activities');
    try {
        const q = query(collection(db, 'users', AppState.currentUser.uid, 'reflections'), orderBy('createdAt', 'desc'), limit(5));
        const snap = await getDocs(q);
        if (snap.empty) {
            ul.innerHTML = `<li class="empty-state text-center text-sm p-4 text-muted">Jurnal kosong.</li>`;
            return;
        }
        ul.innerHTML = '';
        snap.forEach(d => {
            const r = d.data();
            const date = r.createdAt?.toDate ? r.createdAt.toDate().toLocaleDateString('id-ID', { dateStyle: 'medium' }) : '-';
            const li = document.createElement('li');
            li.className = 'flex-between border-bottom p-2 text-sm';
            li.innerHTML = `<span>${esc(r.label)}</span><span class="text-xs text-muted">${esc(date)}</span>`;
            ul.appendChild(li);
        });
    } catch (err) {
        console.error(err);
        ul.innerHTML = `<li class="empty-state text-center text-sm p-4 text-muted">Gagal memuat jurnal.</li>`;
    }
}

// ==========================================
// 1.A. PAUSE BEFORE COMMENT
// ==========================================
document.getElementById('btn-demo-pause').addEventListener('click', () => {
    document.getElementById('pause-modal').classList.remove('hidden');
    document.getElementById('pause-step-1').classList.remove('hidden');
    document.getElementById('pause-step-2').classList.add('hidden');
    document.getElementById('pause-step-3').classList.add('hidden');
});
document.querySelectorAll('.choice-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.getElementById('pause-step-1').classList.add('hidden');
        document.getElementById('pause-step-2').classList.remove('hidden');
    });
});
document.getElementById('btn-pause-next').addEventListener('click', () => {
    document.getElementById('pause-step-2').classList.add('hidden');
    document.getElementById('pause-step-3').classList.remove('hidden');
});
document.getElementById('btn-pause-close-1').addEventListener('click', () => document.getElementById('pause-modal').classList.add('hidden'));
document.getElementById('btn-pause-close-2').addEventListener('click', () => document.getElementById('pause-modal').classList.add('hidden'));

// ==========================================
// CAMPAIGNS (REMBUG & SESRAWUNG) — FIRESTORE REALTIME
// ==========================================
function attachCampaignsListener() {
    if (AppState.unsubscribeCampaigns) AppState.unsubscribeCampaigns();
    const q = query(collection(db, 'campaigns'), orderBy('createdAt', 'desc'));
    AppState.unsubscribeCampaigns = onSnapshot(q, (snap) => {
        AppState.campaigns = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        renderCampaignLists();
        renderAdminPending();
        refreshOpenRoomIfNeeded();
    }, (err) => {
        console.error(err);
        toast('Gagal memuat data kampanye.', 'error');
    });
}

document.querySelectorAll('.tab-btn[data-tab^="rembug"], .tab-btn[data-tab^="sesrawung"]').forEach(btn => {
    btn.addEventListener('click', (e) => {
        const tab = e.currentTarget.dataset.tab;
        e.currentTarget.parentElement.querySelectorAll('.tab-btn').forEach(t => t.classList.remove('active'));
        e.currentTarget.classList.add('active');
        if (tab.startsWith('rembug')) AppState.activeTabRembug = tab.split('-')[1];
        if (tab.startsWith('sesrawung')) AppState.activeTabSesrawung = tab.split('-')[1];
        renderCampaignLists();
    });
});

function renderCampaignLists() {
    if (document.getElementById('rembug-list')) renderCampaignType('rembug');
    if (document.getElementById('sesrawung-list')) renderCampaignType('sesrawung');
}

function renderCampaignType(type) {
    const listEl = document.getElementById(type === 'rembug' ? 'rembug-list' : 'sesrawung-list');
    if (!listEl) return;
    const tab = type === 'rembug' ? AppState.activeTabRembug : AppState.activeTabSesrawung;
    const uid = AppState.currentUser?.uid;

    let items = AppState.campaigns.filter(c => c.type === type);
    if (tab === 'mine') {
        items = items.filter(c => c.creatorUid === uid || (c.members || []).includes(uid));
    } else {
        items = items.filter(c => c.status === 'active' || c.status === 'finished');
    }

    if (items.length === 0) {
        listEl.innerHTML = `<div class="empty-state w-100 col-span-2 text-center p-4"><i data-lucide="inbox" size="40" class="text-muted mb-2 mx-auto"></i><p class="text-muted">${tab === 'mine' ? 'Kamu belum bergabung ke apapun.' : 'Belum ada kampanye tersedia.'}</p></div>`;
        lucide.createIcons();
        return;
    }

    listEl.innerHTML = items.map(c => campaignCardHtml(c)).join('');
    lucide.createIcons();
}

function campaignCardHtml(c) {
    const uid = AppState.currentUser?.uid;
    const isMember = (c.members || []).includes(uid);
    const isCreator = c.creatorUid === uid;
    const now = Date.now();
    let status = c.status;
    if (status === 'active' && c.end && now > c.end) status = 'finished';

    let sClass = 'status-active', sText = 'Sedang Berlangsung';
    if (status === 'pending') { sClass = 'status-pending'; sText = 'Menunggu Persetujuan'; }
    else if (status === 'rejected') { sClass = 'status-rejected'; sText = 'Ditolak Developer'; }
    else if (status === 'finished') { sClass = 'status-finished'; sText = 'Selesai'; }

    let btnLabel, btnAttr;
    if (status === 'pending') { btnLabel = 'Menunggu Persetujuan'; btnAttr = 'disabled'; }
    else if (status === 'rejected') { btnLabel = 'Ditolak Developer'; btnAttr = 'disabled'; }
    else if (status === 'finished') { btnLabel = 'Lihat Arsip'; btnAttr = `class="btn-secondary w-100 btn-open-room" data-id="${c.id}"`; }
    else if (isMember || isCreator) { btnLabel = c.type === 'rembug' ? 'Masuk ke Dialog' : 'Masuk ke Aksi'; btnAttr = `class="btn-primary w-100 btn-open-room" data-id="${c.id}"`; }
    else { btnLabel = 'Gabung'; btnAttr = `class="btn-secondary w-100 btn-join-open" data-id="${c.id}"`; }

    const memberBadge = (isMember || isCreator) ? `<span class="badge-pill badge-member ml-2">Anggota</span>` : '';

    return `
        <div class="glass-card room-card hover-lift">
            <div class="flex-between">
                <div class="badge-status ${sClass}">${sText}</div>
                ${memberBadge}
            </div>
            <h3 class="mt-2">${esc(c.title)}</h3>
            <p class="text-xs text-muted"><i data-lucide="tag" class="inline-icon"></i> ${esc(c.category)} | <i data-lucide="user" class="inline-icon"></i> ${esc(c.creatorUsername)}</p>
            <p class="text-xs text-muted mt-1"><i data-lucide="users" class="inline-icon"></i> ${(c.members || []).length} anggota</p>
            <div class="card-actions mt-3 border-top pt-3">
                <button ${btnAttr}>${btnLabel}</button>
                ${(AppState.userData?.role === 'developer' || isCreator) ? `<button class="btn-danger icon-btn mt-2 btn-delete-campaign" data-id="${c.id}"><i data-lucide="trash-2"></i></button>` : ''}
            </div>
        </div>
    `;
}

// Delegated clicks for campaign cards
document.getElementById('rembug-list').addEventListener('click', handleCampaignListClick);
document.getElementById('sesrawung-list').addEventListener('click', handleCampaignListClick);

function handleCampaignListClick(e) {
    const joinBtn = e.target.closest('.btn-join-open');
    const openBtn = e.target.closest('.btn-open-room');
    const delBtn = e.target.closest('.btn-delete-campaign');
    if (joinBtn) openJoinModal(joinBtn.dataset.id);
    else if (openBtn) openRoom(openBtn.dataset.id);
    else if (delBtn) confirmDeleteCampaign(delBtn.dataset.id);
}

async function confirmDeleteCampaign(id) {
    const ok = await showConfirm({ title: 'Hapus Kampanye', message: 'Kampanye dan seluruh riwayatnya akan dihapus permanen. Lanjutkan?', confirmText: 'Hapus', danger: true });
    if (!ok) return;
    try {
        await updateDoc(doc(db, 'campaigns', id), { status: 'rejected' });
        toast('Kampanye telah dinonaktifkan.', 'success');
    } catch (err) {
        toast('Gagal menghapus kampanye: ' + err.message, 'error');
    }
}

// ---------- Create campaign ----------
document.getElementById('btn-create-rembug').addEventListener('click', () => openCreateModal('rembug'));
document.getElementById('btn-create-sesrawung').addEventListener('click', () => openCreateModal('sesrawung'));
document.querySelector('.close-create-modal').addEventListener('click', () => document.getElementById('create-modal').classList.add('hidden'));

function openCreateModal(type) {
    AppState.createType = type;
    document.getElementById('create-modal-title').textContent = type === 'rembug' ? 'Buat Dialog Baru' : 'Buat Aksi Baru';
    document.getElementById('donation-fields').classList.toggle('hidden', type !== 'sesrawung');
    document.getElementById('create-form').reset();
    document.getElementById('create-modal').classList.remove('hidden');
}

document.getElementById('create-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById('btn-create-submit');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Mengirim...';
    try {
        const title = document.getElementById('create-title').value.trim();
        const category = document.getElementById('create-category').value.trim();
        const description = document.getElementById('create-desc').value.trim();
        const start = new Date(document.getElementById('create-start').value).getTime();
        const end = new Date(document.getElementById('create-end').value).getTime();
        if (end <= start) throw new Error('Waktu selesai harus setelah waktu mulai.');

        let donation = null;
        if (AppState.createType === 'sesrawung') {
            const bank = document.getElementById('donasi-bank').value.trim();
            const rekening = document.getElementById('donasi-rekening').value.trim();
            const pemilik = document.getElementById('donasi-pemilik').value.trim();
            const ewallet = document.getElementById('donasi-ewallet').value.trim();
            const kontak = document.getElementById('donasi-kontak').value.trim();
            const qrisFile = document.getElementById('donasi-qris').files[0];
            let qrisUrl = '';
            if (qrisFile) {
                qrisUrl = await compressImageToBase64(qrisFile, 500, 0.8);
                if (base64SizeKB(qrisUrl) > MAX_IMAGE_KB) throw new Error('Ukuran gambar QRIS terlalu besar setelah dikompres. Gunakan gambar lain.');
            }
            if (bank || rekening || pemilik || ewallet || kontak || qrisUrl) {
                donation = { bank, rekening, pemilik, ewallet, kontak, qrisUrl };
            }
        }

        await addDoc(collection(db, 'campaigns'), {
            type: AppState.createType, title, category, description,
            start, end, status: 'pending',
            creatorUid: AppState.currentUser.uid, creatorUsername: AppState.userData.username,
            members: [AppState.currentUser.uid],
            donation, createdAt: serverTimestamp()
        });

        document.getElementById('create-modal').classList.add('hidden');
        toast('Kampanye berhasil diajukan. Menunggu persetujuan developer.', 'success');
    } catch (err) {
        toast('Gagal mengajukan kampanye: ' + err.message, 'error');
    } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Ajukan ke Developer';
    }
});

// ---------- Join flow ----------
function openJoinModal(id) {
    const c = AppState.campaigns.find(x => x.id === id);
    if (!c) return;
    AppState.pendingJoinId = id;
    document.getElementById('join-modal-title').textContent = c.title;
    document.getElementById('join-modal-meta').textContent = `Kreator: ${c.creatorUsername} | Anggota: ${(c.members || []).length}`;
    document.getElementById('join-modal-desc').textContent = c.description || 'Tidak ada deskripsi.';
    document.getElementById('join-modal').classList.remove('hidden');
}
document.querySelectorAll('.close-join-modal').forEach(btn => btn.addEventListener('click', () => document.getElementById('join-modal').classList.add('hidden')));

document.getElementById('btn-join-confirm').addEventListener('click', async () => {
    if (!AppState.pendingJoinId) return;
    try {
        await updateDoc(doc(db, 'campaigns', AppState.pendingJoinId), {
            members: arrayUnion(AppState.currentUser.uid)
        });
        document.getElementById('join-modal').classList.add('hidden');
        toast('Berhasil bergabung! Kamu kini menjadi anggota komunitas ini.', 'success');
        const joinedId = AppState.pendingJoinId;
        AppState.pendingJoinId = null;
        setTimeout(() => openRoom(joinedId), 400);
    } catch (err) {
        toast('Gagal bergabung: ' + err.message, 'error');
    }
});

// ==========================================
// ROOM DETAIL (CHAT + TIMELINE + DONATION)
// ==========================================
function openRoom(id) {
    const c = AppState.campaigns.find(x => x.id === id);
    if (!c) { toast('Kampanye tidak ditemukan.', 'error'); return; }
    AppState.currentRoomId = id;
    AppState.currentRoomType = c.type;

    document.getElementById('room-title').innerHTML = `<i data-lucide="hash" class="mr-2 text-muted"></i> ${esc(c.title)}`;
    document.getElementById('room-meta').innerHTML = `Kreator: ${esc(c.creatorUsername)} | Anggota: ${(c.members || []).length}`;

    document.querySelector('[data-tab="timeline"]').classList.toggle('hidden', c.type !== 'sesrawung');
    document.getElementById('tab-timeline').classList.add('hidden');
    document.getElementById('tab-chat').classList.remove('hidden');
    document.querySelectorAll('#room-tabs .tab-btn').forEach(t => t.classList.remove('active'));
    document.querySelector('#room-tabs [data-tab="chat"]').classList.add('active');

    renderDonationCard(c);

    const now = Date.now();
    const isDone = c.status === 'finished' || (c.end && now > c.end);
    document.getElementById('live-chat-input').disabled = isDone;
    document.getElementById('btn-send-live').disabled = isDone;
    document.getElementById('btn-attach-image').disabled = isDone;
    document.getElementById('chat-input-section').style.opacity = isDone ? '0.5' : '1';

    attachChatListener(id);
    if (c.type === 'sesrawung') attachTimelineListener(id);

    document.getElementById('room-modal').classList.remove('hidden');
    lucide.createIcons();
}

function refreshOpenRoomIfNeeded() {
    if (!AppState.currentRoomId || document.getElementById('room-modal').classList.contains('hidden')) return;
    const c = AppState.campaigns.find(x => x.id === AppState.currentRoomId);
    if (c) {
        document.getElementById('room-meta').innerHTML = `Kreator: ${esc(c.creatorUsername)} | Anggota: ${(c.members || []).length}`;
        renderDonationCard(c);
    }
}

function renderDonationCard(c) {
    const box = document.getElementById('room-donation');
    if (c.type !== 'sesrawung' || !c.donation) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    box.classList.remove('hidden');
    const d = c.donation;
    box.innerHTML = `
        <h4 class="text-sm mb-2"><i data-lucide="heart-handshake" class="inline-icon-lg mr-2 text-primary"></i>Dukung Aksi Ini</h4>
        <div class="flex-align gap-4">
            ${d.qrisUrl ? `<img src="${d.qrisUrl}" class="qris-thumb" id="btn-open-qris" alt="QRIS">` : ''}
            <div class="flex-1">
                ${d.bank ? `<div class="donation-row"><span class="text-muted">Bank</span><span>${esc(d.bank)}</span></div>` : ''}
                ${d.rekening ? `<div class="donation-row"><span class="text-muted">No. Rekening</span><span class="flex-align gap-2">${esc(d.rekening)} <button type="button" class="copy-btn" id="btn-copy-rekening">Salin</button></span></div>` : ''}
                ${d.pemilik ? `<div class="donation-row"><span class="text-muted">Atas Nama</span><span>${esc(d.pemilik)}</span></div>` : ''}
                ${d.ewallet ? `<div class="donation-row"><span class="text-muted">E-Wallet</span><span>${esc(d.ewallet)}</span></div>` : ''}
                ${d.kontak ? `<div class="donation-row"><span class="text-muted">Konfirmasi</span><span>${esc(d.kontak)}</span></div>` : ''}
            </div>
        </div>
        <p class="text-xs text-muted mt-2">Transaksi donasi dilakukan langsung kepada penyelenggara aksi. Platform tidak memproses atau menyimpan dana donasi.</p>
    `;
    lucide.createIcons();
    const qrisImg = document.getElementById('btn-open-qris');
    if (qrisImg) qrisImg.addEventListener('click', () => openLightbox(d.qrisUrl));
    const copyBtn = document.getElementById('btn-copy-rekening');
    if (copyBtn) copyBtn.addEventListener('click', () => copyToClipboard(d.rekening));
}

async function copyToClipboard(text) {
    try {
        await navigator.clipboard.writeText(text);
        toast('Nomor rekening disalin.', 'success');
    } catch {
        toast('Gagal menyalin. Salin manual: ' + text, 'error');
    }
}

function openLightbox(src) {
    document.getElementById('lightbox-img').src = src;
    document.getElementById('lightbox-modal').classList.remove('hidden');
}
document.getElementById('btn-close-lightbox').addEventListener('click', () => document.getElementById('lightbox-modal').classList.add('hidden'));
document.getElementById('lightbox-modal').addEventListener('click', (e) => { if (e.target.id === 'lightbox-modal') document.getElementById('lightbox-modal').classList.add('hidden'); });

document.querySelector('.close-modal').addEventListener('click', closeRoom);
function closeRoom() {
    document.getElementById('room-modal').classList.add('hidden');
    if (AppState.unsubscribeChat) { AppState.unsubscribeChat(); AppState.unsubscribeChat = null; }
    if (AppState.unsubscribeTimeline) { AppState.unsubscribeTimeline(); AppState.unsubscribeTimeline = null; }
    AppState.currentRoomId = null;
    clearChatPreview();
}

// Room Tabs
document.querySelectorAll('#room-tabs .tab-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
        document.querySelectorAll('#room-tabs .tab-btn').forEach(t => t.classList.remove('active'));
        e.target.classList.add('active');
        document.getElementById('tab-chat').classList.toggle('hidden', e.target.dataset.tab !== 'chat');
        document.getElementById('tab-timeline').classList.toggle('hidden', e.target.dataset.tab !== 'timeline');
    });
});

// ---------- Chat (Firestore realtime, permanent) ----------
function attachChatListener(campaignId) {
    if (AppState.unsubscribeChat) AppState.unsubscribeChat();
    const cont = document.getElementById('live-chat-messages');
    cont.innerHTML = `<div class="empty-state text-center text-muted p-4">Memuat riwayat percakapan...</div>`;
    const q = query(collection(db, 'campaigns', campaignId, 'messages'), orderBy('createdAt', 'asc'));
    AppState.unsubscribeChat = onSnapshot(q, (snap) => {
        if (snap.empty) {
            cont.innerHTML = `<div class="empty-state text-center text-muted p-4">Belum ada pesan. Mulai percakapan!</div>`;
            return;
        }
        cont.innerHTML = '';
        snap.forEach(d => renderChatMessage(d.data()));
        cont.scrollTop = cont.scrollHeight;
        lucide.createIcons();
    }, (err) => {
        console.error(err);
        cont.innerHTML = `<div class="empty-state text-center text-muted p-4">Gagal memuat percakapan.</div>`;
    });
}

function renderChatMessage(m) {
    const cont = document.getElementById('live-chat-messages');
    const isMine = m.senderUid === AppState.currentUser?.uid;
    const div = document.createElement('div');
    div.className = `message ${isMine ? 'user' : 'other'} fade-in-up`;
    const time = m.createdAt?.toDate ? m.createdAt.toDate().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '';
    const imgHtml = m.imageUrl ? `<img src="${m.imageUrl}" class="chat-img" alt="Lampiran">` : '';
    div.innerHTML = `
        <img src="${esc(m.senderAvatar) || 'https://ui-avatars.com/api/?name=U&background=ccc'}" class="chat-avatar">
        <div class="msg-content">
            <div class="msg-header"><span>${esc(m.senderName)}</span> <span class="text-xs text-muted">${time}</span></div>
            <div class="msg-bubble">${m.text ? esc(m.text) : ''}${imgHtml}</div>
        </div>
    `;
    cont.appendChild(div);
    const img = div.querySelector('.chat-img');
    if (img) img.addEventListener('click', () => openLightbox(m.imageUrl));
}

document.getElementById('btn-attach-image').addEventListener('click', () => document.getElementById('chat-image-input').click());
document.getElementById('chat-image-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    AppState.chatImageFile = file;
    document.getElementById('chat-image-preview-img').src = URL.createObjectURL(file);
    document.getElementById('chat-image-preview').classList.remove('hidden');
});
document.getElementById('btn-remove-preview').addEventListener('click', clearChatPreview);
function clearChatPreview() {
    AppState.chatImageFile = null;
    document.getElementById('chat-image-input').value = '';
    document.getElementById('chat-image-preview').classList.add('hidden');
}

document.getElementById('btn-send-live').addEventListener('click', sendLiveMessage);
document.getElementById('live-chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendLiveMessage(); });

async function sendLiveMessage() {
    const input = document.getElementById('live-chat-input');
    const text = input.value.trim();
    if (!text && !AppState.chatImageFile) return;
    if (!AppState.currentRoomId) return;

    const sendBtn = document.getElementById('btn-send-live');
    sendBtn.disabled = true;
    try {
        let imageUrl = '';
        if (AppState.chatImageFile) {
            imageUrl = await compressImageToBase64(AppState.chatImageFile, 700, 0.6);
            if (base64SizeKB(imageUrl) > MAX_IMAGE_KB) throw new Error('Ukuran gambar terlalu besar setelah dikompres. Gunakan foto lain.');
        }
        await addDoc(collection(db, 'campaigns', AppState.currentRoomId, 'messages'), {
            senderUid: AppState.currentUser.uid,
            senderName: AppState.userData.name || AppState.userData.username,
            senderAvatar: document.getElementById('nav-avatar').src,
            text, imageUrl: imageUrl || null,
            createdAt: serverTimestamp()
        });
        input.value = '';
        clearChatPreview();
    } catch (err) {
        toast('Gagal mengirim pesan: ' + err.message, 'error');
    } finally {
        sendBtn.disabled = false;
    }
}

// ---------- Timeline (Sesrawung only) ----------
function attachTimelineListener(campaignId) {
    if (AppState.unsubscribeTimeline) AppState.unsubscribeTimeline();
    const feed = document.getElementById('timeline-feed');
    feed.innerHTML = `<div class="empty-state text-center text-muted p-4">Memuat lini masa...</div>`;
    const q = query(collection(db, 'campaigns', campaignId, 'updates'), orderBy('createdAt', 'desc'));
    AppState.unsubscribeTimeline = onSnapshot(q, (snap) => {
        if (snap.empty) { feed.innerHTML = `<div class="empty-state text-center text-muted p-4">Belum ada pembaruan lini masa.</div>`; return; }
        feed.innerHTML = snap.docs.map(d => {
            const u = d.data();
            const time = u.createdAt?.toDate ? u.createdAt.toDate().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '';
            return `<div class="glass-card mb-3 p-3 bg-surface">
                <div class="msg-header"><span class="font-semibold">${esc(u.authorName)}</span><span class="text-xs text-muted">${time}</span></div>
                <p class="text-sm mt-1">${esc(u.text)}</p>
            </div>`;
        }).join('');
    });
}

document.getElementById('btn-post-timeline').addEventListener('click', async () => {
    const input = document.getElementById('timeline-input');
    const text = input.value.trim();
    if (!text || !AppState.currentRoomId) return;
    try {
        await addDoc(collection(db, 'campaigns', AppState.currentRoomId, 'updates'), {
            text, authorName: AppState.userData.username, authorUid: AppState.currentUser.uid, createdAt: serverTimestamp()
        });
        input.value = '';
        toast('Pembaruan lini masa diposting.', 'success');
    } catch (err) {
        toast('Gagal memposting pembaruan: ' + err.message, 'error');
    }
});

// ==========================================
// ADMIN DASHBOARD
// ==========================================
function renderAdminPending() {
    const tbody = document.getElementById('admin-pending-list');
    if (!tbody) return;
    const pending = AppState.campaigns.filter(c => c.status === 'pending');
    if (pending.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" class="text-center text-muted">Tidak ada antrean saat ini.</td></tr>`;
        return;
    }
    tbody.innerHTML = pending.map(c => `
        <tr>
            <td><span class="badge-pill badge-rembug">${c.type === 'rembug' ? 'REMBUG' : 'SESRAWUNG'}</span></td>
            <td>${esc(c.title)}<br><span class="text-xs text-muted">oleh ${esc(c.creatorUsername)}</span></td>
            <td class="text-xs">${c.start ? new Date(c.start).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '-'}</td>
            <td>
                <button class="btn-primary text-xs py-1 mr-2 btn-approve" data-id="${c.id}">Setuju</button>
                <button class="btn-danger text-xs py-1 btn-reject" data-id="${c.id}">Tolak</button>
            </td>
        </tr>
    `).join('');
}

document.getElementById('admin-pending-list').addEventListener('click', async (e) => {
    const approveBtn = e.target.closest('.btn-approve');
    const rejectBtn = e.target.closest('.btn-reject');
    if (approveBtn) {
        try { await updateDoc(doc(db, 'campaigns', approveBtn.dataset.id), { status: 'active' }); toast('Kampanye disetujui.', 'success'); }
        catch (err) { toast('Gagal menyetujui: ' + err.message, 'error'); }
    } else if (rejectBtn) {
        const ok = await showConfirm({ title: 'Tolak Kampanye', message: 'Kampanye ini akan ditolak dan tidak akan tampil di ekosistem.', confirmText: 'Tolak', danger: true });
        if (!ok) return;
        try { await updateDoc(doc(db, 'campaigns', rejectBtn.dataset.id), { status: 'rejected' }); toast('Kampanye ditolak.', 'info'); }
        catch (err) { toast('Gagal menolak: ' + err.message, 'error'); }
    }
});

// ==========================================
// CHART.JS
// ==========================================
function initChart() {
    const ctx = document.getElementById('empathyChart');
    if (!ctx) return;
    if (AppState.chartInstance) AppState.chartInstance.destroy();
    const isDark = document.body.getAttribute('data-theme') === 'dark';
    const gridCol = isDark ? '#27272A' : '#E5E7EB';
    const textCol = isDark ? '#A1A1AA' : '#6B7280';

    AppState.chartInstance = new Chart(ctx, {
        type: 'line',
        data: {
            labels: ['M1', 'M2', 'M3', 'M4'],
            datasets: [
                { label: 'Ketenangan', data: [50, 65, 70, Math.min(100, AppState.userData?.harmonyIndex || 75)], borderColor: '#17B890', backgroundColor: 'rgba(23, 184, 144, 0.1)', fill: true, tension: 0.4 },
                { label: 'Empati', data: [45, 60, 78, 80], borderColor: '#F5B041', backgroundColor: 'rgba(245, 176, 65, 0.1)', fill: true, tension: 0.4 }
            ]
        },
        options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { labels: { color: textCol } } }, scales: { y: { grid: { color: gridCol }, ticks: { color: textCol } }, x: { grid: { color: gridCol }, ticks: { color: textCol } } } }
    });
}

// ==========================================
// INIT ICONS
// ==========================================
lucide.createIcons();